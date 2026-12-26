// SPEC-008 part L, BR-008-27: how large a digest gets. Gmail shows only the start of a message over
// about 102 KB, and what is cut is the end: the footer, with the preferences and unsubscribe links.
// Every digest below is one the job can compose with the limits as they are today (the section limit
// and the saved filters per account are read from the configuration's defaults, so raising either
// moves these numbers). Fictitious data only (TS-27).
import { describe, expect, it } from 'vitest';
import { testEnv } from '../../../../test/support/test-env.js';
import { MAX_LIST_VALUES, MAX_TEXT_LENGTH } from '../../../auctions/domain/search.js';
import { businessConfigFrom } from '../../../config/business.config.js';
import { MAX_SAVED_FILTER_NAME_LENGTH } from '../../../saved-filters/domain/saved-filter-name.js';
import { composeDigest, type DigestInput } from '../../domain/digest.js';
import type { DigestChangeEntry } from '../../domain/net-changes.js';
import { renderDigest } from './digest.template.js';

/** Where Gmail cuts, taken a little low: "about 102 KB". */
const GMAIL_CUT = 102_000;
const SITE = 'https://farol.example.test';
const TOKEN = 't'.repeat(120);

const { digest: DIGEST, savedFilters: SAVED_FILTERS } = businessConfigFrom(testEnv());
const LIMIT = DIGEST.sectionLimit;
const FILTERS = Array.from({ length: SAVED_FILTERS.maxPerUser }, (_, i) => `f${i}`);

/** A text of exactly `length` characters; `n` keeps two apart. */
const text = (seed: string, length: number, n = 0) =>
  seed.repeat(length).slice(0, length - 2) + String(n).padStart(2, '0');

interface Values {
  filterName: (index: number) => string;
  /** The type, neighbourhood and city of every property. */
  propertyType: string;
  neighborhood: string;
  city: string;
  /** The criteria of every filter, which its "Ver todos" writes into an address. */
  criteria: Record<string, string | string[]>;
  /** Every change a followed property can tell, or one price drop. */
  everyChange: boolean;
}

const EVERYDAY: Values = {
  filterName: (index) => `Casas em Natal ${index}`,
  propertyType: 'Casa',
  neighborhood: 'Lagoa Nova',
  city: 'Natal',
  criteria: { state: 'RN', city: ['Natal'], propertyType: ['Casa'] },
  everyChange: false,
};

/** One more property than a section shows, so every section ends with "Mostrando". */
const codes = (group: number) =>
  Array.from(
    { length: LIMIT + 1 },
    (_, i) => `${String(group).padStart(2, '0')}${String(i).padStart(11, '0')}`,
  );

const AT = new Date('2027-01-15T09:00:00.000Z');
const entry = (
  propertyCode: string,
  type: DigestChangeEntry['type'],
  field: string,
  oldValue: string | boolean,
  newValue: string | boolean,
): DigestChangeEntry => ({
  propertyCode,
  type,
  field,
  oldValue,
  newValue,
  relevant: true,
  createdAt: AT,
});
const changesOf = (code: string, every: boolean): DigestChangeEntry[] => [
  entry(code, 'PRICE_DROPPED', 'currentMinimumPrice', '999999999.99', '888888888.88'),
  ...(every
    ? [
        entry(code, 'RETURNED', 'available', false, true),
        entry(code, 'STARTED_FINANCING', 'paymentMethods', false, true),
        entry(code, 'STARTED_FGTS', 'paymentMethods', false, true),
        entry(code, 'MODALITY_OR_ROUND_CHANGED', 'modality', 'OPEN_BIDDING', 'DIRECT_ONLINE_SALES'),
        entry(
          code,
          'NEW_DATE',
          'rounds',
          'open',
          '2027-02-10T13:00:00.000Z|2027-02-24T13:00:00.000Z',
        ),
      ]
    : []),
];

const WINDOW = {
  properties: new Map(),
  previousDigestAt: new Date('2027-01-14T09:00:00.000Z'),
  upTo: new Date('2027-01-15T10:00:00.000Z'),
  sectionLimit: LIMIT,
};
const enabledAt = new Date('2027-01-01T00:00:00.000Z');

/** Every filter full of new properties, and the followed changes full, each followed every way. */
function everySection(values: Values): DigestInput {
  const followed = codes(99);
  return {
    ...WINDOW,
    favorites: followed.map((code) => ({ code, addedAt: enabledAt })),
    filters: FILTERS.map((filterId, index) => ({
      filterId,
      known: followed,
      following: followed,
      matching: [...codes(index), ...followed],
      enabledAt,
    })),
    changes: followed.flatMap((code) => changesOf(code, values.everyChange)),
    enabled: { savedFilterNewProperties: true, followedPropertyChanges: true },
  };
}

