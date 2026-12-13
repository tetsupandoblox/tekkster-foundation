// Hand over an app (0.8.1): the App settings box's pure logic. No React, no fetching.
// The database rule is 0008's transfer_app_owner {member}: by the app's App owner, or the platform owner, and never
// from a screen for foundation (Ostiarch itself). The old App owner (not the caller) becomes the app's Admin.
import { fail, isAppId, type ChangeState, type Send } from './change-state';
import type { GridRow } from './grid';

// Ostiarch itself. Never handed over from a screen: the page hides the box, and handOverFor refuses it before sending.
// The database is not the backstop here: 0008 admits foundation's own App owner (the platform owner, on a normal install).
const FOUNDATION = 'foundation';
export const FOUNDATION_NOT_HERE = "Ostiarch itself isn't handed over here. That's done by hand, with the platform owner.";

// Who sees the Hand over box. Never for foundation, on any install, whoever asks (the owner's decision).
// Otherwise the platform owner, or the app's App owner. The database checks again regardless.
export function mayHandOver(isPlatformOwner: boolean, appId: string, myRoleThere: string | null | undefined): boolean {
  if (appId === FOUNDATION) return false;
  return isPlatformOwner || myRoleThere === 'app_owner';
}

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });

// Whom the box offers: the people with a square in that app, except its App owner. One entry each, sorted by name.
// Only people already in the app (the owner's decision), so nobody is handed an app they can't yet see.
export function handOverCandidates(rows: GridRow[], appId: string): { id: string; name: string }[] {
  const byId = new Map<string, { id: string; name: string }>();
  for (const r of rows) {
    const s = r.squares[appId];
    if (!s || s.role === 'app_owner' || byId.has(r.memberId)) continue;
    byId.set(r.memberId, { id: r.memberId, name: r.name });
  }
  return [...byId.values()].sort((a, b) => byText(a.name, b.name));
}

// The hand-over itself, with the sender handed in so it is tested without a database.
// app and member come from the browser: each must be a plain non-empty string; the database checks the rest
// (the app exists, the member is a current guest the caller may see, and is not already its App owner).
// foundation is refused here, before anything is sent, whoever asks (a direct post to the action included).
export async function handOverFor(app: unknown, member: unknown, send: Send): Promise<ChangeState> {
  if (app === FOUNDATION) return { error: FOUNDATION_NOT_HERE };
  if (!isAppId(app) || !isAppId(member)) return { error: 'Something went wrong. Nothing was changed.' };
  try { await send('transfer_app_owner', app, { member }); }
  catch (e) { return fail(e); }
  return { error: null, done: true };
}

// The confirm's words (F14). 0008 makes the old App owner Admin, not the caller, so:
// the App owner hears "You'll become its Admin."; the platform owner, handing over someone else's app, hears
// "{current owner} will become its Admin."; an app with no App owner leaves that sentence out.
// currentOwnerName comes from the grid row holding app_owner in that app.
export function handOverConfirm(p: { appName: string; targetName: string; currentOwnerName: string | null; callerIsOwner: boolean }): string {
  const middle = p.currentOwnerName === null ? ''
    : p.callerIsOwner ? " You'll become its Admin." : ` ${p.currentOwnerName} will become its Admin.`;
  return `Hand ${p.appName} over to ${p.targetName}?${middle} Only they, or the platform owner, can hand it back.`;
}
