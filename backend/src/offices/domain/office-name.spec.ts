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
    'भारत.भारत', // a label that ends with a combining mark
  ])('refuses %j: a mail program would make it a link', (name) => {
    expect(isOfficeName(name)).toBe(false);
  });

  it.each([
    'site.\u200Bcom',
    'site\u00AD.com',
    'w\u2060ww.x',
    'http:\u200B//x',
    'site．com', // the full-width dot
    'site。com', // the ideographic full stop, a dot in an address too
    'ｗｗｗ.x',
  ])('refuses %j: a link behind a character that hides or imitates another', (name) => {
    expect(isOfficeName(name)).toBe(false);
  });
});