/**
 * Followed changes turned off (BR-008-06): a property several filters first match goes to the first
 * one's section naming them all, so a section's items carry up to as many reasons as there are
 * filters.
 */
function manyReasons(values: Values): DigestInput {
  // The properties of section `index` are matched by that filter and every one after it.
  const matching = FILTERS.map((_, index) =>
    FILTERS.slice(0, index + 1).flatMap((__, i) => codes(i)),
  );
  return {
    ...WINDOW,
    favorites: [],
    filters: FILTERS.map((filterId, index) => ({
      filterId,
      known: [],
      following: [],
      matching: matching[index] ?? [],
      enabledAt,
    })),
    changes: FILTERS.flatMap((_, i) => codes(i)).flatMap((code) =>
      changesOf(code, values.everyChange),
    ),
    enabled: { savedFilterNewProperties: true, followedPropertyChanges: false },
  };
}

function measure(input: DigestInput, values: Values) {
  const { sections } = composeDigest(input);
  const items = sections.flatMap((section) => section.items);
  const message = renderDigest({
    dataDate: '2027-01-15',
    sections,
    filters: new Map(
      FILTERS.map((id, index) => [
        id,
        { name: values.filterName(index), criteria: values.criteria },
      ]),
    ),
    properties: new Map(
      items.map(({ code }) => [
        code,
        {
          title: null,
          propertyType: values.propertyType,
          neighborhood: values.neighborhood,
          city: values.city,
          state: 'RN',
        },
      ]),
    ),
    siteUrl: SITE,
    unsubscribe: {
      headerUrl: `${SITE}/api/unsubscribe/${TOKEN}`,
      pageUrl: `${SITE}/avisos/cancelar#${TOKEN}`,
    },
  });
  return {
    sections: sections.length,
    items: items.length,
    htmlBytes: Buffer.byteLength(message.html),
  };
}

const list = (seed: string) =>
  Array.from({ length: MAX_LIST_VALUES }, (_, i) => text(seed, MAX_TEXT_LENGTH, i));

describe('the size of the html part', () => {
  it('a full digest of everyday values is under Gmail’s cut', () => {
    const full = measure(everySection(EVERYDAY), EVERYDAY);

    // Every saved filter's section and the followed changes, each at the section limit.
    expect(full).toMatchObject({
      sections: FILTERS.length + 1,
      items: (FILTERS.length + 1) * LIMIT,
    });
    expect(full.htmlBytes).toBeLessThan(GMAIL_CUT);
    // Little is left: the number is kept here so a change of the markup is seen.
    expect(full.htmlBytes).toBeGreaterThan(85_000);
  });

  // A KNOWN GAP, open for the owner (docs/runbooks/daily-digest.md): the limits are not changed
  // here. Neither case can be brought under the cut by shorter markup alone.
  it('the longest values do NOT fit: full sections of 100-character names are over the cut', () => {
    const values: Values = {
      ...EVERYDAY,
      filterName: (index) => text('Casas em Natal ', MAX_SAVED_FILTER_NAME_LENGTH, index),
      propertyType: text('Apartamento ', MAX_TEXT_LENGTH),
      neighborhood: text('Lagoa Nova ', MAX_TEXT_LENGTH),
      city: text('Natal ', MAX_TEXT_LENGTH),
      everyChange: true,
    };

    const longest = measure(everySection(values), values);

    expect(longest.htmlBytes).toBeGreaterThan(GMAIL_CUT);
    expect(longest.htmlBytes).toBeLessThan(160_000);
  });

  it('the largest there can be does NOT fit: the costliest characters and the most reasons', () => {
    // A quote is the character that grows most in html; a character outside Latin, in an address.
    const values: Values = {
      filterName: (index) => text('"', MAX_SAVED_FILTER_NAME_LENGTH, index),
      propertyType: text('"', MAX_TEXT_LENGTH),
      neighborhood: text('"', MAX_TEXT_LENGTH),
      city: text('"', MAX_TEXT_LENGTH),
      criteria: {
        state: 'RN',
        city: list('漢'),
        neighborhood: list('漢'),
        propertyType: list('漢'),
      },
      everyChange: true,
    };

    const bytes = Math.max(
      measure(everySection(values), values).htmlBytes,
      measure(manyReasons(values), values).htmlBytes,
    );

    expect(bytes).toBeGreaterThan(GMAIL_CUT);
    expect(bytes).toBeLessThan(1_300_000);
  });
});
