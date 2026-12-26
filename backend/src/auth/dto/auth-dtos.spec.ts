// BR-001-13, BR-001-01, BR-001-02, BR-001-31: the request contracts of the auth endpoints, run
// through the same ValidationPipe settings the app uses (app.setup.ts).
import 'reflect-metadata';
import { ValidationPipe, type Type } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ChangePasswordDto } from './change-password.dto.js';
import { UpdateProfileDto } from './update-profile.dto.js';
import { LoginDto } from './login.dto.js';
import { RegisterDto } from './register.dto.js';
import { RequestResetPasswordDto, ResetPasswordDto } from './reset-password.dto.js';
import { SetPasswordDto } from './set-password.dto.js';
import { VerifyEmailDto } from './verify-email.dto.js';
import { GoogleCodeDto, GoogleCompleteDto } from './google-code.dto.js';
import { DomainError } from '../../common/errors/domain-error.js';
import { propertyPaths } from '../../app.setup.js';
import { AcceptTermsDto } from '../../privacy/dto/accept-terms.dto.js';
import { RecordWhatsappConsentDto } from '../../privacy/dto/whatsapp-consent.dto.js';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  exceptionFactory: (errors) =>
    new DomainError('VALIDATION_FAILED', { fields: propertyPaths(errors) }),
});

function parse<T>(type: Type<T>, body: unknown): Promise<T> {
  return pipe.transform(body, { type: 'body', metatype: type });
}

async function failedFields<T>(type: Type<T>, body: unknown): Promise<string[]> {
  try {
    await parse(type, body);
  } catch (error) {
    return (error as DomainError).context['fields'] as string[];
  }
  return [];
}

const valid = {
  email: 'ana@example.test',
  password: 'twelve-chars',
  name: 'Ana',
  acceptTerms: true,
};

describe('SPEC-010 BR-010-15: no address under the reserved .invalid domain', () => {
  it.each([
    'purged-64b7f00000000000000ffff1@removed.invalid',
    'someone@removed.invalid',
    'a@b.INVALID',
    'a@sub.domain.invalid',
  ])('RegisterDto refuses %s', async (email) => {
    expect(await failedFields(RegisterDto, { ...valid, email })).toEqual(['email']);
  });

  it('every EmailField refuses it: login and reset request too', async () => {
    expect(await failedFields(LoginDto, { email: 'x@removed.invalid', password: 'p' })).toEqual([
      'email',
    ]);
    expect(await failedFields(RequestResetPasswordDto, { email: 'x@removed.invalid' })).toEqual([
      'email',
    ]);
  });

  it('still accepts a real address, one that merely contains "invalid", and the reserved test domain', async () => {
    for (const email of ['ana@example.test', 'invalid@example.com', 'ana@invalid-domain.com']) {
      expect(await failedFields(RegisterDto, { ...valid, email })).toEqual([]);
    }
  });
});

describe('RegisterDto', () => {
  it('BR-001-01: trims and lower-cases the email, and trims the name', async () => {
    const dto = await parse(RegisterDto, {
      ...valid,
      email: ' Ana@Example.TEST ',
      name: '  Ana  ',
    });

    expect(dto.email).toBe('ana@example.test');
    expect(dto.name).toBe('Ana');
  });

  it.each([
    ['7 characters', 'abcdefg', true],
    ['8 characters with no digit or symbol', 'abcdefgh', false],
    ['128 characters', 'a'.repeat(128), false],
    ['129 characters', 'a'.repeat(129), true],
  ])('BR-001-13: a password of %s', async (_label, password, rejected) => {
    const fields = await failedFields(RegisterDto, { ...valid, password });

    expect(fields).toEqual(rejected ? ['password'] : []);
  });

  it('BR-001-02: refuses a sign-up that declines the terms', async () => {
    expect(await failedFields(RegisterDto, { ...valid, acceptTerms: false })).toEqual([
      'acceptTerms',
    ]);
    // Required: absent is refused too, there is no account without the acceptance.
    const without: Partial<typeof valid> = { ...valid };
    delete without.acceptTerms;
    expect(await failedFields(RegisterDto, without)).toEqual(['acceptTerms']);
    expect(await failedFields(RegisterDto, { ...valid, acceptTerms: 'true' })).toEqual([
      'acceptTerms',
    ]);
  });

  it.each(['role', 'plan', 'subscriptionStatus', 'emailVerified', 'providers', 'status'])(
    'BR-001-31: a body with %s is refused as a whole',
    async (field) => {
      expect(await failedFields(RegisterDto, { ...valid, [field]: 'admin' })).toEqual([field]);
    },
  );

  it('refuses a blank name', async () => {
    expect(await failedFields(RegisterDto, { ...valid, name: '   ' })).toEqual(['name']);
  });
});

