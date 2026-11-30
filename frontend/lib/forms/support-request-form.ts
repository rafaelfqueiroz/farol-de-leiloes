// SPEC-009 BR-009-05, BR-009-08: the rules of the support request form. The API checks all of it
// again (AR-51); this names the broken field before the round trip, and measures the text the way
// the API does: the subject is one line (line breaks and control characters become spaces, runs of
// space collapse) and both are trimmed before they are counted.

export const SUBJECT_LENGTH = { min: 3, max: 200 } as const;
export const MESSAGE_LENGTH = { min: 10, max: 5000 } as const;

const UNSAFE_IN_ONE_LINE = /[\p{Cc}\u2028\u2029\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069]/gu;

/** `text` as the one line the API stores (backend common/text/single-line.ts). */
export function singleLine(text: string): string {
  return text.replace(UNSAFE_IN_ONE_LINE, ' ').replace(/\s+/g, ' ').trim();
}

export interface SupportRequestFormValues {
  subject: string;
  message: string;
  /** BR-009-08: unticked until the person ticks it. */
  allowDataAccess: boolean;
}

export interface SupportRequestFormErrors {
  /** `length`: fewer than 3 or more than 200 characters. */
  subject?: 'length';
  message?: { kind: 'short' } | { kind: 'long'; excess: number };
}

/** What the API receives, and what the success screen shows as the copy of the message. */
export function supportRequestBody(values: SupportRequestFormValues): SupportRequestFormValues {
  return {
    subject: singleLine(values.subject),
    message: values.message.trim(),
    allowDataAccess: values.allowDataAccess,
  };
}

/** The error of each broken field; an empty object means the form is valid. */
export function supportRequestErrors(values: SupportRequestFormValues): SupportRequestFormErrors {
  const { subject, message } = supportRequestBody(values);
  const errors: SupportRequestFormErrors = {};
  if (subject.length < SUBJECT_LENGTH.min || subject.length > SUBJECT_LENGTH.max) {
    errors.subject = 'length';
  }
  if (message.length < MESSAGE_LENGTH.min) errors.message = { kind: 'short' };
  if (message.length > MESSAGE_LENGTH.max) {
    errors.message = { kind: 'long', excess: message.length - MESSAGE_LENGTH.max };
  }
  return errors;
}
