// My account (0.8.0): the action each row of "Your place in each app" offers, from that app's role key alone.
// Pure, so the rule is tested without a database (account.test.ts). The page draws what this returns.

export type PlaceAction = { kind: 'step_down' } | { kind: 'hand_over_first' } | { kind: 'none' };

// An Admin may step down to Member. An App owner must hand the app over first.
// Any other role, and the platform-owner row with no role, offers nothing.
export function placeAction(role: string | null | undefined): PlaceAction {
  if (role === 'admin') return { kind: 'step_down' };
  if (role === 'app_owner') return { kind: 'hand_over_first' };
  return { kind: 'none' };
}
