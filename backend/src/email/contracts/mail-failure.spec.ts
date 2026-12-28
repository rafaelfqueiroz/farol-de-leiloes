// BR-011-39: only a failure that proves it says that a message was not accepted.
import { describe, expect, it } from 'vitest';
import { PermanentMailError, TemporaryMailError } from '../mailer.js';
import { wasNotAccepted } from './mail-failure.js';

describe('wasNotAccepted', () => {
  it.each([
    ['a refusal', new PermanentMailError('EENVELOPE', true), true],
    ['a refused connection', new TemporaryMailError('ESOCKET', true), true],
    ['a timeout', new TemporaryMailError('ETIMEDOUT'), false],
    ['another error', new Error('boom'), false],
    ['nothing', undefined, false],
  ])('%s: %s', (_label, error, expected) => {
    expect(wasNotAccepted(error)).toBe(expected);
  });
});
