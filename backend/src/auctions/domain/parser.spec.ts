import { describe, expect, it } from 'vitest';
import { listFacts, normalizeRows, parseCaixaList, parseCaixaMoney, parseCsv } from './parser.js';
import { validateList } from './list-validator.js';
import { readCaixaFixture } from '../../../test/support/fixtures.js';

describe('CSV parser', () => {
  it('parses Lista_imoveis_geral.csv and returns 4 rows', () => {
    const csv = readCaixaFixture('Lista_imoveis_geral.csv');
    const rows = parseCsv(csv);
    expect(Array.isArray(rows)).toBe(true);
    expect(rows.length).toBe(4);
  });

  it('normalizes rows and extracts all required fields', () => {
    const csv = readCaixaFixture('Lista_imoveis_geral.csv');
    const parsed = parseCsv(csv);
    const normalized = normalizeRows(parsed);

    expect(normalized.length).toBe(4);

    // Test each row has the required fields (except phase minimumPrice/date and address zipcode)
    normalized.forEach((row) => {
      // Code should be present (either from column or extracted from URL)
      expect(row.code).toBeDefined();
      expect(row.code).not.toBe('');

      // State should be present
      expect(row.state).toBeDefined();
      expect(row.state).not.toBe('');

      // City should be present
      expect(row.city).toBeDefined();
      expect(row.city).not.toBe('');

      // Neighborhood should be present
      expect(row.neighborhood).toBeDefined();
      expect(row.neighborhood).not.toBe('');

      // Modality should be present
      expect(row.modality).toBeDefined();
      expect(row.modality).not.toBe('');

      // Details URL should be present
      expect(row.detailsUrl).toBeDefined();
      expect(row.detailsUrl).not.toBe('');
      expect(row.detailsUrl).toContain('venda-imoveis.caixa.gov.br');

      // Note: title, street, appraisalPrice, and minimumPrice may be null/undefined
      // Phase minimumPrice and date are allowed to be null
      // Address zipcode is allowed to be undefined
    });

    // Specific assertions for known data
    const [first, second] = normalized;

    // First row
    expect(first?.code).toBe('1444419970935');
    expect(first?.state).toBe('AC');
    expect(first?.city).toBe('CRUZEIRO DO SUL');
    expect(first?.neighborhood).toBe('ZONA RURAL');
    expect(first?.detailsUrl).toContain('hdnimovel=1444419970935');

    // Second row
    expect(second?.code).toBe('1444418010407');
    expect(second?.state).toBe('TO');
    expect(second?.city).toBe('PARAISO DO TOCANTINS');
  });

  it('AR-17: reads the fixture prices as exact Decimals of reais', () => {
    const normalized = normalizeRows(parseCsv(readCaixaFixture('Lista_imoveis_geral.csv')));

    // From the fixture: "Preço" and "Valor de avaliação" of each row, in pt-BR.
    expect(
      normalized.map((row) => [row.minimumPrice?.toFixed(), row.appraisalPrice?.toFixed()]),
    ).toEqual([
      ['91589.89', '250000'],
      ['235000', '235000'],
      ['222804.3', '222804.3'],
      ['74628.94', '130000'],
    ]);
  });
});

