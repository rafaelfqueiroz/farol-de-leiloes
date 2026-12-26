// @vitest-environment node
// SPEC-008 part L (board E4, choice 15): the reminder e-mail names a property as the site does.
// The server's rule (backend/src/email/property-name.ts) and `cardHeading` read one table of cases,
// so a change to either fails until both say the same. `siteHeading` marks a case where the e-mail
// does not repeat a place the site's heading repeats.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { cardHeading } from '@/lib/auction-view';

interface Case {
  case: string;
  property: Parameters<typeof cardHeading>[0];
  title: string;
  place: string | null;
  siteHeading?: string;
  name: string;
}

const CASES = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../backend/test/fixtures/property-names.json', import.meta.url)),
    'utf8',
  ),
) as Case[];

describe('the property names the e-mails share with the site', () => {
  it.each(CASES)('$case', ({ property, title, place, siteHeading, name }) => {
    expect(cardHeading(property)).toEqual({ title, place });
    // The property page's heading (AuctionDetailHeader).
    expect(place ? `${title}, ${place}` : title).toBe(siteHeading ?? name);
  });
});
