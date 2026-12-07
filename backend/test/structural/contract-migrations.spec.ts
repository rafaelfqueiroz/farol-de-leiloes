// AR-28, DV-33 (#280): a contract migration is flagged `contract: true`, so the deploy job never
// rolls back automatically past the release that applied it. A contract step left unflagged would
// let the job redeploy the previous backend on data it can no longer read, so the flags are checked
// against the runbook's list of contract releases (docs/runbooks/deploy-and-rollback.md), which
// tells the operator what each one changes for a deploy and a rollback: every migration listed
// there is flagged, and every flagged migration is listed.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { MIGRATIONS } from '../../src/migrations/registry.js';

const RUNBOOK = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'docs',
  'runbooks',
  'deploy-and-rollback.md',
);
const LIST_HEADING = '### The contract releases (AR-28)';

/** The migration ids the runbook's list of contract releases names, in order. */
export function listedContractMigrations(markdown: string): string[] {
  const start = markdown.indexOf(`\n${LIST_HEADING}\n`);
  if (start < 0) throw new Error(`the runbook has no "${LIST_HEADING}" section`);
  const body = markdown.slice(start + LIST_HEADING.length + 2);
  const next = body.search(/^#{1,3} /m);
  const section = next < 0 ? body : body.slice(0, next);
  return [...section.matchAll(/^- \*\*[^\n]*?\(migration `(\d{4}-[a-z0-9-]+)`\)/gm)].map(
    (match) => match[1] as string,
  );
}

const flagged = (): string[] =>
  MIGRATIONS.filter((migration) => migration.contract === true).map((migration) => migration.id);

describe('contract migrations are flagged (AR-28, DV-33)', () => {
  it('SPEC-007: 0019-spec-007-contract is a contract step', () => {
    const migration = MIGRATIONS.find((m) => m.id === '0019-spec-007-contract');
    expect(migration?.contract).toBe(true);
  });

  it('the flagged migrations are exactly the ones the runbook lists as contract releases', () => {
    const listed = listedContractMigrations(readFileSync(RUNBOOK, 'utf8'));
    expect(listed.length).toBeGreaterThan(0);
    expect(flagged()).toEqual(listed);
  });
});

describe('listedContractMigrations', () => {
  const doc = (list: string) =>
    `# Runbook\n\n### Contract releases (AR-28)\n\n- **Not this (migration \`0001-a\`).**\n\n${LIST_HEADING}\n\nIntro.\n\n${list}\n### Roll back (DV-33)\n\n- **Nor this (migration \`0003-c\`).**\n`;

  it('reads the ids of the list items, in order, and nothing outside the section', () => {
    const list =
      '- **One (migration `0019-spec-007-contract`).** Text.\n  - **Deploy only after** (migration `0020-not-an-item`).\n- **Two (migration `0024-other`).** Text.\n';
    expect(listedContractMigrations(doc(list))).toEqual(['0019-spec-007-contract', '0024-other']);
  });

  it('reads an empty list as none', () => {
    expect(listedContractMigrations(doc(''))).toEqual([]);
  });

  it('reads to the end of the file when the section is the last one', () => {
    const markdown = `${LIST_HEADING}\n\n- **Last (migration \`0030-last\`).**\n`;
    expect(listedContractMigrations(`intro\n${markdown}`)).toEqual(['0030-last']);
  });

  it('fails loudly when the section is missing', () => {
    expect(() => listedContractMigrations('# Runbook\n')).toThrow(/no "### The contract releases/);
  });
});
