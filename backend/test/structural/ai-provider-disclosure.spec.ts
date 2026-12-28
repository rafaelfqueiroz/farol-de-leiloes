// #101, SC-30: a subprocessor is in the privacy policy BEFORE it receives data. Production sends
// the text of a natural-language search to Google Cloud (Vertex AI) only. Today nothing reaches it
// because no account is an office member (access.module.ts binds NoMembershipSource, SC-22). The
// PR that binds a real membership source opens the search to real people, so by then the privacy
// policy IN FORCE must name the provider: this fails that PR until a text that names it has taken
// effect (privacy 0.3, from 30/12/2026, or a later one).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { currentVersion } from '../../src/privacy/domain/legal-versions.js';
import { LEGAL_REGISTRY } from '../../src/privacy/legal/registry.js';

const ACCESS_MODULE = join(import.meta.dirname, '..', '..', 'src', 'access', 'access.module.ts');
const NO_MEMBERSHIP = /provide:\s*MEMBERSHIP_SOURCE,\s*useClass:\s*NoMembershipSource\b/;

/** The check itself, so it is tested on its own inputs. */
export function aiProviderDisclosureProblem(
  accessModule: string,
  privacyInForce: string | undefined,
): string | undefined {
  const code = accessModule.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  if (NO_MEMBERSHIP.test(code)) return undefined; // no search can reach the provider
  if (privacyInForce !== undefined && privacyInForce.includes('Vertex AI')) return undefined;
  return 'a real MEMBERSHIP_SOURCE is bound but the privacy policy in force does not name Google Cloud (Vertex AI) (SC-30)';
}

describe('SC-30: the AI provider is disclosed before a search can reach it', () => {
  it('holds for the repository as it is', () => {
    const inForce = currentVersion('privacy', LEGAL_REGISTRY, new Date())?.content;
    expect(
      aiProviderDisclosureProblem(readFileSync(ACCESS_MODULE, 'utf8'), inForce),
    ).toBeUndefined();
  });

  it('is satisfied while no account is an office member, whatever the policy says', () => {
    const closed = 'providers: [{ provide: MEMBERSHIP_SOURCE, useClass: NoMembershipSource }]';
    expect(aiProviderDisclosureProblem(closed, 'names OpenAI')).toBeUndefined();
  });

  it('fails once a real membership source is bound and the policy in force does not name Vertex AI', () => {
    const open = 'providers: [{ provide: MEMBERSHIP_SOURCE, useClass: OfficeMembershipSource }]';
    expect(aiProviderDisclosureProblem(open, 'inteligência artificial (OpenAI)')).toContain(
      'SC-30',
    );
    expect(aiProviderDisclosureProblem(open, undefined)).toContain('SC-30');
  });

  it('is not satisfied by a comment that quotes the closed binding', () => {
    const commented =
      '// { provide: MEMBERSHIP_SOURCE, useClass: NoMembershipSource }\n' +
      '/* { provide: MEMBERSHIP_SOURCE, useClass: NoMembershipSource } */\n' +
      'providers: [{ provide: MEMBERSHIP_SOURCE, useClass: OfficeMembershipSource }]';
    expect(aiProviderDisclosureProblem(commented, 'names OpenAI')).toContain('SC-30');
  });

  it('passes once the policy in force names Vertex AI', () => {
    const open = 'providers: [{ provide: MEMBERSHIP_SOURCE, useClass: OfficeMembershipSource }]';
    expect(aiProviderDisclosureProblem(open, 'Google Cloud — Vertex AI')).toBeUndefined();
  });
});
