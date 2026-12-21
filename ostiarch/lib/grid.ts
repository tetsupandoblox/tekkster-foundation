// The grid's pure logic: the database's flat rows become one row per person, then sort and filter.
// No React, no fetching. An email is carried only if the database sent one (null stays null).
import type { GridRow as RawGridRow } from './ostiarch-core';
import { PLATFORM_OWNER_ROW } from './account';

export type Square = { role: string; label: string; setAt: string; setByName: string | null };
export type GridRow = { memberId: string; name: string; email: string | null; whitelistedAt: string; squares: Record<string, Square> };

// One row per person. The database sends one line per square, plus one line with app = null for a person with none.
export function toGridRows(raw: RawGridRow[]): GridRow[] {
  const byPerson = new Map<string, GridRow>();
  for (const r of raw) {
    let row = byPerson.get(r.member_id);
    if (!row) {
      row = { memberId: r.member_id, name: r.name, email: r.email, whitelistedAt: r.whitelisted_at, squares: {} };
      byPerson.set(r.member_id, row);
    }
    if (r.app !== null && r.role !== null) {
      row.squares[r.app] = { role: r.role, label: r.role_label ?? r.role, setAt: r.set_at ?? '', setByName: r.set_by_name };
    }
  }
  return [...byPerson.values()];
}

// In a column filter, this stands for "no square in this app".
export const NO_ROLE = '__no_role__';

export type GridView = {
  sort: { column: 'name' | 'whitelisted' | string; dir: 'asc' | 'desc' };
  // whitelistedFrom: an ISO date (YYYY-MM-DD); keeps people whitelisted on or after it (UTC date, as shown).
  filters: { name?: string; noRoles?: boolean; hasRoleIn?: string; byColumn?: Record<string, string[]>; whitelistedFrom?: string };
};

// app id -> role id -> rank. Higher rank = more power. Sorting an app column uses it (ascending = most power first).
export type RoleRanks = Record<string, Record<string, number>>;

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });

// Sorts and filters a copy; the rows given are never changed. A person with no square in the sorted app goes last either way.
// An app column sorts by role rank (ties by name). A role missing from `ranks` counts as rank 0.
export function viewRows(rows: GridRow[], view: GridView, ranks: RoleRanks = {}): GridRow[] {
  const { name, noRoles, hasRoleIn, byColumn } = view.filters;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(view.filters.whitelistedFrom ?? '') ? view.filters.whitelistedFrom : undefined;
  const needle = name?.trim().toLowerCase();
  const kept = rows.filter((r) => {
    if (needle && !r.name.toLowerCase().includes(needle)) return false;
    if (noRoles && Object.keys(r.squares).length > 0) return false;
    if (hasRoleIn && !r.squares[hasRoleIn]) return false;
    for (const [app, roles] of Object.entries(byColumn ?? {})) {
      if (roles.length === 0) continue;
      const sq = r.squares[app];
      if (!(sq ? roles.includes(sq.role) : roles.includes(NO_ROLE))) return false;
    }
    if (from && r.whitelistedAt.slice(0, 10) < from) return false;
    return true;
  });
  const sign = view.sort.dir === 'asc' ? 1 : -1;
  const { column } = view.sort;
  return kept.sort((a, b) => {
    if (column === 'name') return sign * byText(a.name, b.name);
    if (column === 'whitelisted') return sign * (Date.parse(a.whitelistedAt) - Date.parse(b.whitelistedAt));
    const x = a.squares[column]; const y = b.squares[column];
    if (!x && !y) return byText(a.name, b.name);
    if (!x) return 1;
    if (!y) return -1;
    const rank = (sq: Square) => ranks[column]?.[sq.role] ?? 0;
    return sign * (rank(y) - rank(x)) || byText(a.name, b.name);
  });
}

// The hover text, also the accessible name: "<Label> since <date>, set by <name>" (the "set by" part only if known).
export function squareTitle(s: Square): string {
  const since = `${s.label} since ${s.setAt.slice(0, 10)}`;
  return s.setByName ? `${since}, set by ${s.setByName}` : since;
}

// Is this row the signed-in person? Their own row is the one carrying their own address (the grid shows a person their
// own email). Capitals and spaces don't matter; a missing address on either side is never a match.
export function isMe(rowEmail: string | null, myEmail: string | null): boolean {
  const norm = (e: string | null) => (e ?? '').trim().toLowerCase();
  return norm(rowEmail) !== '' && norm(rowEmail) === norm(myEmail);
}