// TS-12: the price cells, adversarially. A cell that is not a pt-BR amount is refused (null), never
// guessed: the old parser dropped every dot, so a dot-decimal "91589.89" became 9158989.
describe('parseCaixaMoney', () => {
  it.each([
    ['91.589,89', '91589.89'],
    ['250.000,00', '250000'],
    ['1.234.567,8', '1234567.8'],
    ['0,00', '0'],
    ['0,5', '0.5'],
    ['999', '999'],
    ['1.234', '1234'], // a dot groups thousands in pt-BR
    ['250000,00', '250000'], // ungrouped digits are fine
    ['R$ 1.234,56', '1234.56'],
    ['R$\u00a01.234,56', '1234.56'], // NBSP after the currency sign
    [' 74.628,94 ', '74628.94'],
  ])('reads %j as %s reais', (cell, reais) => {
    expect(parseCaixaMoney(cell)?.toFixed()).toBe(reais);
  });

  it.each([
    '',
    '   ',
    '91589.89', // a dot as the decimal separator: ambiguous, refused
    '1,234', // three decimals
    '1,2,3',
    '12.34,56', // a misplaced group
    '1.2345,00',
    '-1.234,56', // prices are not negative
    '+10,00',
    'abc',
    '1e5',
    'R$',
    '63.37', // the "Desconto" column, a percentage
  ])('refuses %j', (cell) => {
    expect(parseCaixaMoney(cell)).toBeNull();
  });

  it('never passes through a float: 0,10 + 0,20 is exactly 0.3', () => {
    const sum = parseCaixaMoney('0,10')?.plus(parseCaixaMoney('0,20') ?? 0);

    expect(sum?.toFixed()).toBe('0.3');
  });
});

// SPEC-004 BR-004-02, BR-004-04, TS-12: the awkward lists Caixa has sent or could send. The
// fixtures are derived from the captured list, trimmed (TS-28); none holds personal data.
describe('parseCaixaList', () => {
  it('reads the generation date of the captured list as a Brasília calendar day', () => {
    const list = parseCaixaList(readCaixaFixture('Lista_imoveis_geral.csv'));

    expect(list.generatedOn).toBe('2025-11-10');
    expect(list.rows).toHaveLength(4);
    expect(listFacts(list)).toEqual({
      headerFound: true,
      missingColumns: [],
      generatedOn: '2025-11-10',
      rowCount: 4,
      usableCodeCount: 4,
      rowsWithoutCode: 0,
      unreadableMoneyRows: 0,
      syntaxErrors: 0,
      irregularRows: 0,
    });
  });

  it('reads a list that starts with a BOM, has extra metadata rows and reordered columns', () => {
    const csv = readCaixaFixture('lista-bom-reordered.csv');
    expect(csv.charCodeAt(0)).toBe(0xfeff);

    const list = parseCaixaList(csv);
    const normalized = normalizeRows(list.rows);

    expect(list.generatedOn).toBe('2025-11-10');
    expect(listFacts(list).missingColumns).toEqual([]);
    expect(normalized.map((row) => [row.code, row.state, row.city])).toEqual([
      ['1444419970935', 'AC', 'CRUZEIRO DO SUL'],
      ['1444418010407', 'TO', 'PARAISO DO TOCANTINS'],
      ['1444416160541', 'TO', 'PARAISO DO TOCANTINS'],
    ]);
    expect(normalized[1]?.minimumPrice?.toFixed()).toBe('235000');
    expect(normalized[1]?.detailsUrl).toContain('hdnimovel=1444418010407');
  });

  it('names the required column a list lacks', () => {
    const list = parseCaixaList(readCaixaFixture('lista-missing-column.csv'));

    expect(list.rows).toHaveLength(3);
    expect(listFacts(list).missingColumns).toEqual(['appraisalPrice']);
    // The rows are still read: the validator, not the parser, rejects the list.
    expect(normalizeRows(list.rows)[0]?.appraisalPrice).toBeNull();
  });

  it('reads a malformed price as unknown (null), never as a wrong amount (AR-17)', () => {
    const rows = normalizeRows(parseCaixaList(readCaixaFixture('lista-malformed-prices.csv')).rows);

    expect(rows.map((row) => row.minimumPrice)).toEqual([null, null, null, null]);
    expect(rows[0]?.appraisalPrice).toBeNull(); // an empty cell
    expect(rows[1]?.appraisalPrice?.toFixed()).toBe('235000');
  });

  it('finds the header of a list with no rows, and counts none', () => {
    const list = parseCaixaList(readCaixaFixture('lista-empty.csv'));

    expect(listFacts(list)).toEqual({
      headerFound: true,
      missingColumns: [],
      generatedOn: '2025-11-10',
      rowCount: 0,
      usableCodeCount: 0,
      rowsWithoutCode: 0,
      unreadableMoneyRows: 0,
      syntaxErrors: 0,
      irregularRows: 0,
    });
  });

  it('has no generation date when the line is absent, or the day does not exist', () => {
    expect(parseCaixaList(readCaixaFixture('lista-no-generation-date.csv')).generatedOn).toBeNull();
    expect(
      parseCaixaList(readCaixaFixture('lista-invalid-generation-date.csv')).generatedOn,
    ).toBeNull();
  });

  it('has no generation date when the label has no value after it', () => {
    const csv = 'Data de geração:;;\nN° do imóvel;UF;Cidade;Modalidade de venda\n1;AC;X;Y\n';

    expect(parseCaixaList(csv).generatedOn).toBeNull();
  });

  it('reports an unrecognised layout: no header row, no rows', () => {
    const list = parseCaixaList(readCaixaFixture('lista-unrecognised-layout.csv'));

    expect(list.header).toBeNull();
    expect(list.rows).toEqual([]);
    expect(listFacts(list)).toMatchObject({ headerFound: false, rowCount: 0 });
  });

  it('reports an empty text as an unrecognised layout', () => {
    expect(parseCaixaList('')).toEqual({
      rows: [],
      header: null,
      generatedOn: null,
      syntaxErrors: [],
      irregularRows: 0,
    });
    expect(parseCsv('')).toEqual([]);
  });

  it('does not parse the Radware page as a list (TS-12, BR-004-20)', () => {
    const list = parseCaixaList(readCaixaFixture('bot-protection.html'));

    expect(list.header).toBeNull();
    expect(list.rows).toEqual([]);
    // The port refuses this body before it gets here (http-caixa-access.spec.ts); if it ever did
    // arrive, it would still be an unrecognised layout and nothing would be applied.
  });

  it('leaves out a row whose cells are all blank, and does not call it irregular', () => {
    const list = parseCaixaList(
      'N° do imóvel;UF;Cidade;Modalidade de venda\n' +
        '1;AC;CRUZEIRO DO SUL;Venda Online\n' +
        ';  ; ;\n' + // as many cells as the header, none filled
        ' ;\n' + // fewer cells, none filled
        '2;TO;PALMAS;Venda Online\n',
    );

    expect(list.rows.map((row) => row['N° do imóvel'])).toEqual(['1', '2']);
    expect(list.irregularRows).toBe(0);
  });

  it('counts 30% of a list’s rows when it is cut short', () => {
    const [metadata, header, ...body] = readCaixaFixture('Lista_imoveis_geral.csv')
      .split('\n')
      .filter((line) => line.trim() !== '');
    const rows = Array.from({ length: 10 }, (_, i) => body[i % body.length] as string);

    const full = [metadata, header, ...rows].join('\n');
    const truncated = [metadata, header, ...rows.slice(0, 3)].join('\n');

    expect(listFacts(parseCaixaList(full)).rowCount).toBe(10);
    expect(listFacts(parseCaixaList(truncated)).rowCount).toBe(3);
  });
});

