// SC-15 / AR-46: the reminder channels never log the recipient, the user's name or the reminder
// text, with no provider configured (nothing is sent) or with one. Fake values only (TS-27).
import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WhatsAppService } from './whatsapp.service.js';
import type { ConfigService } from '@nestjs/config';
import { expectNoneLogged, spyOnLogger } from '../../test/support/logger-spy.js';

const PHONE = '+5500000000000';
const NAME = 'Fulana Ficticia';
const NOTE = 'nota-privada-ficticia';
const payload = {
  userName: NAME,
  auctionTitle: 'Casa ficticia',
  auctionCode: 'A-1',
  auctionCity: 'Natal',
  auctionState: 'RN',
  auctionDetailsUrl: 'https://example.test/a-1',
  description: NOTE,
};
const PERSONAL = [PHONE, NAME, NOTE];

// Only the provider key matters here: absent means no provider is configured.
const configOf = (values: object) =>
  ({ get: (key: string) => (values as Record<string, unknown>)[key] }) as unknown as ConfigService<
    never,
    true
  >;

afterEach(() => vi.restoreAllMocks());

describe.each([
  [
    'WhatsAppService',
    (config: object) => new WhatsAppService(configOf(config)),
    'WHATSAPP_API_KEY',
  ],
] as const)('%s logging', (_name, build, keyName) => {
  const send = (service: WhatsAppService) => service.sendReminderWhatsApp(PHONE, payload);

  it('answers failure and warns with no personal data when no provider is configured', async () => {
    const logger = spyOnLogger();
    const result = await send(build({ [keyName]: undefined }));
    expect(result).toEqual({ success: false, errorMessage: 'WHATSAPP_NOT_CONFIGURED' });
    expect(vi.mocked(Logger.prototype.warn).mock.calls).toEqual([
      ['WhatsApp reminder NOT sent, no provider is configured: auction A-1'],
    ]);
    expectNoneLogged(logger.loggedText(), PERSONAL);
  });

  it('logs no personal data when the message is sent', async () => {
    const logger = spyOnLogger();
    await send(build({ [keyName]: 'test-key' }));
    expectNoneLogged(logger.loggedText(), PERSONAL);
  });

  it('logs and returns only a stable code when the provider fails, never its message', async () => {
    const logger = spyOnLogger();
    // A Twilio-style error: numeric code, message quoting the destination number.
    const providerError = Object.assign(new Error(`The 'To' number ${PHONE} is not valid`), {
      code: 21211,
    });
    // The success log is the only call inside the try block, so making it throw stands in for the provider.
    vi.mocked(Logger.prototype.log).mockImplementationOnce(() => {
      throw providerError;
    });

    const result = await send(build({ [keyName]: 'test-key' }));

    expect(result).toEqual({ success: false, errorMessage: '21211' });
    expectNoneLogged(logger.loggedText(), PERSONAL);
    expect(logger.loggedText()).toContain('21211');
  });
});
