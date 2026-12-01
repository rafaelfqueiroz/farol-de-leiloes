import { describe, expect, it } from 'vitest';
import { caixaTextForms, toCaixaText } from './caixa-text.js';

describe('toCaixaText', () => {
  it.each([
    ['Natal', 'NATAL'],
    ['São Gonçalo do Amarante', 'SAO GONCALO DO AMARANTE'],
    ['Pajuçara', 'PAJUCARA'],
    ['  centro  ', 'CENTRO'],
    ['PAJUCARA', 'PAJUCARA'],
    ['Ãgua', 'AGUA'], // a decomposed accent
    ['.*', '.*'],
    ['', ''],
  ])('%s -> %s', (typed, stored) => {
    expect(toCaixaText(typed)).toBe(stored);
  });
});

describe('caixaTextForms', () => {
  it('keeps what was typed and adds Caixa form, deduplicated, typed first', () => {
    expect(caixaTextForms(['Natal', 'NATAL', 'São Paulo'])).toEqual([
      'Natal',
      'NATAL',
      'São Paulo',
      'SAO PAULO',
    ]);
  });

  it('is one value when the text is already Caixa form, and empty for none', () => {
    expect(caixaTextForms(['NATAL'])).toEqual(['NATAL']);
    expect(caixaTextForms([])).toEqual([]);
  });

  it('drops the forms that are empty or blank: a text with nothing in it matches nothing', () => {
    expect(caixaTextForms([' ', '\u0301'])).toEqual(['\u0301']); // a lone accent has no Caixa form
    expect(caixaTextForms([''])).toEqual([]);
    expect(caixaTextForms(['Natal', '  '])).toEqual(['Natal', 'NATAL']);
  });
});