describe('listFacts: what the validator is told about the numbers and the prices (BR-004-05, AR-17)', () => {
  const HEAD =
    ' Lista de Imóveis da Caixa;;Data de geração:;10/11/2025\n' +
    ' N° do imóvel;UF;Cidade;Bairro;Endereço;Preço;Valor de avaliação;Desconto;Descrição;Modalidade de venda;Link de acesso\n';
  const row = (code: string, price = '100.000,00', appraisal = '200.000,00') =>
    ` ${code} ;SP ;CAMPINAS ;CENTRO ; RUA A ;${price};${appraisal};50.00;Casa, 60 m2;Venda Online;`;

  it('counts distinct numbers, not lines: one number on every row is one', () => {
    const facts = listFacts(parseCaixaList(HEAD + [row('1'), row('1'), row('1')].join('\n')));

    expect(facts).toMatchObject({ rowCount: 3, usableCodeCount: 1, rowsWithoutCode: 0 });
  });

  it('counts rows with no number (also when the link is the only place the number is)', () => {
    const noNumber = ';SP ;CAMPINAS ;CENTRO ; RUA A ;1,00;2,00;50.00;Casa;Venda Online;';
    const linkOnly =
      ';SP ;CAMPINAS ;CENTRO ; RUA A ;1,00;2,00;50.00;Casa;Venda Online;https://venda-imoveis.caixa.gov.br/x?hdnimovel=77';
    const facts = listFacts(parseCaixaList(HEAD + [row('1'), noNumber, linkOnly].join('\n')));

    expect(facts).toMatchObject({ rowCount: 3, usableCodeCount: 2, rowsWithoutCode: 1 });
  });

  it('counts a renamed number column as every row without a number', () => {
    const renamed = HEAD.replace('N° do imóvel', 'Referência interna');
    const facts = listFacts(parseCaixaList(renamed + [row('1'), row('2')].join('\n')));

    expect(facts).toMatchObject({ rowCount: 2, usableCodeCount: 0, rowsWithoutCode: 2 });
  });

  it('counts a filled price that does not read, never an empty one', () => {
    const rows = [
      row('1', '', '200.000,00'), // a direct sale has no price: empty is not unreadable
      row('2', '100.000,00', ''),
      row('3', '100000.00', '200.000,00'), // a changed money format
      row('4', 'R$ abc', '200.000,00'),
      row('5', '100.000,00', '200,000.00'),
      row('6'),
    ].join('\n');

    expect(listFacts(parseCaixaList(HEAD + rows))).toMatchObject({
      rowCount: 6,
      unreadableMoneyRows: 3,
    });
  });
});

