// BR-011-39, BR-012-20: only a failure that proves it says that a message was not accepted, and only a
// failure of the mail server leaves it open.
import { describe, expect, it } from 'vitest';
import { PermanentMailError, TemporaryMailError } from '../mailer.js';
import { mayHaveBeenAccepted, wasNotAccepted } from './mail-failure.js';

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

describe('mayHaveBeenAccepted', () => {
  it.each([
    ['a refusal', new PermanentMailError('EENVELOPE', true), false],
    ['a refused connection', new TemporaryMailError('ESOCKET', true), false],
    ['a timeout', new TemporaryMailError('ETIMEDOUT'), true],
    ['a fault of the program', new Error('boom'), false],
    ['nothing', undefined, false],
  ])('%s: %s', (_label, error, expected) => {
    expect(mayHaveBeenAccepted(error)).toBe(expected);
  });
});
