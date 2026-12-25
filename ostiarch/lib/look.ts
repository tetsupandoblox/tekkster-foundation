// The look's one rule: what light a role gives. Pure, so it is tested without a browser (look.test.ts).
// Colour means role, never app: a member green ("go, you're in"), an admin gold, an App owner reddish ("the buck stops
// here"). Never medals (gold, silver, bronze): nobody should feel "less than" (the owner, 24 Dec 2026).
// A role an app made up itself takes the light of the built-in role it is nearest to: from Admin's rank (50) up, an
// admin's; below it, a member's. Where its rank isn't known, a neutral light: better no colour than a wrong one.
// Colour is never the only sign: the role's name always stands next to it.
import type { MyAccount } from './ostiarch-core';

export type Tone = 'none' | 'member' | 'admin' | 'owner';

export const ADMIN_RANK = 50;

export function toneFor(role: string | null | undefined, rank?: number): Tone {
  if (!role) return 'none';
  if (role === 'app_owner') return 'owner';
  if (role === 'admin') return 'admin';
  if (role === 'member') return 'member';
  if (rank === undefined) return 'none';
  return rank >= ADMIN_RANK ? 'admin' : 'member';
}

// A person's own place in one app, for their own pages: the light and the words.
// The platform owner may use every app, also one where nobody gave them a role (my_account() then says role null): they
// still answer for it, so an owner's light. Anyone else without a role is only ever shown Ostiarch itself, because they
// manage an app: a member's.
export function myPlace(me: Pick<MyAccount, 'apps' | 'is_platform_owner'>, appId: string): { tone: Tone; label: string } {
  const app = me.apps.find((a) => a.id === appId);
  if (app?.role) return { tone: toneFor(app.role), label: app.role_label ?? app.role };
  return me.is_platform_owner ? { tone: 'owner', label: 'Platform owner' } : { tone: 'member', label: 'Member' };
}
