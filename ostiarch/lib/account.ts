// My account: the actions each row of "Your place in each app" offers. Pure, so the rule is tested without a database
// (account.test.ts). The page draws what this returns, in order.
import { fail, isAppId, type ChangeState, type Send } from './change-state';
import type { MyAccount, MyRequest } from './ostiarch-core';

export type PlaceAction =
  | { kind: 'step_down' }
  | { kind: 'leave_app' }
  | { kind: 'hand_over_first'; href: string }
  | { kind: 'platform_owner_row'; text: string }
  | { kind: 'request_admin' }
  | { kind: 'request_status'; request: MyRequest };

// The platform's own app: its hidden id stays "foundation" (shown as Ostiarch).
const PLATFORM_ID = 'foundation';

// What an App owner reads (0.8.1): App settings is where the Hand over box lives, so the line points there (the page links
// "App settings" to the href placeActions gives).
export const HAND_OVER_FIRST = 'To step down, hand the app over first (App settings).';

// The platform owner's own Ostiarch row. There is no Hand over box for Ostiarch itself (spec 5.4), so no link.
// The grid's own-square note for the App owner of Ostiarch says the same (lib/grid.ts squareChoices, F12).
export const PLATFORM_OWNER_ROW = "You're the platform owner. Ostiarch itself is handed over by hand, with care, never from a screen.";

// The actions for one app row, in the order drawn.
// - App owner: hand the app over first (never leave: the database refuses it too). In Ostiarch itself, the one sentence.
// - Admin: step down to Member, or leave.
// - Any other role: leave.
// - No role (the platform owner sees every app): nothing.
// isPlatformOwner and now are here from 0.8.1 Task 5 so the signature stays put; Task 6's request parts use them (F7).
export function placeActions(app: MyAccount['apps'][number], isPlatformOwner: boolean, now: Date): PlaceAction[] {
  const role = app.role ?? null;
  if (role === null) return [];
  if (role === 'app_owner') {
    if (app.id === PLATFORM_ID) return [{ kind: 'platform_owner_row', text: PLATFORM_OWNER_ROW }];
    return [{ kind: 'hand_over_first', href: `/settings?app=${encodeURIComponent(app.id)}` }];
  }
  const out: PlaceAction[] = [];
  if (role === 'admin') out.push({ kind: 'step_down' });
  out.push({ kind: 'leave_app' });
  return out;
}

// Step down to Member: the change sent for the caller's own id. The role is always 'member'; nothing here comes from the browser.
export function stepDownDetail(ownId: string): { member: string; role: 'member' } {
  return { member: ownId, role: 'member' };
}

// The step-down itself, with the sender handed in so it is tested without a database.
// ownId is the caller's id from memberFor on the server: missing means signed out or not a guest, and nothing is sent.
// app is the one thing from the browser. It must be a plain non-empty string; request_change checks the rest.
// A refusal comes back in the database's own words (fail), never as success.
export async function stepDownFor(app: unknown, ownId: string | null | undefined, send: Send): Promise<ChangeState> {
  if (typeof ownId !== 'string' || ownId === '') return { error: "You're not signed in." };
  if (!isAppId(app)) return { error: 'Something went wrong. Nothing was changed.' };
  try { await send('set_role', app, stepDownDetail(ownId)); }
  catch (e) { return fail(e); }
  return { error: null, done: true };
}

// Leave this app (0.8.1): the caller's own role in one app goes; they stay on the guest list. kind "leave_app".
// app is the one thing from the browser; who is leaving is the database's caller (caller_member_id), never sent.
// A refusal (the App owner, or an app you are not in) comes back in the database's own words (fail).
export async function leaveAppFor(app: unknown, send: Send): Promise<ChangeState> {
  if (!isAppId(app)) return { error: 'Something went wrong. Nothing was changed.' };
  try { await send('leave_app', app, {}); }
  catch (e) { return fail(e); }
  return { error: null, done: true };
}
