// The Apps tab's launch pad (0.8.0): one card per app the person is in, plus Ostiarch itself for anyone who manages one.
// Pure, so the rules are tested without a database (launchpad.test.ts). The page draws what this returns.
import type { MyAccount } from './ostiarch-core';
import { safeLink } from './links';

export type Shape = 'triangle' | 'circle' | 'square' | 'diamond';
export type Card = { id: string; name: string; shape: Shape; tagline: string | null; href: string | null };

// The platform's own row in my_account().apps. It never makes a card of its own: the Ostiarch card stands for it.
const PLATFORM_ID = 'foundation';

const SHAPES: Record<string, Shape> = { vehiclecomparo: 'triangle', palimpath: 'circle', [PLATFORM_ID]: 'square' };
const TAGLINES: Record<string, string> = {
  vehiclecomparo: 'Your perfect vehicle may not be what you think',
  palimpath: 'Human history in the fourth dimension',
  palingaea: 'The autobiography of Earth',
  [PLATFORM_ID]: 'Manage people and roles for every app',
};

export const shapeFor = (appId: string): Shape => (Object.hasOwn(SHAPES, appId) ? SHAPES[appId] : 'diamond');
export const taglineFor = (appId: string): string | null => (Object.hasOwn(TAGLINES, appId) ? TAGLINES[appId] : null);

// Ostiarch first, only for someone who manages an app; then each other app in the order given. An address that is not a
// safe link (lib/links.ts) gives href null: the card is drawn greyed, never as a link.
export function launchCards(me: Pick<MyAccount, 'apps'>, managesAnApp: boolean): Card[] {
  const ostiarch: Card[] = managesAnApp
    ? [{ id: PLATFORM_ID, name: 'Ostiarch', shape: shapeFor(PLATFORM_ID), tagline: taglineFor(PLATFORM_ID), href: '/people' }]
    : [];
  const others = me.apps
    .filter((a) => a.id !== PLATFORM_ID)
    .map((a): Card => ({ id: a.id, name: a.name, shape: shapeFor(a.id), tagline: taglineFor(a.id), href: safeLink(a.address) }));
  return [...ostiarch, ...others];
}
