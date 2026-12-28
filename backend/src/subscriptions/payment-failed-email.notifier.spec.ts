// SPEC-012 BR-012-20: only the office's present owner is emailed when a renewal payment fails, and no
// address or name reaches a log (SC-15). Hand-written fakes of the members source and the mailer
// (TS-03, TS-07). With the real source and the webhook: test/integration/office-plan-owner.spec.ts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EmailService } from '../email/email.service.js';
import { TemporaryMailError } from '../email/mailer.js';
import { FakeEmailSender } from '../../test/fakes/fake-email-sender.js';
import { expectNoneLogged, spyOnLogger } from '../../test/support/logger-spy.js';
import { EmailPaymentFailedNotifier } from './payment-failed-email.notifier.js';
import type {
  MemberContact,
  OfficeMembersSource,
} from '../offices/contracts/office-members.source.js';

const OFFICE = '64b7f0000000000000000c01';
const ANA: MemberContact = {
  email: 'ana.ficticia@example.test',
  name: 'Ana Ficticia',
  emailVerified: true,
  role: 'owner',
};
const BRUNO: MemberContact = {
  email: 'bruno.ficticio@example.test',
  name: 'Bruno Ficticio',
  emailVerified: false,
  role: 'member',
};

class FakeMembers implements OfficeMembersSource {
  readonly asked: string[] = [];
  constructor(public contacts: readonly MemberContact[]) {}
  async memberContacts(officeId: string): Promise<readonly MemberContact[]> {
    this.asked.push(officeId);
    return this.contacts;
  }
  presentOwner(): Promise<never> {
    throw new Error('not asked here');
  }
}

function build(contacts: readonly MemberContact[]) {
  const members = new FakeMembers(contacts);
  const mailbox = new FakeEmailSender();
  const notifier = new EmailPaymentFailedNotifier(members, mailbox as unknown as EmailService);
  return { members, mailbox, notifier };
}

afterEach(() => vi.restoreAllMocks());

describe('EmailPaymentFailedNotifier', () => {
  it('BR-012-20: emails the owner, by name, and no other member', async () => {
    const t = build([BRUNO, ANA]);

    await expect(t.notifier.notifyPaymentFailed(OFFICE)).resolves.toBe(1);

    expect(t.members.asked).toEqual([OFFICE]);
    expect(t.mailbox.paymentFailedEmails).toEqual([
      { email: ANA.email, name: ANA.name, addressConfirmed: true },
    ]);
  });

  it('BR-011-39: the owner is read at each send, so the next one goes to who took the office over', async () => {
    const t = build([ANA, BRUNO]);
    await t.notifier.notifyPaymentFailed(OFFICE);
    t.members.contacts = [
      { ...ANA, role: 'member' },
      { ...BRUNO, role: 'owner' },
    ];

    await t.notifier.notifyPaymentFailed(OFFICE);

    expect(t.mailbox.paymentFailedEmails.map((sent) => sent.email)).toEqual([
      ANA.email,
      BRUNO.email,
    ]);
  });

  it.each([
    ['only the other members can be reached (the owner is deactivated, BR-009-15)', [BRUNO]],
    ['nobody can', []],
  ])('sends nothing and does not fail when %s', async (_label, contacts) => {
    const logger = spyOnLogger();
    const t = build(contacts);

    // 0 told: the webhook gives the event's email claim back.
    await expect(t.notifier.notifyPaymentFailed(OFFICE)).resolves.toBe(0);

    expect(t.mailbox.paymentFailedEmails).toEqual([]);
    expect(logger.loggedText()).toContain(OFFICE);
    expectNoneLogged(logger.loggedText(), [BRUNO.email, BRUNO.name]);
  });

  it('when it could not be sent it fails, so the claim is released and the provider retry sends it', async () => {
    const t = build([ANA, BRUNO]);
    t.mailbox.failFor.add(ANA.email);

    await expect(t.notifier.notifyPaymentFailed(OFFICE)).rejects.toThrow(
      'The payment failed email could not be sent',
    );
    expect(t.mailbox.paymentFailedEmails).toEqual([]); // and nobody gets it in the owner's place
  });

  it('BR-008-31: counts it as told when the mail server may have accepted it, so no second copy goes', async () => {
    const logger = spyOnLogger();
    const t = build([ANA, BRUNO]);
    const send = vi.spyOn(t.mailbox, 'sendPaymentFailedEmail');
    // The message was handed over, and the answer never came.
    send.mockRejectedValueOnce(new TemporaryMailError('ETIMEDOUT', false));

    await expect(t.notifier.notifyPaymentFailed(OFFICE)).resolves.toBe(1);

    expect(send).toHaveBeenCalledTimes(1);
    expect(logger.loggedText()).toContain('may have been sent');
    expectNoneLogged(logger.loggedText(), [ANA.email, ANA.name]);
  });

  it('a fault that is not the mail server’s fails, and is not taken for a sent email', async () => {
    const t = build([ANA]);
    vi.spyOn(t.mailbox, 'sendPaymentFailedEmail').mockRejectedValueOnce(new TypeError('a fault'));

    await expect(t.notifier.notifyPaymentFailed(OFFICE)).rejects.toThrow(
      'The payment failed email could not be sent',
    );
  });

  it('SC-15: neither an address nor a name is logged or thrown, sent or not', async () => {
    const logger = spyOnLogger();
    const t = build([ANA, BRUNO]);

    await t.notifier.notifyPaymentFailed(OFFICE);
    t.mailbox.failFor.add(ANA.email);
    const error = await t.notifier.notifyPaymentFailed(OFFICE).catch((thrown: unknown) => thrown);

    const seen = `${logger.loggedText()} ${String(error)} ${JSON.stringify(error)}`;
    expectNoneLogged(seen, [ANA.email, ANA.name, BRUNO.email, BRUNO.name]);
  });
});