describe.each([
  ['RegisterDto', RegisterDto, valid],
  ['UpdateProfileDto', UpdateProfileDto, {}],
] as const)('BR-001-25: the name rule of %s', (_label, dto, base) => {
  const refused = (name: unknown) => failedFields(dto as Type<unknown>, { ...base, name });
  const parsedName = async (name: string) =>
    ((await parse(dto as Type<unknown>, { ...base, name })) as { name: string }).name;

  // counted in code points, so a character outside the BMP is one, not two
  it.each(['a', 'é', '李', '𠮷'])('accepts 120 of %s and refuses 121', async (character) => {
    expect(await refused(character.repeat(120))).toEqual([]);
    expect(await refused(character.repeat(121))).toEqual(['name']);
  });

  it('trims the ends before counting', async () => {
    expect(await parsedName(`  ${'a'.repeat(120)}  `)).toBe('a'.repeat(120));
    expect(await parsedName('\tAna Souza\r\n')).toBe('Ana Souza');
  });

  it.each([
    ['a line feed', '\n'],
    ['a carriage return', '\r'],
    ['a tab', '\t'],
    ['a null character', '\u0000'],
    ['a delete character', '\u007F'],
    ['a next-line control', '\u0085'],
    ['a line separator', '\u2028'],
    ['a paragraph separator', '\u2029'],
    ['a direction override', '\u202E'],
  ])('refuses %s inside the name', async (_what, character) => {
    expect(await refused(`Ana${character}Souza`)).toEqual(['name']);
  });

  it.each([
    'João Antônio de Sá',
    "Zoë O'Brien-Ñúñez",
    'Мария Иванова',
    'محمد علي',
    '山田 太郎',
    'क्\u200Dष',
    'می\u200Cروم',
    'Νίκος Παπαδόπουλος',
    'דוד כהן',
    'ひまり さくら',
    '김민준',
    'สมชาย ใจดี',
    'አበበ',
    '👩\u200D💻',
    '❤\uFE0F',
    '1\uFE0F\u20E3',
    'Ana 🏠',
    '\u3164Ana',
  ])('accepts %s as typed', async (name) => {
    expect(await parsedName(name)).toBe(name);
  });

  it('counts every character toward the limit, variation selectors included', async () => {
    expect(await refused('a\uFE0F'.repeat(60))).toEqual([]);
    expect(await refused(`${'a\uFE0F'.repeat(60)}a`)).toEqual(['name']);
    expect(await refused(`${'a\uFE0E'.repeat(60)}a`)).toEqual(['name']);
  });

  it.each([
    ['a zero-width space', '\u200B'],
    ['a zero-width joiner', '\u200D'],
    ['a word joiner', '\u2060'],
    ['a soft hyphen', '\u00AD'],
    ['a variation selector', '\uFE0F'],
    ['a combining mark alone', '\u0301'],
    ['the Hangul filler', '\u3164'],
    ['the Hangul choseong and jungseong fillers', '\u115F\u1160'],
    ['the halfwidth Hangul filler', '\uFFA0'],
    ['the blank Braille pattern', '\u2800'],
    ['the musical null notehead', '\u{1D159}'],
    ['the blank Egyptian hieroglyphs', '\u{13441}\u{13442}'],
    ['a private-use character', '\uE000'],
    ['an unassigned code point', '\u0378'],
    ['a tag character', '\u{E0041}'],
    ['invisible characters between spaces', ' \u200B \u3164 '],
  ])('needs a visible character: refuses %s as the whole name', async (_what, name) => {
    expect(await refused(name)).toEqual(['name']);
  });
});

describe('new-password fields', () => {
  it.each([
    ['ResetPasswordDto', ResetPasswordDto, { token: 'abc' }],
    ['ChangePasswordDto', ChangePasswordDto, { currentPassword: 'old' }],
    ['SetPasswordDto', SetPasswordDto, {}],
  ] as const)('BR-001-13: %s takes 8 to 128 characters', async (_name, type, rest) => {
    const body = (newPassword: string) => ({ ...rest, newPassword });

    expect(await failedFields(type as Type<unknown>, body('1234567'))).toEqual(['newPassword']);
    expect(await failedFields(type as Type<unknown>, body('abcdefgh'))).toEqual([]);
    expect(await failedFields(type as Type<unknown>, body('a'.repeat(129)))).toEqual([
      'newPassword',
    ]);
  });
});

