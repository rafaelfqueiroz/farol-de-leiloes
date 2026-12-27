// SPEC-011 BR-011-03: the name an office may have. Hand-written cases (TS-04, TS-08).
import { describe, expect, it } from 'vitest';
import { isOfficeName } from './office-name.js';

describe('isOfficeName (BR-011-03)', () => {
  it.each([
    'Azul Assessoria',
    'Escritório São João & Irmãos',
    'Escrito\u0301rio', // the accent as a character of its own
    'Silva & Filhos Ltda.',
    'S.A.',
    'Leilões do Sul S.A.',
    'A.B. Imóveis',
    'Dr. João P. Souza',
    '3.5 Leilões',
    'Lote 1.2.3',
    'Casa 7... e outras',
    'Leilões 24/7: compra e venda',
    'WWW Assessoria',
    'X',
    '🏠',
    '👩‍💼 Assessoria', // an emoji joined by an invisible character
  ])('accepts %j', (name) => {
    expect(isOfficeName(name)).toBe(true);
  });

  it.each(['a', 'ã', '🏠'])('counts characters, not bytes: 80 of %j fit and 81 do not', (one) => {
    expect(isOfficeName(one.repeat(80))).toBe(true);
    expect(isOfficeName(one.repeat(81))).toBe(false);
  });

  it.each(['', ' ', '\u00A0', '\u200B', '\u200D\uFE0F', '\u3164', '\u2800'])(
    'refuses %j: nothing to read',
    (name) => {
      expect(isOfficeName(name)).toBe(false);
    },
  );

  it.each([
    'Azul\nAssessoria',
    'Azul\r\nAssessoria',
    'Azul\tAssessoria',
    'Azul\u0000Assessoria',
    'Azul\u0085Assessoria',
    'Azul\u2028Assessoria',
    'Azul \u202EairosessA',
  ])('refuses %j: a line break, a control or a direction character', (name) => {
    expect(isOfficeName(name)).toBe(false);
  });

  it.each([
    'http://',
    'https://azul.example',
    'Azul ftp://x',
    'www.x',
    'Azul WWW.x',
    'site.com',
    'Azul Site.Com',
    'site.com.br',
    'Visite site.com, agora',
    'leilões.com',
    'leiloes.imóveis',
    'contato@azul.example',
    'azul.xn--p1ai',
    '7.com',
    'Silva Cia.Ltda', // no list of the real endings: it is written with a space
    '🏠.com',
    '192.0.2.10',
    'Azul 192.0.2.10/login',
    '192.0.2.10:8080',
    'भारत.भारत', // a label that ends with a combining mark
  ])('refuses %j: it has a link or an address', (name) => {
    expect(isOfficeName(name)).toBe(false);
  });

  it.each([
    'Central 0800 000 0000',
    'Silva (84) 90000-0000',
    'Fale 84 3000-0000', // ten digits: a landline with its area code
    'Imóveis +55 84 90000 0000',
    '84900000000',
    'Azul 123456789 0', // ten digits
    'CPF 123.456.789-00', // the same shape as a phone number, and refused with it
    'CNPJ 12345678000190',
    '８４ ３０００-００００', // full-width digits
    '843000\u200B-\u20600000', // undrawn characters between them
    '843000\u00A00000', // a no-break space
    '843000\u20110000', // a no-break hyphen
    '843000\u20130000', // the longer dash a phone or an editor puts in by itself
    '843000\u22120000', // a minus sign
  ])('refuses %j: it has a phone number', (name) => {
    expect(isOfficeName(name)).toBe(false);
  });

  it.each([
    'Leilões 2026',
    'Rua 25 de Março 1200 Imóveis',
    'Grupo 100% 24 Horas',
    'Azul 1998-2026',
    'CEP 59000-000',
    'Ligue 4000-0000', // eight digits: the product's owner accepts a number this short
    '90000-0000', // nine digits
    'Azul (12) 345-6789',
    '843000 a 0000', // a letter breaks the run
    '843000,0000', // and so does a comma
    'CNPJ 12.345.678/0001-90', // or the slash of a CNPJ
  ])('accepts %j: digits that are no phone number', (name) => {
    expect(isOfficeName(name)).toBe(true);
  });

  it.each([
    'site.\u200Bcom',
    'site\u00AD.com',
    'w\u2060ww.x',
    'http:\u200B//x',
    'site．com', // the full-width dot
    'site。com', // the ideographic full stop, a dot in an address too
    'ｗｗｗ.x',
    '１９２.0.2.1\u200B0',
  ])('refuses %j: a link behind a character that hides or imitates another', (name) => {
    expect(isOfficeName(name)).toBe(false);
  });
});
