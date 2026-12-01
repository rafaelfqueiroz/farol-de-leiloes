// The model's answer is untrusted input: NlpService keeps only the known search parameters, typed,
// with AR-35 paging (page/pageSize) instead of the retired limit/offset. The LLM is a stub that
// returns canned text; nothing leaves the process (TS-07).
import { describe, expect, it } from 'vitest';
import { NlpService } from './nlp.service.js';
import type { LlmAdapter } from '../adapters/llm.adapter.js';
import { Decimal } from '../../common/money/money.js';

function serviceAnswering(text: string): NlpService {
  const llm = { chat: async () => text } as unknown as LlmAdapter;
  return new NlpService(llm);
}

describe('NlpService.extractQueryParams', () => {
  it('normalises the state and modality and keeps page and pageSize', async () => {
    const service = serviceAnswering(
      '```json\n{"state": "rio grande do norte", "city": "Natal", "modality": "venda direta",' +
        ' "maxPrice": 300000, "page": 2, "pageSize": 50}\n```',
    );

    await expect(service.extractQueryParams('...')).resolves.toEqual({
      state: 'RN',
      city: 'NATAL', // the text Caixa stores: upper case
      modality: 'DIRECT_ONLINE_SALES',
      maxPrice: new Decimal('300000'), // AR-17: a price leaves the model's JSON as a Decimal
      page: 2,
      pageSize: 50,
    });
  });

  it('keeps a state only when it is a UF the search accepts, so a wrong answer is not a 400', async () => {
    for (const state of ['Brasil', 'Nordeste', 'N/A', 'Rio Grandee do Norte']) {
      const params = await serviceAnswering(`{"state": "${state}"}`).extractQueryParams('...');
      expect(params).not.toHaveProperty('state');
    }
    await expect(serviceAnswering('{"state": "rn"}').extractQueryParams('...')).resolves.toEqual({
      state: 'RN',
    });
  });

  it('SPEC-005: writes a city and a neighborhood as Caixa stores them, and drops an unknown modality', async () => {
    const service = serviceAnswering(
      '{"city": "São Paulo", "neighborhood": "Pajuçara", "modality": "feira de gado"}',
    );

    await expect(service.extractQueryParams('...')).resolves.toEqual({
      city: 'SAO PAULO',
      neighborhood: 'PAJUCARA',
    });
  });

  it('AR-17: reads a price given as a number or a money string, and drops what is not one', async () => {
    const service = serviceAnswering('{"minPrice": "200000.50", "maxPrice": 400000.25}');

    await expect(service.extractQueryParams('...')).resolves.toEqual({
      minPrice: new Decimal('200000.50'),
      maxPrice: new Decimal('400000.25'),
    });

    // A third decimal, an exponent and a pt-BR string are not amounts GET /api/auctions takes.
    const dropped = serviceAnswering('{"minPrice": 1.005, "maxPrice": 1e21}');
    await expect(dropped.extractQueryParams('...')).resolves.toEqual({});
    const ptBr = serviceAnswering('{"maxPrice": "300.000,00"}');
    await expect(ptBr.extractQueryParams('...')).resolves.toEqual({});
  });

  it('AR-35: drops a page past the result window the search allows, keeps one inside it', async () => {
    const far = serviceAnswering('{"page": 1000000000}');
    await expect(far.extractQueryParams('...')).resolves.toEqual({});
    // 501 x 100 passes 50 000; 500 x 100 is the last page of the window
    const past = serviceAnswering('{"page": 501, "pageSize": 100}');
    await expect(past.extractQueryParams('...')).resolves.toEqual({ pageSize: 100 });
    const last = serviceAnswering('{"page": 500, "pageSize": 100}');
    await expect(last.extractQueryParams('...')).resolves.toEqual({ page: 500, pageSize: 100 });
    // the default page size of 20 applies when the model gives none
    const byDefault = serviceAnswering('{"page": 2501}');
    await expect(byDefault.extractQueryParams('...')).resolves.toEqual({});
    // a pageSize over 100 is clamped to 100 first, then the window is checked with that
    const clamped = serviceAnswering('{"page": 501, "pageSize": 250}');
    await expect(clamped.extractQueryParams('...')).resolves.toEqual({ pageSize: 100 });
  });

  it('takes the part of a city or neighborhood before a comma, so "Natal, RN" is one city, not two', async () => {
    const service = serviceAnswering(
      '{"city": "São Gonçalo do Amarante, RN", "neighborhood": "Centro, Natal"}',
    );
    await expect(service.extractQueryParams('...')).resolves.toEqual({
      city: 'SAO GONCALO DO AMARANTE',
      neighborhood: 'CENTRO',
    });

    const empty = serviceAnswering('{"city": ", RN", "neighborhood": " , "}');
    await expect(empty.extractQueryParams('...')).resolves.toEqual({});
  });

  it('caps pageSize at the 100 a page can hold (AR-35)', async () => {
    const service = serviceAnswering('{"pageSize": 250}');

    await expect(service.extractQueryParams('...')).resolves.toEqual({ pageSize: 100 });
  });

  it('drops the retired limit/offset, unknown keys and mistyped values', async () => {
    const service = serviceAnswering(
      '{"limit": 10, "offset": 20, "role": "admin", "page": 0, "pageSize": 2.5,' +
        ' "minPrice": "cheap", "maxPrice": -1, "city": "  ", "state": 7}',
    );

    await expect(service.extractQueryParams('...')).resolves.toEqual({});
  });

  it('answers no parameters when the model answers something that is not an object', async () => {
    await expect(serviceAnswering('[1, 2]').extractQueryParams('...')).resolves.toEqual({});
    await expect(serviceAnswering('not json').extractQueryParams('...')).resolves.toEqual({});
    await expect(serviceAnswering('').extractQueryParams('...')).resolves.toEqual({});
  });
});
