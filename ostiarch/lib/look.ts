// The look's one rule: what light a role gives. Pure, so it is tested without a browser (look.test.ts).
// Colour means role, never app: a member green ("go, you're in"), an admin gold, an App owner reddish ("the buck stops
// here"). Never medals (gold, silver, bronze): nobody should feel "less than" (the owner, 24 Dec 2026).
// A role an app made up itself takes the light of the built-in role it is nearest to: from Admin's rank (50) up, an
// admin's; below it, a member's. The width of the light says the same thing, so colour is never the only sign.
export type Tone = 'none' | 'member' | 'admin' | 'owner';

export const ADMIN_RANK = 50;

export function toneFor(role: string | null | undefined, rank?: number): Tone {
  if (!role) return 'none';
  if (role === 'app_owner') return 'owner';
  if (role === 'admin') return 'admin';
  return role !== 'member' && rank !== undefined && rank >= ADMIN_RANK ? 'admin' : 'member';
}