describe('emails and tokens', () => {
  it.each([
    ['LoginDto', LoginDto, { password: 'x' }],
    ['RequestResetPasswordDto', RequestResetPasswordDto, {}],
  ] as const)('BR-001-01: %s normalises the email', async (_name, type, rest) => {
    const dto = (await parse(type as Type<{ email: string }>, {
      ...rest,
      email: ' Ana@Example.TEST',
    })) as { email: string };

    expect(dto.email).toBe('ana@example.test');
  });

  it('refuses a token that is not text or is oversized', async () => {
    expect(await failedFields(VerifyEmailDto, { token: { $ne: null } })).toEqual(['token']);
    expect(await failedFields(VerifyEmailDto, { token: 'a'.repeat(257) })).toEqual(['token']);
    expect(await failedFields(ResetPasswordDto, { token: '', newPassword: 'abcdefgh' })).toEqual([
      'token',
    ]);
  });
});

describe('UpdateProfileDto (BR-001-25, BR-001-27, BR-001-29)', () => {
  it('accepts name, phone and email, normalising each', async () => {
    const dto = await parse(UpdateProfileDto, {
      name: '  Ana Teste ',
      phone: '(84) 99999-1234',
      email: ' Ana@Example.TEST ',
    });

    expect(dto).toMatchObject({
      name: 'Ana Teste',
      phone: '+5584999991234',
      email: 'ana@example.test',
    });
  });

  it('accepts an empty body (nothing to change)', async () => {
    expect(await failedFields(UpdateProfileDto, {})).toEqual([]);
  });

  it.each([
    ['role', 'admin'],
    ['plan', 'premium'],
    ['subscriptionStatus', 'active'],
    ['providers', ['google']],
    ['emailVerified', true],
    ['status', 'closed'],
    ['googleId', 'g-1'],
    ['password', 'a new password'],
    ['stripeCustomerId', 'cus_1'],
    ['pendingEmail', 'x@example.test'],
    ['cpf', '00000000000'],
    ['dateOfBirth', '1990-01-01'],
    ['sex', 'female'],
    ['address', { city: 'Natal' }],
  ])('BR-001-29: a body with %s is refused as a whole', async (field, value) => {
    expect(await failedFields(UpdateProfileDto, { name: 'X', [field]: value })).toEqual([field]);
  });

  it('refuses a blank, oversized or non-text name; 120 characters are fine', async () => {
    expect(await failedFields(UpdateProfileDto, { name: '   ' })).toEqual(['name']);
    expect(await failedFields(UpdateProfileDto, { name: 'a'.repeat(121) })).toEqual(['name']);
    expect(await failedFields(UpdateProfileDto, { name: 7 })).toEqual(['name']);
    expect(await failedFields(UpdateProfileDto, { name: 'a'.repeat(120) })).toEqual([]);
  });

  it.each([
    ['(84) 99999-1234', '+5584999991234'],
    ['+55 84 3222-1234', '+558432221234'],
  ])('BR-001-27: phone %s is stored as %s', async (input, stored) => {
    expect((await parse(UpdateProfileDto, { phone: input })).phone).toBe(stored);
  });

  it.each(['', '   ', null])('BR-001-27: phone %j clears the phone (null)', async (input) => {
    expect((await parse(UpdateProfileDto, { phone: input })).phone).toBeNull();
  });

  it.each(['99999-1234', '(84) 9999-123', 'telefone', 5584999991234, { $ne: null }])(
    'BR-001-27: phone %j is refused',
    async (input) => {
      expect(await failedFields(UpdateProfileDto, { phone: input })).toEqual(['phone']);
    },
  );

  it('refuses an email that is not an email', async () => {
    expect(await failedFields(UpdateProfileDto, { email: 'not-an-email' })).toEqual(['email']);
  });
});

describe('GoogleCodeDto and GoogleCompleteDto (BR-001-09, BR-001-20, SPEC-010 BR-010-01)', () => {
  it('accepts a code of 1 to 256 characters', async () => {
    await expect(parse(GoogleCodeDto, { code: 'a' })).resolves.toMatchObject({ code: 'a' });
    await expect(parse(GoogleCodeDto, { code: 'a'.repeat(256) })).resolves.toBeDefined();
  });

  it.each([
    ['empty', ''],
    ['too long', 'a'.repeat(257)],
    ['a number', 12345],
    ['an operator object', { $ne: null }],
    ['missing', undefined],
  ])('refuses a code that is %s', async (_label, code) => {
    expect(await failedFields(GoogleCodeDto, { code })).toEqual(['code']);
  });

  it('refuses any other property', async () => {
    expect(await failedFields(GoogleCodeDto, { code: 'a', userId: 'x' })).toEqual(['userId']);
  });

  it('SPEC-010 BR-010-01: completing requires acceptTerms to be exactly true', async () => {
    await expect(parse(GoogleCompleteDto, { code: 'a', acceptTerms: true })).resolves.toBeDefined();
    for (const acceptTerms of [false, 'true', 1, null, undefined]) {
      expect(await failedFields(GoogleCompleteDto, { code: 'a', acceptTerms })).toEqual([
        'acceptTerms',
      ]);
    }
  });

  it('BR-001-31: completing carries no role, plan or provider', async () => {
    const extra = { code: 'a', acceptTerms: true, role: 'admin', providers: ['local'] };
    expect(await failedFields(GoogleCompleteDto, extra)).toEqual(['role', 'providers']);
  });
});