// BR-004-04 / DL-004-03 (owner's review of #185): the syntax of the CSV is part of its verdict. An
// unterminated quote in row 9 of a 10-row list swallows property 10 into row 9's cell, and 9 of 10
// rows is above the 0.8 ratio, so the row count alone declared the list valid.
describe('malformed CSV reaches the verdict', () => {
  const HEAD =
    'Data de geração:;10/11/2025;;\n' +
    'N° do imóvel;UF;Cidade;Bairro;Endereço;Preço;Valor de avaliação;Desconto;Descrição;Modalidade de venda;Link de acesso\n';
  const row = (n: number, description = 'Casa, 3 quartos') =>
    `${1000 + n};SP;CAMPINAS;CENTRO;RUA A;100.000,00;200.000,00;50,00;${description};Venda Online;https://venda-imoveis.caixa.gov.br/sistema/detalhe-imovel.asp?hdnimovel=${1000 + n}\n`;
  const list = (rows: string[]) => HEAD + rows.join('');
  const ten = Array.from({ length: 10 }, (_, i) => row(i + 1));
  const LAST = { generatedOn: '2025-11-09', rowCount: 10 };

  it('rejects an unterminated quote in row 9 although 9 of 10 rows still parse', () => {
    const csv = list([...ten.slice(0, 8), row(9, '"Casa sem fim'), ten[9] as string]);
    const parsed = parseCaixaList(csv);

    expect(parsed.rows).toHaveLength(9); // property 10 is swallowed into row 9
    expect(parsed.syntaxErrors).toEqual(['MissingQuotes']);
    expect(validateList(listFacts(parsed), LAST, 0.8, '2025-11-10')).toEqual({
      kind: 'rejected',
      reason: 'MALFORMED_CSV',
    });
  });

  it('carries the codes of the errors and never the text of the row (SC-15)', () => {
    const csv = list([row(1, '"SEGREDO-DA-LINHA'), row(2)]);
    const parsed = parseCaixaList(csv);

    expect(JSON.stringify(listFacts(parsed))).not.toContain('SEGREDO');
    expect(JSON.stringify(parsed.syntaxErrors)).not.toContain('SEGREDO');
  });

  it('rejects a stray quote at the start of a cell (InvalidQuotes)', () => {
    const parsed = parseCaixaList(list([row(1, '"Casa"x'), ...ten.slice(1)]));

    expect(parsed.syntaxErrors.length).toBeGreaterThan(0);
    expect(validateList(listFacts(parsed), LAST, 0.8, '2025-11-10').kind).toBe('rejected');
  });

  it('rejects a row with fewer cells than the header, as a download cut in a row has', () => {
    const cut = list(ten.slice(0, 9)) + '1010;SP;CAMPINAS;CEN';
    const parsed = parseCaixaList(cut);

    expect(parsed.syntaxErrors).toEqual([]);
    expect(parsed.irregularRows).toBe(1);
    expect(validateList(listFacts(parsed), LAST, 0.8, '2025-11-10')).toEqual({
      kind: 'rejected',
      reason: 'MALFORMED_CSV',
    });
  });

  it('rejects a row with more cells than the header, as an unquoted ; in a cell makes', () => {
    const parsed = parseCaixaList(list([row(1, 'Casa; sem aspas'), ...ten.slice(1)]));

    expect(parsed.irregularRows).toBe(1);
    expect(validateList(listFacts(parsed), LAST, 0.8, '2025-11-10')).toEqual({
      kind: 'rejected',
      reason: 'MALFORMED_CSV',
    });
  });

  it('accepts what is not an error: quoted cells holding ; and new lines, a trailing empty line', () => {
    const quoted = row(1, '"Casa; com ponto e vírgula\ne linha"');
    const csv = list([quoted, ...ten.slice(1)]) + '\n\n';
    const parsed = parseCaixaList(csv);

    expect(parsed.rows).toHaveLength(10);
    expect(parsed.syntaxErrors).toEqual([]);
    expect(parsed.irregularRows).toBe(0);
    expect(validateList(listFacts(parsed), LAST, 0.8, '2025-11-10')).toEqual({ kind: 'valid' });
  });

  it.each(['Lista_imoveis_geral.csv', 'Lista_imoveis_geral.latin1.csv', 'lista-bom-reordered.csv'])(
    'keeps the captured list %s valid',
    (name) => {
      const text = readCaixaFixture(name, name.includes('latin1') ? 'latin1' : 'utf8');
      const parsed = parseCaixaList(text);

      expect(parsed.syntaxErrors).toEqual([]);
      expect(parsed.irregularRows).toBe(0);
      expect(validateList(listFacts(parsed), null, 0.8, '2025-11-10')).toEqual({ kind: 'valid' });
    },
  );
});

