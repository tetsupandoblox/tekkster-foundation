// The grid's pure logic: the database's flat rows become one row per person, then sort and filter.
// No React, no fetching. An email is carried only if the database sent one (null stays null).
import type { GridRow as RawGridRow } from './ostiarch-core';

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
