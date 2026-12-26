// SPEC-008 part L (board E4, choice 15): the short name an e-mail gives a property, on one line:
// "Casa em Lagoa Nova, Natal/RN". The rule is the site's (`cardHeading` and `propertyTitle`,
// frontend/lib/auction-view.ts), with one table of cases read by both
// (test/fixtures/property-names.json). It never invents a type or a neighbourhood. For the reminder
// and the daily digest. Pure (AR-05 spirit): no framework, no I/O.
import { PROPERTY_NAME_TEXT as TEXT } from './email-text.js';
import { fill } from './fill-text.js';

/** What the name reads of a property; anything may be missing from what the Caixa publishes. */
export interface NamedProperty {
  readonly code: string;
  readonly title?: string | null;
  readonly propertyType?: string | null;
  readonly address?: {
    readonly neighborhood?: string | null;
    readonly city?: string | null;
    readonly state?: string | null;
  } | null;
}

export function propertyName({ code, title, propertyType, address }: NamedProperty): string {
  const place = [address?.city, address?.state].filter(Boolean).join('/');
  const withPlace = (name: string) => [name, place].filter(Boolean).join(', ');
  const neighbourhood = address?.neighborhood;
  if (propertyType && neighbourhood) {
    return withPlace(fill(TEXT.typeIn, { type: propertyType, place: neighbourhood }));
  }
  if (propertyType && place) return fill(TEXT.typeIn, { type: propertyType, place });
  if (title) return withPlace(title);
  return place ? fill(TEXT.propertyIn, { place }) : fill(TEXT.propertyCode, { code });
}
