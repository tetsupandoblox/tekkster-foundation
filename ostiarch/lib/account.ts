// My account: the actions each row of "Your place in each app" offers. Pure, so the rule is tested without a database
// (account.test.ts). The page draws what this returns, in order.
import { fail, isAppId, isRequestId, type ChangeState, type Send } from './change-state';
import type { MyAccount, MyRequest } from './ostiarch-core';
import { noteProblem } from './requests';
import type { Words } from './when';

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
// - Then, for an Admin or any other role, the request parts (0.8.1): the "Request Admin rights" button when the database
//   says they may ask now (may_request), and the request's status line when there is one worth showing (requestStatus).
//   The database's may_request is the one rule for asking (request_problem, 0011); nothing here repeats it.
// isPlatformOwner is in the signature for the later tasks (F7); the request parts need only may_request and now.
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
  const request = app.request ?? null;
  if (request !== null && showsStatus(request, app.may_request === true, now)) out.push({ kind: 'request_status', request });
  if (app.may_request === true) out.push({ kind: 'request_admin' });
  return out;
}

// Whether a request's status line shows (0.8.1):
// - waiting: always (with Cancel);
// - approved: only while they can't ask again (F15). Once they could (say, after stepping down), the old "approved" goes
//   and the button shows instead;
// - declined: until ask_again_from, compared as instants with now (never rounded to days);
// - cancelled and no_longer_needed: never.
function showsStatus(r: MyRequest, mayRequest: boolean, now: Date): boolean {
  switch (r.status) {
    case 'waiting': return true;
    case 'approved': return !mayRequest;
    case 'declined': {
      const from = r.ask_again_from === null ? NaN : new Date(r.ask_again_from).getTime();
      return !Number.isNaN(from) && from > now.getTime();
    }
    default: return false;
  }
}

// The status line's words, verbatim (spec). Each time is a part the page draws with <When>, in the viewer's zone (F1):
// asked and decided as a day, "ask again from" with the time too. Never a finished date string here.
// A time the database left out drops its " on {date}" rather than inventing one. Cancelled or no longer needed: nothing.
export function requestStatusWords(r: MyRequest): Words {
  const on = (iso: string | null): Words => (iso ? [' on ', { iso, withTime: false }] : []);
  switch (r.status) {
    case 'waiting': return joined(['Admin requested', ...on(r.asked_at), ': waiting']);
    case 'approved': return joined(['Admin request approved', ...on(r.decided_at), '.']);
    case 'declined': {
      const again: Words = r.ask_again_from ? [' (you can ask again from ', { iso: r.ask_again_from, withTime: true }, ')'] : [];
      return joined(['Admin request declined', ...on(r.decided_at), ...again, '.']);
    }
    default: return [];
  }
}

// Neighbouring text pieces joined into one, so each line reads as plain text between its times.
function joined(words: Words): Words {
  const out: Words = [];
  for (const w of words) {
    const last = out[out.length - 1];
    if (typeof w === 'string' && typeof last === 'string') out[out.length - 1] = last + w;
    else out.push(w);
  }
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

// Request Admin rights (0.8.1): kind "request_role", for the role 'admin' only, with an optional short note.
// app and note are what the browser sends; who is asking is the database's caller (caller_member_id), never sent.
// The note is trimmed of plain spaces only (as noteProblem and the database's btrim(note, ' ') are); empty means null.
// noteProblem checks the length only: which characters a note may hold is the database's call alone (owner's option A),
// and when it refuses a note (22023), its own words come back here through fail, word for word.
export async function requestAdminFor(app: unknown, note: unknown, send: Send): Promise<ChangeState> {
  if (!isAppId(app) || typeof note !== 'string') return { error: 'Something went wrong. Nothing was changed.' };
  const problem = noteProblem(note);
  if (problem !== null) return { error: problem };
  const trimmed = note.replace(/^ +| +$/g, '');
  try { await send('request_role', app, { role: 'admin', note: trimmed === '' ? null : trimmed }); }
  catch (e) { return fail(e); }
  return { error: null, done: true };
}

// Cancel a waiting request (0.8.1): kind "cancel_request". The database finds the request by id, app and the caller
// (take_request), so a forged id can only ever name the caller's own request. One click: it can be asked again.
export async function cancelRequestFor(app: unknown, request: unknown, send: Send): Promise<ChangeState> {
  if (!isAppId(app) || !isRequestId(request)) return { error: 'Something went wrong. Nothing was changed.' };
  try { await send('cancel_request', app, { request }); }
  catch (e) { return fail(e); }
  return { error: null, done: true };
}
