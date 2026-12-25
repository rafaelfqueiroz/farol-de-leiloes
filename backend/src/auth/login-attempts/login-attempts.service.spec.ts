// BR-001-15, SC-04: the keys and the decisions the throttle makes from what its repository returns.
// The window, count and ban arithmetic runs inside MongoDB (an aggregation-pipeline upsert), so it
// is proven against a real database with a fake clock in
// test/integration/auth-sessions-tokens.spec.ts (TS-02).
import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { DomainError } from '../../common/errors/domain-error.js';
import { FakeClock, MINUTE } from '../../../test/fakes/fake-clock.js';
import { FakeLoginAttemptsRepository } from '../../../test/fakes/fake-auth-repositories.js';
import type { LoginAttemptsRepository } from './login-attempts.repository.js';
import { LOGIN_ATTEMPT_RULE, LoginAttemptsService } from './login-attempts.service.js';

function build() {
  const repo = new FakeLoginAttemptsRepository();
  const clock = new FakeClock();
  const service = new LoginAttemptsService(repo as unknown as LoginAttemptsRepository, clock);
  return { service, repo, clock };
}

describe('LoginAttemptsService', () => {
  it('BR-001-15: the rule is 10 attempts in 15 minutes, then 15 minutes of refusal', () => {
    expect(LOGIN_ATTEMPT_RULE).toEqual({ limit: 10, windowMs: 15 * MINUTE, banMs: 15 * MINUTE });
  });

  it('reserves an attempt against the normalised email and the origin', async () => {
    const { service, repo } = build();

    await service.reserve('  Ana@Example.TEST ', '203.0.113.7');

    expect([...repo.reserved.keys()].sort()).toEqual(['email:ana@example.test', 'ip:203.0.113.7']);
  });

  it('SC-04: keys the origin by its normalised form (mapped IPv4, IPv6 /64)', async () => {
    const { service, repo } = build();

    await service.reserve('a@example.test', '::ffff:203.0.113.7');
    await service.reserve('b@example.test', '2001:db8:1:2:aaaa:bbbb:cccc:dddd');

    expect([...repo.reserved.keys()]).toContain('ip:203.0.113.7');
    expect([...repo.reserved.keys()]).toContain('ip:2001:db8:1:2::/64');
  });

  it.each([
    ['the same email', 'email:ana@example.test'],
    ['the same origin', 'ip:203.0.113.7'],
  ])('refuses with TOO_MANY_ATTEMPTS while %s is banned', async (_label, key) => {
    const { service, repo } = build();
    repo.block(key);

    await expect(service.reserve('Ana@example.test', '203.0.113.7')).rejects.toEqual(
      new DomainError('TOO_MANY_ATTEMPTS'),
    );
  });

  it('does not charge the origin for an attempt refused on the email', async () => {
    const { service, repo } = build();
    repo.block('email:ana@example.test');

    await expect(service.reserve('ana@example.test', '203.0.113.7')).rejects.toBeInstanceOf(
      DomainError,
    );

    // Counted first, then given back: the origin's count is where it was.
    expect(repo.reserved.get('ip:203.0.113.7')).toBe(0);
    expect(repo.released).toEqual(['ip:203.0.113.7']);
  });

  it('BR-001-15: a refused origin is answered before the email attempt is counted', async () => {
    const { service, repo } = build();
    repo.block('ip:203.0.113.7');

    await expect(service.reserve('ana@example.test', '203.0.113.7')).rejects.toEqual(
      new DomainError('TOO_MANY_ATTEMPTS'),
    );

    expect([...repo.reserved.keys()]).toEqual(['ip:203.0.113.7']);
    expect(repo.released).toEqual([]);
  });

  it('gives back the origin reservation at the instant it was counted', async () => {
    const { service, repo, clock } = build();
    repo.block('email:ana@example.test');
    const reserve = repo.reserve.bind(repo);
    repo.reserve = async (key: string, now: Date) => {
      const reserved = await reserve(key, now);
      clock.advance(1);
      return reserved;
    };
    const counted = clock.now();

    await expect(service.reserve('ana@example.test', '203.0.113.7')).rejects.toBeInstanceOf(
      DomainError,
    );

    expect(repo.releasedAt).toEqual([counted]);
  });

  it('still answers TOO_MANY_ATTEMPTS when giving the origin reservation back fails', async () => {
    const { service, repo } = build();
    repo.block('email:ana@example.test');
    repo.release = async () => {
      throw new Error('release failed');
    };

    await expect(service.reserve('ana@example.test', '203.0.113.7')).rejects.toEqual(
      new DomainError('TOO_MANY_ATTEMPTS'),
    );
  });

  it.each([
    [
      'an error',
      new TypeError('could not release ip:203.0.113.7 for ana@example.test'),
      'TypeError',
    ],
    ['anything else', 'ip:203.0.113.7', 'unknown'],
  ])('SC-15: a failed release (%s) is logged without its text', async (_label, thrown, name) => {
    const { service, repo } = build();
    repo.block('email:ana@example.test');
    repo.release = async () => {
      throw thrown;
    };
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await expect(service.reserve('ana@example.test', '203.0.113.7')).rejects.toBeInstanceOf(
      DomainError,
    );

    expect(warn.mock.calls).toEqual([[`sign-in attempt reservation not released: ${name}`]]);
    warn.mockRestore();
  });

  it.each([
    ['succeeds', false],
    ['fails too', true],
  ])(
    'gives the origin reservation back when counting the email fails, and keeps that error (release %s)',
    async (_label, releaseFails) => {
      const { service, repo, clock } = build();
      const failure = new Error('database unavailable');
      const reserve = repo.reserve.bind(repo);
      repo.reserve = async (key: string, now: Date) => {
        clock.advance(1);
        if (key.startsWith('email:')) throw failure;
        return reserve(key, now);
      };
      const release = repo.release.bind(repo);
      repo.release = async (key: string, at: Date) => {
        await release(key, at);
        if (releaseFails) throw new Error('release failed');
      };

      const counted = clock.now();

      await expect(service.reserve('ana@example.test', '203.0.113.7')).rejects.toBe(failure);

      expect(repo.released).toEqual(['ip:203.0.113.7']);
      expect(repo.releasedAt).toEqual([counted]);
      expect(repo.reserved.get('ip:203.0.113.7')).toBe(0);
    },
  );

  it('allows when neither the email nor the origin is banned', async () => {
    const { service, repo, clock } = build();
    repo.block('email:someone-else@example.test');

    // The reservation names the instant it was counted at.
    await expect(service.reserve('ana@example.test', '203.0.113.7')).resolves.toEqual({
      at: clock.now(),
    });
  });

  it('BR-001-15: success clears the email counter and gives back one origin reservation', async () => {
    const { service, repo, clock } = build();
    const first = await service.reserve('ana@example.test', '203.0.113.7');
    clock.advance(MINUTE);
    await service.reserve('ana@example.test', '203.0.113.7');

    clock.advance(MINUTE);
    await service.recordSuccess('Ana@Example.test', '203.0.113.7', first);

    expect(repo.reserved.has('email:ana@example.test')).toBe(false);
    expect(repo.reserved.get('ip:203.0.113.7')).toBe(1);
    // It is the attempt's own reservation that goes back (made 2 minutes earlier), not "the
    // latest": the instant travels from reserve to recordSuccess.
    expect(repo.released).toEqual(['ip:203.0.113.7']);
    expect(repo.releasedAt).toEqual([first.at]);
  });
});