describe('normalizeRows property type (BR-004-11 fallback)', () => {
  it('takes the type the description begins with, and null for a description that gives none', () => {
    const rows = normalizeRows(parseCsv(readCaixaFixture('Lista_imoveis_geral.csv')));

    expect(rows.map((row) => row.propertyType)).toEqual(['Terreno', 'Casa', 'Casa', 'Casa']);
    expect(
      normalizeRows([
        { UF: 'AC', Cidade: 'X', 'Modalidade de venda': 'Y', Descrição: 'sem tipo' },
      ])[0]?.propertyType,
    ).toBeNull();
    expect(
      normalizeRows([{ UF: 'AC', Cidade: 'X', 'Modalidade de venda': 'Y' }])[0]?.propertyType,
    ).toBeNull();
  });
});

describe('normalizeRows: a cell with nothing to say is absent, never guessed (BR-004-05)', () => {
  it('has no state and no city when UF and Cidade are blank', () => {
    const [row] = normalizeRows([
      { 'N° do imóvel': '1', UF: '', Cidade: '', 'Modalidade de venda': 'Venda Online' },
    ]);

    expect(row).toMatchObject({ code: '1', modality: 'Venda Online' });
    expect(row?.state).toBeUndefined();
    expect(row?.city).toBeUndefined();
  });

  it('has no number when the number cell is blank and the link carries no hdnimovel=', () => {
    const link = 'https://venda-imoveis.caixa.gov.br/sistema/busca-imovel.asp?sltTipoBusca=imoveis';
    const [row] = normalizeRows([
      { 'N° do imóvel': '', UF: 'AC', Cidade: 'CRUZEIRO DO SUL', 'Link de acesso': link },
    ]);

    expect(row?.code).toBeUndefined();
    expect(row?.detailsUrl).toBe(link);
  });
});
