// Tests for the grid's pure functions. Made-up people only; no email is written literally (built at run time).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isMe, mayTickOn, NO_ROLE, onlyOwnerGivesPower, rolesToGive, squareChoices, squareTitle, toGridRows, viaAdminLabel, viewRows, type GridRow, type GridView } from './grid.ts';
import { PLATFORM_OWNER_ROW } from './account.ts';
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


// Ranks as the page builds them from each app's role list: higher rank = more power (owner 100, admin 50, member 10, as 0007 seeds them).
const ranks = { vc: { app_owner: 100, admin: 50, member: 10 }, pp: { admin: 50, member: 10 } };
const sqr = (id: string, name: string, app: string, role: string, label: string) => sq(id, name, app, role, label);
const ranked = toGridRows([
  sqr('o', 'Owen Owner', 'vc', 'app_owner', 'App owner'), sqr('z', 'Zed Admin', 'vc', 'admin', 'Admin'),
  sqr('a', 'Abe Admin', 'vc', 'admin', 'Admin'), sqr('m', 'Mia Member', 'vc', 'member', 'Member'),
  raw({ member_id: 'n', name: 'Nobody' }),
]);

test('sort by an app column is by role rank (owner first when ascending), ties by name, no square last both ways', () => {
  assert.deepEqual(names(viewRows(ranked, view({}, { column: 'vc', dir: 'asc' }), ranks)), ['Owen Owner', 'Abe Admin', 'Zed Admin', 'Mia Member', 'Nobody']);
  assert.deepEqual(names(viewRows(ranked, view({}, { column: 'vc', dir: 'desc' }), ranks)), ['Mia Member', 'Abe Admin', 'Zed Admin', 'Owen Owner', 'Nobody']);
});

test('sort by an app column: people without a square last in both directions', () => {
  assert.deepEqual(names(viewRows(rows, view({}, { column: 'vc', dir: 'asc' }), ranks)), ['Jane Doe', 'John Smith', 'joan anderson']);
  assert.deepEqual(names(viewRows(rows, view({}, { column: 'vc', dir: 'desc' }), ranks)), ['John Smith', 'Jane Doe', 'joan anderson']);
});

test('a column filter can pick "No role" (alone or with roles)', () => {
  assert.deepEqual(names(viewRows(rows, view({ byColumn: { pp: [NO_ROLE] } }))), ['joan anderson', 'John Smith']);
  assert.deepEqual(names(viewRows(rows, view({ byColumn: { pp: [NO_ROLE, 'member'] } }))), ['Jane Doe', 'joan anderson', 'John Smith']);
});

