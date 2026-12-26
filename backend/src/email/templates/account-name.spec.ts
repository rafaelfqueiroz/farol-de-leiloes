// SPEC-008 part L: the account name as an e-mail prints it: one line, at most NAME_MAX_LENGTH
// characters, so the greeting always renders on one line. Fake values only (TS-27).
import { describe, expect, it } from 'vitest';
import { NAME_MAX_LENGTH } from '../../users/domain/person-name.js';
import { renderEmail } from '../layout/render-email.js';
import { accountName, greeting } from './account-name.js';
import { getPaymentFailedEmail } from './payment-failed.template.js';
import { getSupportNoticeEmail } from './support.template.js';
import { getPasswordResetEmail } from './verification.template.js';

const SITE = 'https://farol.example.test';
const LINK = `${SITE}/pagina-ficticia`;
const SUPPORT = 'suporte-ficticio@example.test';

describe('the account name in an e-mail', () => {
  it('is one line, with no control or bidirectional character', () => {
    expect(accountName('  Fulana\r\nBcc: x\u202E  Ficticia ')).toBe('Fulana Bcc: x Ficticia');
  });

  it('is cut at NAME_MAX_LENGTH characters, never in the middle of one', () => {
    expect(accountName('a'.repeat(NAME_MAX_LENGTH))).toHaveLength(NAME_MAX_LENGTH);
    expect(accountName('a'.repeat(NAME_MAX_LENGTH + 1))).toBe('a'.repeat(NAME_MAX_LENGTH));
    expect(accountName('🏠'.repeat(NAME_MAX_LENGTH + 1))).toBe('🏠'.repeat(NAME_MAX_LENGTH));
  });

  it('leaves no space at the end of a cut name', () => {
    expect(accountName(`${'a'.repeat(NAME_MAX_LENGTH - 1)} b`)).toBe(
      'a'.repeat(NAME_MAX_LENGTH - 1),
    );
  });

  it.each([undefined, '', ' \n ', '\u202E', '\u200B\u3164'])(
    'greets with "Olá." for the name %j',
    (name) => {
      expect(greeting(name, true)).toEqual({ type: 'paragraph', text: 'Olá.' });
    },
  );

  it('uses the name once the address is confirmed, and not before', () => {
    expect(greeting('Fulana', true)).toEqual({
      type: 'paragraph',
      text: 'Olá, {name}.',
      strong: { name: 'Fulana' },
    });
    expect(greeting('Fulana', false)).toEqual({ type: 'paragraph', text: 'Olá.' });
  });

  const LONG = `${'Fulana '.repeat(40)}\nFim`;
  const CUT = 'Fulana '.repeat(40).slice(0, NAME_MAX_LENGTH).trim();

  it.each([
    ['password recovery', () => getPasswordResetEmail(LONG, LINK, SUPPORT, true), `Olá, ${CUT}.`],
    ['payment failed', () => getPaymentFailedEmail(LONG, LINK, SUPPORT, true), `Olá, ${CUT}.`],
    [
      'support notice',
      () =>
        getSupportNoticeEmail({
          protocol: 'FL-2026-000001',
          subject: 'Assunto',
          message: 'Mensagem',
          requesterName: LONG,
          requesterEmail: 'fulana.ficticia@example.test',
        }),
      `Solicitante: ${CUT} (fulana.ficticia@example.test)`,
    ],
  ])('the %s e-mail prints it cut, on one line', (_kind, content, line) => {
    expect(renderEmail(content(), SITE).text.split('\n')).toContain(line);
  });
});
