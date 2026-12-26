import { describe, expect, it } from 'vitest';
import messages from '@/messages/pt-BR.json';
import {
  NAV_GROUPS,
  currentItemId,
  formatCount,
  isOfficeMember,
  subscriptionHref,
  visibleGroups,
} from './app-shell-navigation';

const query = (search = '') => new URLSearchParams(search);
const as = (isAdmin = false, personas: string[] = ['searcher']) => ({ isAdmin, personas });
const itemIds = (isAdmin = false, personas?: string[]) =>
  visibleGroups(as(isAdmin, personas)).flatMap((g) => g.items.map((i) => i.id));

const ACCOUNT_ITEMS = [
  'search',
  'favorites',
  'savedFilters',
  'reminders',
  'profile',
  'subscription',
  'notifications',
  'privacy',
  'support',
];
const ADMIN_ITEMS = ['accounts', 'adminSupport', 'coupons', 'imports'];

describe('app-shell navigation config', () => {
  it('has unique item ids', () => {
    const all = NAV_GROUPS.flatMap((group) => group.items.map((item) => item.id));
    expect(new Set(all).size).toBe(all.length);
  });

  it('keeps the fixed group order (DESIGN.md §6)', () => {
    expect(NAV_GROUPS.map((group) => group.id)).toEqual([
      'search',
      'tracking',
      'office',
      'account',
      'admin',
    ]);
  });

  it('has a catalogue label for every group and item (DS-20)', () => {
    const catalogue = messages.patterns.appShell;
    for (const group of NAV_GROUPS) {
      expect(catalogue.groups[group.labelKey]).toBeTruthy();
      for (const item of group.items) expect(catalogue.items[item.labelKey]).toBeTruthy();
    }
  });

  it.each([
    ['a signed-in account', as(), ['search', 'tracking', 'account'], ACCOUNT_ITEMS],
    [
      'an office member',
      as(false, ['searcher', 'advisor']),
      ['search', 'tracking', 'office', 'account'],
      [...ACCOUNT_ITEMS.slice(0, 4), 'officePlan', ...ACCOUNT_ITEMS.slice(4)],
    ],
    // SPEC-002 BR-002-23: the capability adds Administração and nothing else
    [
      'an admin',
      as(true),
      ['search', 'tracking', 'account', 'admin'],
      [...ACCOUNT_ITEMS, ...ADMIN_ITEMS],
    ],
  ])(
    'shows %s only its groups and items, in the fixed order, without an empty group',
    (_, capabilities, groups, items) => {
      const visible = visibleGroups(capabilities);
      expect(visible.map((group) => group.id)).toEqual(groups);
      expect(visible.flatMap((group) => group.items.map((item) => item.id))).toEqual(items);
    },
  );

  it('SPEC-012: an office member (the advisor persona) gets the Escritório group with the office plan, and Assinatura opens it', () => {
    const member = as(false, ['searcher', 'advisor']);
    const groups = visibleGroups(member);

    expect(groups.map((group) => group.id)).toEqual(['search', 'tracking', 'office', 'account']);
    expect(groups.find((group) => group.id === 'office')?.items.map((item) => item.href)).toEqual([
      '/office/plan',
    ]);
    const subscription = groups
      .flatMap((group) => group.items)
      .find((i) => i.id === 'subscription');
    expect(subscription?.href).toBe('/office/plan');
    expect(subscriptionHref(member)).toBe('/office/plan');
    expect(isOfficeMember(member)).toBe(true);
  });

  it('SPEC-012: anyone else keeps Assinatura on the catalogue and never sees Escritório', () => {
    for (const other of [{ isAdmin: false }, as(true, ['searcher', 'investor'])]) {
      expect(visibleGroups(other).map((group) => group.id)).not.toContain('office');
      expect(subscriptionHref(other)).toBe('/plans');
      expect(
        visibleGroups(other)
          .flatMap((group) => group.items)
          .find((item) => item.id === 'subscription')?.href,
      ).toBe('/plans');
      expect(isOfficeMember(other)).toBe(false);
    }
  });

  it.each([
    ['/search', '', 'search'],
    ['/favorites', '', 'favorites'],
    ['/saved-filters', '', 'savedFilters'],
    // a retired address: /search?view=favorites is redirected, and the page is the search
    ['/search', 'view=favorites', 'search'],
    ['/search', 'view=other', 'search'],
    ['/auction/1444419920935', '', 'search'],
    ['/reminders', '', 'reminders'],
    ['/admin/coupons', '', 'coupons'],
    ['/admin/coupons/abc', '', 'coupons'],
    ['/admin/imports', '', 'imports'],
    // SPEC-009: the admin's queue is not the public support page
    ['/admin/accounts', '', 'accounts'],
    ['/admin/accounts/64b7f0000000000000000a01', '', 'accounts'],
    ['/admin/support', '', 'adminSupport'],
    ['/admin/support/64b7f0000000000000000a01', '', 'adminSupport'],
    ['/support', '', 'support'],
    ['/plans', '', 'subscription'],
    ['/office/plan', '', 'officePlan'],
    ['/searching', '', null],
    ['/', '', null],
  ])('matches %s?%s to %s', (pathname, search, expected) => {
    expect(currentItemId(visibleGroups(as(true, ['advisor'])), pathname, query(search))).toBe(
      expected,
    );
  });

  it('does not mark a destination the account cannot see', () => {
    // an account that is not an office member has no Plano do escritório to be current on
    expect(currentItemId(visibleGroups(as()), '/office/plan', query())).toBeNull();
  });

  it('SPEC-005: Favoritos is for any signed-in account, and points at /favorites', () => {
    const item = visibleGroups(as())
      .flatMap((group) => group.items)
      .find((i) => i.id === 'favorites');
    expect(item?.href).toBe('/favorites');
    expect(item?.count).toBe('favorites');
    expect(currentItemId(visibleGroups(as()), '/favorites', query())).toBe('favorites');
  });

  it('SPEC-008 BR-008-02: Notificações is for any signed-in account, just before Privacidade, and is current on its own page only', () => {
    const items = visibleGroups(as()).flatMap((group) => group.items);
    const item = items.find((i) => i.id === 'notifications');

    expect(item?.href).toBe('/profile/notifications');
    expect(item?.requires).toEqual({ account: true });
    expect(items.map((i) => i.id).indexOf('notifications')).toBe(
      items.map((i) => i.id).indexOf('privacy') - 1,
    );
    const groups = visibleGroups(as());
    expect(currentItemId(groups, '/profile/notifications', query())).toBe('notifications');
    expect(currentItemId(groups, '/profile', query())).toBe('profile');
    expect(currentItemId(groups, '/profile/privacidade', query())).toBe('privacy');
  });

  it('SPEC-007 #251: Lembretes is for any signed-in account, as Favoritos, with the upcoming count', () => {
    const item = NAV_GROUPS.flatMap((group) => group.items).find(
      (candidate) => candidate.id === 'reminders',
    );

    expect(item?.requires).toEqual({ account: true });
    expect(item?.count).toBe('upcomingReminders');
    expect(itemIds()).toContain('reminders');
  });

  it('SPEC-007: Filtros salvos is for any signed-in account, right after Favoritos, with no count', () => {
    const items = visibleGroups(as()).flatMap((group) => group.items);
    const item = items.find((i) => i.id === 'savedFilters');
    expect(item?.href).toBe('/saved-filters');
    expect(item?.count).toBeUndefined();
    expect(items.map((i) => i.id).indexOf('savedFilters')).toBe(
      items.map((i) => i.id).indexOf('favorites') + 1,
    );
    expect(currentItemId(visibleGroups(as()), '/saved-filters', query())).toBe('savedFilters');
  });

  it.each([
    [undefined, null],
    [0, null],
    [1, '1'],
    [99, '99'],
    [100, '99+'],
    [1250, '99+'],
  ])('formats the count %s as %s', (count, expected) => {
    expect(formatCount(count)).toBe(expected);
  });
});