test('whitelistedFrom keeps people whitelisted on or after that date; blank or invalid means no filter', () => {
  assert.deepEqual(names(viewRows(rows, view({ whitelistedFrom: '2026-02-01' }))), ['Jane Doe', 'joan anderson']);
  assert.deepEqual(names(viewRows(rows, view({ whitelistedFrom: '2026-02-02' }))), ['joan anderson']);
  assert.equal(viewRows(rows, view({ whitelistedFrom: '' })).length, 3);
  assert.equal(viewRows(rows, view({ whitelistedFrom: 'soon' })).length, 3);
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

// Your own square (Task 11b, Ruling NN): only down, never removed here, nothing for an App owner. Anyone else's: every role but App owner.
const ROLES = [{ role: 'app_owner', label: 'App owner' }, { role: 'admin', label: 'Admin' }, { role: 'steward', label: 'Steward' }, { role: 'member', label: 'Member' }];
const RANKS = { app_owner: 100, steward: 70, admin: 50, member: 10 };
const square = (role: string, label: string) => ({ role, label, setAt: '', setByName: null });

test("someone else's square offers every role but App owner, and Remove", () => {
  const c = squareChoices(ROLES, square('member', 'Member'), false, RANKS, 'palimpath', false);
  assert.deepEqual(c.offered.map((r) => r.role), ['admin', 'steward', 'member']);
  assert.equal(c.canRemove, true);
  assert.equal(c.note, null);
});

test('your own square offers only lower roles (and the one you hold), never Remove, and says why', () => {
  const c = squareChoices(ROLES, square('steward', 'Steward'), true, RANKS, 'palimpath', false);
  assert.deepEqual(c.offered.map((r) => r.role), ['admin', 'steward', 'member']);
  const a = squareChoices(ROLES, square('admin', 'Admin'), true, RANKS, 'palimpath', false);
  assert.deepEqual(a.offered.map((r) => r.role), ['admin', 'member']);
  assert.equal(a.canRemove, false);
  assert.match(a.note ?? '', /step yourself down/);
  assert.match(a.note ?? '', /"Leave this app" on My account/);
  assert.match(a.note ?? '', /Leave the guest list/);
});

test('your own lowest role offers nothing lower, and says so', () => {
  const c = squareChoices(ROLES, square('member', 'Member'), true, RANKS, 'palimpath', false);
  assert.deepEqual(c.offered.map((r) => r.role), ['member']);
  assert.equal(c.canRemove, false);
  assert.match(c.note ?? '', /no lower role/);
});

test("an App owner's own square offers nothing: they hand the app over, from App settings", () => {
  const c = squareChoices(ROLES, square('app_owner', 'App owner'), true, RANKS, 'palimpath', false);
  assert.deepEqual(c.offered.map((r) => r.role), ['app_owner']);
  assert.equal(c.canRemove, false);
  assert.match(c.note ?? '', /hand the app over first \(App settings\)/); // 0.8.1: App settings has the Hand over box
  assert.doesNotMatch(c.note ?? '', /no button for that yet/);
});

test("the App owner's own square in Ostiarch itself gets the platform owner's sentence, never App settings (F12)", () => {
  const c = squareChoices(ROLES, square('app_owner', 'App owner'), true, RANKS, 'foundation', true);
  assert.deepEqual(c.offered.map((r) => r.role), ['app_owner']);
  assert.equal(c.canRemove, false);
  assert.equal(c.note, PLATFORM_OWNER_ROW);
  assert.doesNotMatch(c.note ?? '', /App settings|\/settings/);
});

test('no square of your own: you cannot give yourself one', () => {
  const c = squareChoices(ROLES, undefined, true, RANKS, 'palimpath', false);
  assert.deepEqual(c.offered, []);
  assert.equal(c.canRemove, false);
  assert.match(c.note ?? '', /can't give yourself/);
});

// Who may give power in Ostiarch (0.8.2, D4): in the platform's own app (foundation), a role with powers (any capability
// other than use) is the platform owner's alone to give. The screen offers only what the database would accept.
const OSTIARCH_ROLES = [{ role: 'app_owner', label: 'App owner', powers: true }, { role: 'admin', label: 'Admin', powers: true },
  { role: 'helper', label: 'Helper', powers: true }, { role: 'reader', label: 'Reader', powers: false }, { role: 'member', label: 'Member', powers: false }];
const OSTIARCH_RANKS = { app_owner: 100, admin: 50, helper: 20, reader: 15, member: 10 };
const roleNames = (rs: { role: string }[]) => rs.map((r) => r.role);

test('rolesToGive: in Ostiarch an Admin is offered only roles without powers; the platform owner every role but App owner', () => {
  assert.deepEqual(roleNames(rolesToGive(OSTIARCH_ROLES, 'foundation', false)), ['reader', 'member']);
  assert.deepEqual(roleNames(rolesToGive(OSTIARCH_ROLES, 'foundation', true)), ['admin', 'helper', 'reader', 'member']);
});

test('rolesToGive: in an ordinary app powers change nothing; App owner is never offered', () => {
  assert.deepEqual(roleNames(rolesToGive(OSTIARCH_ROLES, 'palimpath', false)), ['admin', 'helper', 'reader', 'member']);
  assert.deepEqual(roleNames(rolesToGive(OSTIARCH_ROLES, 'palimpath', true)), ['admin', 'helper', 'reader', 'member']);
});

test("someone else's square in Ostiarch: an Admin is offered Reader and Member, and Remove", () => {
  const c = squareChoices(OSTIARCH_ROLES, square('member', 'Member'), false, OSTIARCH_RANKS, 'foundation', false);
  assert.deepEqual(roleNames(c.offered), ['reader', 'member']);
  assert.equal(c.canRemove, true);
  assert.equal(c.note, null);
});

test("someone else's square in Ostiarch: the platform owner is offered every role but App owner", () => {
  const c = squareChoices(OSTIARCH_ROLES, square('member', 'Member'), false, OSTIARCH_RANKS, 'foundation', true);
  assert.deepEqual(roleNames(c.offered), ['admin', 'helper', 'reader', 'member']);
  assert.equal(c.canRemove, true);
});

test("a peer Admin's square in Ostiarch: an Admin sees Admin (where they are) and may set them to Reader or Member", () => {
  const c = squareChoices(OSTIARCH_ROLES, square('admin', 'Admin'), false, OSTIARCH_RANKS, 'foundation', false);
  assert.deepEqual(roleNames(c.offered), ['admin', 'reader', 'member']);
  assert.equal(c.canRemove, true);
});

test("someone else's square in an ordinary app: an Admin is still offered Admin", () => {
  const c = squareChoices(OSTIARCH_ROLES, square('member', 'Member'), false, OSTIARCH_RANKS, 'palimpath', false);
  assert.deepEqual(roleNames(c.offered), ['admin', 'helper', 'reader', 'member']);
});

test('your own square in Ostiarch: an Admin still steps down, to Reader or Member', () => {
  const c = squareChoices(OSTIARCH_ROLES, square('admin', 'Admin'), true, OSTIARCH_RANKS, 'foundation', false);
  assert.deepEqual(roleNames(c.offered), ['admin', 'helper', 'reader', 'member']);
  assert.match(c.note ?? '', /step yourself down/);
});

test('rolesToGive fails closed: in Ostiarch a role whose powers are unknown is offered only to the platform owner', () => {
  const unknown = [{ role: 'helper', label: 'Helper' }, { role: 'member', label: 'Member', powers: false }];
  assert.deepEqual(roleNames(rolesToGive(unknown, 'foundation', false)), ['member']);
  assert.deepEqual(roleNames(rolesToGive(unknown, 'foundation', true)), ['helper', 'member']);
  assert.deepEqual(roleNames(rolesToGive(unknown, 'palimpath', false)), ['helper', 'member']);
});

test('mayTickOn: in Ostiarch only the platform owner ticks a capability on; elsewhere anyone who may edit', () => {
  assert.equal(mayTickOn('foundation', false), false);
  assert.equal(mayTickOn('foundation', true), true);
  assert.equal(mayTickOn('palimpath', false), true);
  assert.equal(mayTickOn('palimpath', true), true);
  // One rule behind both: the roles offered and the ticks offered.
  for (const [app, owner] of [['foundation', false], ['foundation', true], ['palimpath', false]] as const) assert.equal(mayTickOn(app, owner), !onlyOwnerGivesPower(app, owner));
});

const screen = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
test('"+ Whitelist" offers the same roles as a square (rolesToGive), told whether the viewer is the platform owner', () => {
  const form = screen('../components/WhitelistForm.tsx');
  assert.match(form, /rolesToGive\(rolesByApp\[app\] \?\? \[\], app, isPlatformOwner\)/);
  assert.doesNotMatch(form, /filter\(\(r\) => r\.role !== "app_owner"\)/);
  const grid = screen('../components/PeopleGrid.tsx');
  assert.match(grid, /<WhitelistForm apps=\{apps\} rolesByApp=\{rolesByApp\} isPlatformOwner=\{isPlatformOwner\} \/>/);
  assert.match(grid, /isPlatformOwner=\{isPlatformOwner\} onClose=\{closePanel\}/);
  // Choosing another person closes the role panel, so it is never about somebody other than the person shown.
  assert.match(grid, /const choose = [^\n]*setPicked\(null\)[^\n]*setChosen\(memberId\)/);
  assert.match(grid, /onChoose=\{choose\}/);
  assert.match(screen('../components/SquarePanel.tsx'), /squareChoices\(roles, current, mine, ranks, appId, isPlatformOwner\)/);
});

test('App settings: the capability table asks mayTickOn, offers a box for an unticked capability only when it says yes, and is told whether the viewer is the platform owner', () => {
  const table = screen('../components/CapabilityTable.tsx');
  assert.match(table, /const tickOn = mayTickOn\(appId, isPlatformOwner\)/);
  assert.match(table, /canEdit && !fixed && \(on \|\| tickOn\)/);
  assert.match(screen('../app/settings/page.tsx'), /<CapabilityTable [^>]*isPlatformOwner=\{owner\} \/>/);
});

test('People & Roles reads powers from the capability table (any ticked capability but use) and the viewer from My account', () => {
  const page = screen('../app/people/page.tsx');
  assert.match(page, /r\.granted && r\.capability !== "use"/);
  assert.match(page, /powers: powers\.has\(r\.role\)/);
  assert.match(page, /isPlatformOwner=\{me\?\.is_platform_owner === true\}/);
});

test('isMe compares addresses ignoring capitals and spaces, and never matches a missing one', () => {
  assert.equal(isMe(mail('jane.doe'), ` ${mail('Jane.Doe')} `), true);
  assert.equal(isMe(null, mail('jane.doe')), false);
  assert.equal(isMe(mail('jane.doe'), null), false);
  assert.equal(isMe(mail('jane.doe'), mail('john.smith')), false);
});

// "via …" in the Ostiarch column (0.7.1): shown, not stored; each app named with its real role (review M7).
const person = (squares: Record<string, string>): GridRow => ({
  memberId: 'x', name: 'Jane Doe', email: null, whitelistedAt: '2026-01-01T00:00:00Z',
  squares: Object.fromEntries(Object.entries(squares).map(([app, role]) => [app, { role, label: LABELS[role] ?? role, setAt: '2026-01-01T00:00:00Z', setByName: null }])),
});
const LABELS: Record<string, string> = { app_owner: 'App owner', admin: 'Admin', member: 'Member' };
const cols = [{ id: 'foundation', name: 'Ostiarch' }, { id: 'pp', name: 'Palimpath' }, { id: 'vc', name: 'VehicleComparo' }];

test('viaAdminLabel: no squares, or only Member squares: no label', () => {
  assert.equal(viaAdminLabel(person({}), cols), null);
  assert.equal(viaAdminLabel(person({ pp: 'member', vc: 'member' }), cols), null);
});
test('viaAdminLabel: Admin of one app', () => {
  assert.equal(viaAdminLabel(person({ pp: 'admin', vc: 'member' }), cols), 'Member · via Palimpath Admin');
});
test('viaAdminLabel: Admin of two apps, in column order, each with its role', () => {
  assert.equal(viaAdminLabel(person({ vc: 'admin', pp: 'admin' }), cols), 'Member · via Palimpath Admin, VehicleComparo Admin');
});
test('viaAdminLabel: App owner counts, and is named as App owner (review M7)', () => {
  assert.equal(viaAdminLabel(person({ vc: 'app_owner' }), cols), 'Member · via VehicleComparo App owner');
  assert.equal(viaAdminLabel(person({ pp: 'admin', vc: 'app_owner' }), cols), 'Member · via Palimpath Admin, VehicleComparo App owner');
});
test('viaAdminLabel: a real square in the platform column wins: no label', () => {
  assert.equal(viaAdminLabel(person({ foundation: 'member', pp: 'admin' }), cols), null);
  assert.equal(viaAdminLabel(person({ foundation: 'admin', vc: 'app_owner' }), cols), null);
});
test('viaAdminLabel: a former guest (no squares, the name kept) gets none', () => {
  assert.equal(viaAdminLabel({ ...person({}), name: 'Jane Doe (left)' }, cols), null);
});
test('viaAdminLabel: an app the caller cannot see is not named', () => {
  assert.equal(viaAdminLabel(person({ hidden: 'admin' }), cols), null);
});