// What a square's panel offers. A convenience only: the database checks every change and says why if it refuses.
// Anyone else's square: the roles the viewer may give (rolesToGive: every role but App owner; in Ostiarch itself, roles with
// powers only for the platform owner), the role they hold now (so the picker shows where they are), and Remove.
// Your own square (the owner's Ruling NN, 12 Dec): only roles ranked below the one you hold (plus that one, so the picker
// shows where you are), never Remove (leaving is on My account: "Leave this app" for one app, 0.8.1, or "Leave the guest list" for every app), and nothing at all for an App owner, who hands
// the app over instead (from App settings; in Ostiarch itself, by hand: appId says which). With no square of your own, nothing: nobody gives themselves a role.
// powers: the role holds some capability other than use (read from the app's capability table). Unknown counts as powers.
export type RoleChoice = { role: string; label: string; powers?: boolean };

// The one rule (0012 section 4): in the platform's own app (foundation, shown as Ostiarch), giving power is the platform
// owner's alone: a role with powers to someone else, or a capability ticked on. True when that limits this viewer here.
// Every screen that offers such a choice asks this (a convenience: the database stays the lock).
export function onlyOwnerGivesPower(appId: string, isPlatformOwner: boolean): boolean {
  return appId === 'foundation' && !isPlatformOwner;
}

// The roles the viewer may give someone else in an app. Never App owner: that is handed over, never set. Where only the
// platform owner gives power, only roles known to hold none are offered (powers unknown counts as powers).
// Used by a square's panel (squareChoices, below) and by the "+ Whitelist" form.
export function rolesToGive<R extends RoleChoice>(roles: R[], appId: string, isPlatformOwner: boolean): R[] {
  const limited = onlyOwnerGivesPower(appId, isPlatformOwner);
  return roles.filter((r) => r.role !== 'app_owner' && (!limited || r.powers === false));
}

// Whether the capability table offers ticking a box on. Unticking is never limited by this.
export function mayTickOn(appId: string, isPlatformOwner: boolean): boolean {
  return !onlyOwnerGivesPower(appId, isPlatformOwner);
}

// isPlatformOwner: the viewer is the platform owner (My account says so).
export function squareChoices(roles: RoleChoice[], current: Square | undefined, mine: boolean, appRanks: Record<string, number>, appId: string,
  isPlatformOwner: boolean): { offered: RoleChoice[]; canRemove: boolean; note: string | null } {
  if (!mine) {
    const given = new Set(rolesToGive(roles, appId, isPlatformOwner).map((r) => r.role));
    return { offered: roles.filter((r) => given.has(r.role) || r.role === current?.role), canRemove: !!current, note: null };
  }
  if (!current) return { offered: [], canRemove: false, note: "This is you. You have no role here, and you can't give yourself one: someone else who manages people here can." };
  const here = roles.filter((r) => r.role === current.role);
  if (current.role === 'app_owner') {
    // Ostiarch itself has no Hand over box (spec 5.4), so its App owner, the platform owner, gets that sentence (F12).
    if (appId === 'foundation') return { offered: here, canRemove: false, note: PLATFORM_OWNER_ROW };
    return { offered: here, canRemove: false, note: "You are the App owner here. To step down, hand the app over first (App settings); you then become its Admin." };
  }
  const mineRank = appRanks[current.role] ?? 0;
  const lower = (r: RoleChoice) => r.role !== current.role && r.role !== 'app_owner' && (appRanks[r.role] ?? 0) < mineRank;
  const leave = 'To leave just this app, use "Leave this app" on My account; to leave every app, "Leave the guest list".';
  return roles.some(lower)
    ? { offered: roles.filter((r) => r.role === current.role || lower(r)), canRemove: false, note: `This is your own role. You can only step yourself down, to a lower role. ${leave}` }
    : { offered: here, canRemove: false, note: `This is your own role, and there is no lower role to step down to here. ${leave}` };
}

// "via …" in the platform's own column (foundation 0.7.1; the owner, 13 Dec 2026: anyone who is an Admin of any app
// should show as a member of Ostiarch). SHOWN, never stored: no square is written. For a person with no square of their
// own in the platform's column (platformId, the hidden id "foundation", shown as Ostiarch) who holds Admin or App owner in
// any other app the caller can see: "Member · via Palimpath Admin", "Member · via VehicleComparo App owner", or, for
// several, each app with its own role: "Member · via Palimpath Admin, VehicleComparo App owner" (apps in the order given,
// by their shown names; the role as its label, review M7). Null otherwise: a real square there wins, and someone with only
// Member squares, or none (a former guest never has any), gets no label. Clicking still opens the normal panel.
export function viaAdminLabel(row: GridRow, apps: { id: string; name: string }[], platformId = 'foundation'): string | null {
  if (row.squares[platformId]) return null;
  const via = apps.filter((a) => a.id !== platformId && ['admin', 'app_owner'].includes(row.squares[a.id]?.role ?? ''))
    .map((a) => `${a.name} ${row.squares[a.id].label}`);
  return via.length ? `Member · via ${via.join(', ')}` : null;
}
