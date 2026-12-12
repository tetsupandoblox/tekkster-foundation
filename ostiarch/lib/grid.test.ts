// Tests for the grid's pure functions. Made-up people only; no email is written literally (built at run time).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { squareTitle, toGridRows, viewRows, type GridView } from './grid.ts';
import type { GridRow as Raw } from './ostiarch-core.ts';

const mail = (who: string) => `${who}@example${'.'}invalid`;
const raw = (over: Partial<Raw> & { member_id: string; name: string }): Raw => ({
  email: mail(over.name.toLowerCase().replace(' ', '.')), whitelisted_at: '2026-01-01T00:00:00Z', app: null, role: null,
  role_label: null, set_at: null, set_by_name: null, via_group: null, ...over,
});
const sq = (member_id: string, name: string, app: string, role: string, label: string, whitelisted_at = '2026-01-01T00:00:00Z') =>
  raw({ member_id, name, app, role, role_label: label, set_at: '2026-03-05T10:00:00Z', set_by_name: 'Joan Anderson', whitelisted_at });

const rawRows: Raw[] = [
  sq('j', 'Jane Doe', 'vc', 'admin', 'Admin', '2026-02-01T00:00:00Z'),
  sq('j', 'Jane Doe', 'pp', 'member', 'Member', '2026-02-01T00:00:00Z'),
  sq('s', 'John Smith', 'vc', 'member', 'Member', '2026-01-15T00:00:00Z'),
  raw({ member_id: 'a', name: 'joan anderson', whitelisted_at: '2026-03-01T00:00:00Z' }), // no squares
];
const rows = toGridRows(rawRows);
const names = (r: { name: string }[]) => r.map((x) => x.name);
const view = (over: Partial<GridView['filters']> = {}, sort: GridView['sort'] = { column: 'name', dir: 'asc' }): GridView => ({ sort, filters: over });

test('toGridRows: one row per person, squares merged, no-squares person kept', () => {
  assert.equal(rows.length, 3);
  const jane = rows.find((r) => r.memberId === 'j')!;
  assert.deepEqual(Object.keys(jane.squares).sort(), ['pp', 'vc']);
  assert.deepEqual(jane.squares.vc, { role: 'admin', label: 'Admin', setAt: '2026-03-05T10:00:00Z', setByName: 'Joan Anderson' });
  assert.deepEqual(rows.find((r) => r.memberId === 'a')!.squares, {});
});

test('toGridRows: a hidden email stays null, never a placeholder', () => {
  const [r] = toGridRows([raw({ member_id: 'x', name: 'John Smith', email: null })]);
  assert.equal(r.email, null);
});

test('toGridRows: an empty answer gives no rows', () => assert.deepEqual(toGridRows([]), []));

test('sort by name, both directions, ignoring case', () => {
  assert.deepEqual(names(viewRows(rows, view())), ['Jane Doe', 'joan anderson', 'John Smith'].sort((a, b) => a.localeCompare(b)));
  assert.deepEqual(names(viewRows(rows, view({}, { column: 'name', dir: 'desc' }))), ['John Smith', 'joan anderson', 'Jane Doe']);
});

test('sort by Whitelisted, both directions', () => {
  assert.deepEqual(names(viewRows(rows, view({}, { column: 'whitelisted', dir: 'asc' }))), ['John Smith', 'Jane Doe', 'joan anderson']);
  assert.deepEqual(names(viewRows(rows, view({}, { column: 'whitelisted', dir: 'desc' }))), ['joan anderson', 'Jane Doe', 'John Smith']);
});

test('sort by an app column: by role label, people without a square last in both directions', () => {
  assert.deepEqual(names(viewRows(rows, view({}, { column: 'vc', dir: 'asc' }))), ['Jane Doe', 'John Smith', 'joan anderson']);
  assert.deepEqual(names(viewRows(rows, view({}, { column: 'vc', dir: 'desc' }))), ['John Smith', 'Jane Doe', 'joan anderson']);
});

test('viewRows does not change the rows it is given', () => {
  const before = names(rows);
  viewRows(rows, view({}, { column: 'name', dir: 'desc' }));
  assert.deepEqual(names(rows), before);
});

test('noRoles keeps only people with no squares', () => assert.deepEqual(names(viewRows(rows, view({ noRoles: true }))), ['joan anderson']));

test('hasRoleIn keeps people with a square in that app', () => {
  assert.deepEqual(names(viewRows(rows, view({ hasRoleIn: 'pp' }))), ['Jane Doe']);
  assert.deepEqual(names(viewRows(rows, view({ hasRoleIn: 'vc' }))), ['Jane Doe', 'John Smith']);
});

test('name contains, ignoring case; blank means no filter', () => {
  assert.deepEqual(names(viewRows(rows, view({ name: 'JO' }))), ['joan anderson', 'John Smith']);
  assert.equal(viewRows(rows, view({ name: '  ' })).length, 3);
});

test('a column filter picks rows whose square is in the chosen roles', () => {
  assert.deepEqual(names(viewRows(rows, view({ byColumn: { vc: ['member'] } }))), ['John Smith']);
  assert.deepEqual(names(viewRows(rows, view({ byColumn: { vc: ['member', 'admin'] } }))), ['Jane Doe', 'John Smith']);
  assert.equal(viewRows(rows, view({ byColumn: { vc: [] } })).length, 3);
});

test('filters combine (all must hold)', () => {
  assert.deepEqual(names(viewRows(rows, view({ name: 'j', byColumn: { vc: ['admin'] } }))), ['Jane Doe']);
});

test('squareTitle: label, date, and who set it', () => {
  assert.equal(squareTitle({ role: 'admin', label: 'Admin', setAt: '2026-03-05T10:00:00Z', setByName: 'Joan Anderson' }), 'Admin since 2026-03-05, set by Joan Anderson');
  assert.equal(squareTitle({ role: 'admin', label: 'Admin', setAt: '2026-03-05T10:00:00Z', setByName: null }), 'Admin since 2026-03-05');
});