// SPEC-010 BR-010-01, BR-010-03, BR-010-27: the consent fields of the sign-up contracts, the accept
// request and the WhatsApp answer.
describe.each([
  ['RegisterDto', RegisterDto, valid],
  ['GoogleCompleteDto', GoogleCompleteDto, { code: 'a', acceptTerms: true }],
] as const)('%s consent fields (SPEC-010)', (_name, type, base) => {
  const fieldsOf = (extra: Record<string, unknown>) =>
    failedFields(type as Type<unknown>, { ...base, ...extra });

  it('BR-010-01: the versions and the WhatsApp choice are optional', async () => {
    expect(await fieldsOf({})).toEqual([]);
    expect(await fieldsOf({ termsVersion: '0.1', privacyVersion: '0.1' })).toEqual([]);
    expect(await fieldsOf({ whatsappConsent: true })).toEqual([]);
    expect(await fieldsOf({ whatsappConsent: false })).toEqual([]);
  });

  it.each(['', 'v1', '1.', '0.1; drop', 'a'.repeat(33), 1, { $ne: null }])(
    'BR-010-01: refuses a version that is not a dotted number (%j)',
    async (version) => {
      expect(await fieldsOf({ termsVersion: version })).toEqual(['termsVersion']);
      expect(await fieldsOf({ privacyVersion: version })).toEqual(['privacyVersion']);
    },
  );

  it.each(['true', 1, 'yes', null, {}])('BR-010-27: refuses whatsappConsent %j', async (value) => {
    // null is an explicit "no value", which IsOptional lets through; the rest are refused.
    const fields = await fieldsOf({ whatsappConsent: value });
    expect(fields).toEqual(value === null ? [] : ['whatsappConsent']);
  });
});

describe('AcceptTermsDto (SPEC-010 BR-010-05)', () => {
  it('needs both versions, as dotted numbers', async () => {
    await expect(
      parse(AcceptTermsDto, { termsVersion: '0.2', privacyVersion: '1.0' }),
    ).resolves.toMatchObject({ termsVersion: '0.2', privacyVersion: '1.0' });
    expect(await failedFields(AcceptTermsDto, {})).toEqual(['termsVersion', 'privacyVersion']);
    expect(
      await failedFields(AcceptTermsDto, { termsVersion: '0.2', privacyVersion: 'x' }),
    ).toEqual(['privacyVersion']);
  });

  it('BR-002-11: a body naming an account is refused as a whole', async () => {
    expect(
      await failedFields(AcceptTermsDto, {
        termsVersion: '0.1',
        privacyVersion: '0.1',
        userId: 'x',
      }),
    ).toEqual(['userId']);
  });
});

describe('RecordWhatsappConsentDto (SPEC-010 BR-010-27)', () => {
  it.each(['granted', 'withdrawn', 'declined'])('accepts the action %s', async (action) => {
    await expect(
      parse(RecordWhatsappConsentDto, { action, method: 'privacy_page' }),
    ).resolves.toBeDefined();
  });

  it('refuses an unknown action, and the sign-up method, which only the sign-up records', async () => {
    expect(
      await failedFields(RecordWhatsappConsentDto, { action: 'maybe', method: 'privacy_page' }),
    ).toEqual(['action']);
    expect(
      await failedFields(RecordWhatsappConsentDto, { action: 'granted', method: 'signup' }),
    ).toEqual(['method']);
    expect(await failedFields(RecordWhatsappConsentDto, {})).toEqual(['action', 'method']);
  });

  it('BR-002-11: a body naming an account is refused as a whole', async () => {
    expect(
      await failedFields(RecordWhatsappConsentDto, {
        action: 'withdrawn',
        method: 'privacy_page',
        userId: '64b7f0000000000000000001',
      }),
    ).toEqual(['userId']);
  });
});
