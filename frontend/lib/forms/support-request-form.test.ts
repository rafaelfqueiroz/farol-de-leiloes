// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { singleLine, supportRequestBody, supportRequestErrors } from './support-request-form';

const form = (subject: string, message: string) => ({ subject, message, allowDataAccess: false });
const ok = 'Mensagem com mais de dez caracteres.';

describe('BR-009-05: the limits of a support request', () => {
  it.each([
    ['2 characters', 'ab', false],
    ['3 characters', 'abc', true],
    ['200 characters', 'a'.repeat(200), true],
    ['201 characters', 'a'.repeat(201), false],
    ['only spaces', '       ', false],
    ['2 characters among spaces', '  ab  ', false],
  ])('subject of %s: valid %s', (_label, subject, valid) => {
    expect(supportRequestErrors(form(subject, ok)).subject).toBe(valid ? undefined : 'length');
  });

  it.each([
    [9, { kind: 'short' }],
    [10, undefined],
    [5000, undefined],
    [5001, { kind: 'long', excess: 1 }],
    [5012, { kind: 'long', excess: 12 }],
  ])('a message of %d characters', (length, expected) => {
    expect(supportRequestErrors(form('Assunto', 'a'.repeat(length))).message).toEqual(expected);
  });

  it('counts the message after trimming it', () => {
    expect(supportRequestErrors(form('Assunto', '   123456789   ')).message).toEqual({
      kind: 'short',
    });
  });

  it('sends the subject as one line and the message trimmed, keeping its line breaks', () => {
    expect(singleLine(' a\r\nb\tc\u202Ed ')).toBe('a b c d');
    expect(supportRequestBody(form(' Um\nassunto ', '\n linha 1\nlinha 2 \n'))).toEqual({
      subject: 'Um assunto',
      message: 'linha 1\nlinha 2',
      allowDataAccess: false,
    });
  });
});
