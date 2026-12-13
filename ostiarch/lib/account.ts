// My account (0.8.0): the action each row of "Your place in each app" offers, from that app's role key alone.
// Pure, so the rule is tested without a database (account.test.ts). The page draws what this returns.
import { fail, type ChangeState } from './change-state';

export type PlaceAction = { kind: 'step_down' } | { kind: 'hand_over_first'; text: string } | { kind: 'none' };

// What an App owner reads (final review I1). No link: App settings has no hand-over control, and today only the
// platform owner can hand an app over (the same thing the grid tells them, lib/grid.ts squareChoices).
export const HAND_OVER_FIRST = 'To step down, the app has to be handed over to someone else first. For now, the platform owner does that for you.';

// An Admin may step down to Member. An App owner must hand the app over first, which the platform owner does today.
// Any other role, and the platform-owner row with no role, offers nothing.
export function placeAction(role: string | null | undefined): PlaceAction {
  if (role === 'admin') return { kind: 'step_down' };
  if (role === 'app_owner') return { kind: 'hand_over_first', text: HAND_OVER_FIRST };
  return { kind: 'none' };
}

// Step down to Member: the change sent for the caller's own id. The role is always 'member'; nothing here comes from the browser.
export function stepDownDetail(ownId: string): { member: string; role: 'member' } {
  return { member: ownId, role: 'member' };
}

type Send = (kind: string, app: string | null, detail: Record<string, unknown>) => Promise<unknown>;

// The step-down itself, with the sender handed in so it is tested without a database.
// ownId is the caller's id from memberFor on the server: missing means signed out or not a guest, and nothing is sent.
// app is the one thing from the browser. It must be a plain non-empty string; request_change checks the rest.
// A refusal comes back in the database's own words (fail), never as success.
export async function stepDownFor(app: unknown, ownId: string | null | undefined, send: Send): Promise<ChangeState> {
  if (typeof ownId !== 'string' || ownId === '') return { error: "You're not signed in." };
  if (typeof app !== 'string' || app === '') return { error: 'Something went wrong. Nothing was changed.' };
  try { await send('set_role', app, stepDownDetail(ownId)); }
  catch (e) { return fail(e); }
  return { error: null, done: true };
}
