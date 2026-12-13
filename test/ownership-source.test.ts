// The app list as data (Ostiarch phase 1, Task 4): foundation.apps read into the ownership map, the standard bridges every
// app gets, and the seed rows held to the code map. The database half (the table read for real, handoverSql from it
// byte-identical to the code's) is the scratch block ownershipFromTable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OWNERSHIP } from '../db/roles/ownership.ts';
import { appOwners, APP_OWNERS, BRIDGES, standardBridges, type Bridge } from '../src/db/bridges.ts';
import { appsTableState, loadOwnership, ownershipFromRows, seedDrift, type AppRow } from '../src/db/ownership-source.ts';
import { suitesProblem } from '../src/db/verified-handover.ts';
import { DOORWAYS_0007, DOORWAYS_0008, DOORWAYS_0009, DOORWAYS_0011 } from '../src/db/fence.ts';
import { fingerprintFolderProblem, handoverSql, ownersOf, parseRolesArgs, setupSql, STANDARD_FUNCTIONS, undoSql } from '../src/db/roles.ts';

const seedRows = (): AppRow[] => Object.keys(OWNERSHIP.ledgers).map((id) =>
  ({ id, schemas: [...OWNERSHIP.schemas[id]], public_objects: [...OWNERSHIP.publicObjects[id]], ledger: OWNERSHIP.ledgers[id] }));
const fourth: AppRow = { id: 'filemakerclone', schemas: ['filemakerclone'], public_objects: [], ledger: 'filemakerclone.applied_migrations' };
const key = (b: Bridge) => `${b.grantee} ${b.kind} ${b.object} ${b.privilege}`;

test('ownershipFromRows: the three seed rows give exactly the code map, foundation first whatever the row order', () => {
  assert.deepEqual(ownershipFromRows(seedRows()), OWNERSHIP);
  const shuffled = ownershipFromRows([...seedRows()].reverse());
  assert.deepEqual(shuffled, OWNERSHIP, 'same map');
  assert.deepEqual(ownersOf(shuffled), ['foundation', 'vehiclecomparo', 'palimpath'], 'foundation first, the others as given');
  assert.deepEqual(ownersOf(ownershipFromRows([fourth, ...seedRows()])), ['foundation', 'filemakerclone', 'palimpath', 'vehiclecomparo']);
});

test('ownershipFromRows: an app with no ledger and nothing here (its database is elsewhere) is left out; one that names objects here but no ledger is refused', () => {
  const elsewhere: AppRow = { id: 'elsewhere', schemas: [], public_objects: [], ledger: null };
  assert.deepEqual(ownershipFromRows([...seedRows(), elsewhere]), OWNERSHIP);
  assert.throws(() => ownershipFromRows([...seedRows(), { ...fourth, ledger: null }]), /"filemakerclone" names schemas or objects here but has no ledger/);
});

test('a fourth app: the handover, the undo and setup cover filemakerclone_owner, and APP_OWNERS-style lists include it', () => {
  const map = ownershipFromRows([...seedRows(), fourth]);
  const hand = handoverSql(map).join('\n'), undo = undoSql(map).join('\n'), setup = setupSql(map).join('\n');
  assert.match(hand, /target constant text := 'filemakerclone_owner'/);
  assert.match(hand, /entry constant text := 'filemakerclone'/);
  assert.match(undo, /grant filemakerclone_owner to postgres with inherit true/);
  assert.match(undo, /grant select, insert on filemakerclone\.applied_migrations to filemakerclone_owner/);
  assert.match(setup, /create role filemakerclone_owner nologin/);
  assert.match(setup, /create role filemakerclone_deploy login/);
  assert.match(setup, /create schema if not exists filemakerclone/);
  assert.deepEqual(appOwners(map), ['palimpath_owner', 'vehiclecomparo_owner', 'filemakerclone_owner']);
  assert.deepEqual(APP_OWNERS, ['palimpath_owner', 'vehiclecomparo_owner'], 'the code seed has the two');
});

test('setup grants the standard bridges to every non-foundation app, only when asked (the apps table is there)', () => {
  const map = ownershipFromRows([...seedRows(), fourth]);
  assert.deepEqual(setupSql(OWNERSHIP), setupSql(), 'the default is the code map, as before');
  assert.ok(!setupSql(map).some((s) => /\$std\$/.test(s)), 'no standard bridges unless asked: a 0006 database has no can() to grant');
  const grants = setupSql(map, { standardBridges: true }).filter((s) => /\$std\$/.test(s));
  assert.equal(grants.length, 3, 'one per non-foundation app');
  for (const app of ['filemakerclone', 'palimpath', 'vehiclecomparo']) {
    const g = grants.find((s) => s.includes(`'${app}_owner'`));
    assert.ok(g, app);
    assert.match(g!, /grant usage on schema foundation to \w+_owner/);
    for (const f of STANDARD_FUNCTIONS) assert.ok(g!.includes(`'${f.plain}'`), `${app}: ${f.plain}`);
    assert.match(g!, /to_regprocedure\(f\)[\s\S]*not has_function_privilege/, 'each only where it exists and is not held yet');
  }
});

test('standardBridges: usage on foundation and execute on the seven listed (eight bridges), all to <app>_owner', () => {
  const b = standardBridges('filemakerclone');
  assert.deepEqual(b.map(key).sort(), [
    'filemakerclone_owner schema foundation USAGE',
    ...['foundation.is_member()', 'foundation.my_member()', 'foundation.current_email()', 'foundation.directory()', 'foundation.can(app text, capability text)',
      'foundation.can_use(app text)', 'foundation.declare(app text, declaration jsonb)'].map((f) => `filemakerclone_owner function ${f} EXECUTE`),
  ].sort());
  assert.equal(b.length, 8);
});

// What BRIDGES was before it was derived from the standard list and the seed extras (read off the code at commit
// e58e8f9, sorted): for the two seed apps the new result must equal it exactly.
const BRIDGES_BEFORE = [
  "foundation_owner schema foundation USAGE",
  "foundation_owner schema public CREATE",
  "foundation_owner table foundation.applied_migrations INSERT",
  "foundation_owner table foundation.applied_migrations SELECT",
  "palimpath_owner function foundation.can(app text, capability text) EXECUTE",
  "palimpath_owner function foundation.can_use(app text) EXECUTE",
  "palimpath_owner function foundation.current_email() EXECUTE",
  "palimpath_owner function foundation.declare(app text, declaration jsonb) EXECUTE",
  "palimpath_owner function foundation.directory() EXECUTE",
  "palimpath_owner function foundation.is_member() EXECUTE",
  "palimpath_owner function foundation.my_member() EXECUTE",
  "palimpath_owner function public.can(app text, capability text) EXECUTE",
  "palimpath_owner function public.can_administer() EXECUTE",
  "palimpath_owner function public.can_use(app text) EXECUTE",
  "palimpath_owner function public.is_member() EXECUTE",
  "palimpath_owner schema foundation USAGE",
  "palimpath_owner schema palimpath_ops USAGE",
  "palimpath_owner table palimpath_ops.applied_migrations INSERT",
  "palimpath_owner table palimpath_ops.applied_migrations SELECT",
  "postgres schema foundation USAGE",
  "postgres table foundation.members SELECT",
  "vehiclecomparo_owner function foundation.can(app text, capability text) EXECUTE",
  "vehiclecomparo_owner function foundation.can_use(app text) EXECUTE",
  "vehiclecomparo_owner function foundation.current_email() EXECUTE",
  "vehiclecomparo_owner function foundation.declare(app text, declaration jsonb) EXECUTE",
  "vehiclecomparo_owner function foundation.directory() EXECUTE",
  "vehiclecomparo_owner function foundation.is_member() EXECUTE",
  "vehiclecomparo_owner function foundation.my_member() EXECUTE",
  "vehiclecomparo_owner function public.can(app text, capability text) EXECUTE",
  "vehiclecomparo_owner function public.can_administer() EXECUTE",
  "vehiclecomparo_owner function public.can_use(app text) EXECUTE",
  "vehiclecomparo_owner function public.current_email() EXECUTE",
  "vehiclecomparo_owner function public.is_member() EXECUTE",
  "vehiclecomparo_owner function public.my_member() EXECUTE",
  "vehiclecomparo_owner schema foundation USAGE",
  "vehiclecomparo_owner schema ops USAGE",
  "vehiclecomparo_owner schema public CREATE",
  "vehiclecomparo_owner table foundation.members REFERENCES",
  "vehiclecomparo_owner table ops.applied_migrations INSERT",
  "vehiclecomparo_owner table ops.applied_migrations SELECT"
];
test('for the two seed apps, standard bridges plus the named extras equal today\'s BRIDGES, 0007\'s and 0008\'s included, exactly', () => {
  assert.equal(BRIDGES_BEFORE.length, 40);
  assert.deepEqual(BRIDGES.map(key).sort(), BRIDGES_BEFORE);
  const standard = ['palimpath', 'vehiclecomparo'].flatMap(standardBridges).map(key);
  const all = new Set(BRIDGES.map(key));
  for (const k of standard) assert.ok(all.has(k), `${k} is in BRIDGES`);
  // What is in BRIDGES beyond the standard ones is the seed apps' history: ledgers, create on public, adopted functions,
  // the guest-list references, the chokepoint's read, and the public doorways.
  const extra = BRIDGES.map(key).filter((k) => !standard.includes(k));
  assert.equal(extra.length, 40 - standard.length);
  assert.ok(extra.every((k) => !/foundation\.(can|can_use|declare|is_member|my_member|current_email|directory)\(/.test(k)), 'no standard function is counted twice');
});

test('seedDrift: [] when the three seed apps match, and each kind of drift is named', () => {
  assert.deepEqual(seedDrift(ownershipFromRows(seedRows()), OWNERSHIP), []);
  const withFourth = ownershipFromRows([...seedRows(), fourth]);
  assert.deepEqual(seedDrift(withFourth, OWNERSHIP), [], 'an app the code does not know is the table\'s own business');
  const changed = ownershipFromRows(seedRows().map((r) => (r.id === 'palimpath' ? { ...r, schemas: ['palimpath', 'palimpath_other'] } : r)));
  assert.match(seedDrift(changed, OWNERSHIP).join(), /palimpath: schemas are \[palimpath, palimpath_other\] in the table, \[palimpath, palimpath_ops\] in the code/);
  const lost = ownershipFromRows(seedRows().map((r) => (r.id === 'vehiclecomparo' ? { ...r, public_objects: r.public_objects.filter((n) => n !== 'keepalive') } : r)));
  assert.match(seedDrift(lost, OWNERSHIP).join(), /vehiclecomparo: public objects differ \(only in the table: none; only in the code: keepalive\)/);
  const moved = ownershipFromRows(seedRows().map((r) => (r.id === 'foundation' ? { ...r, ledger: 'foundation.other' } : r)));
  assert.match(seedDrift(moved, OWNERSHIP).join(), /foundation: ledger is foundation\.other in the table, foundation\.applied_migrations in the code/);
  const gone = ownershipFromRows(seedRows().filter((r) => r.id !== 'palimpath'));
  assert.match(seedDrift(gone, OWNERSHIP).join(), /palimpath: no such app in foundation\.apps/);
  // the order inside a list has no meaning (0008 and 0009 append their doorways after the seed)
  const reordered = ownershipFromRows(seedRows().map((r) => (r.id === 'foundation' ? { ...r, public_objects: [...r.public_objects].reverse() } : r)));
  assert.deepEqual(seedDrift(reordered, OWNERSHIP), []);
});

// A catalog that answers the two reads loadOwnership makes.
function fakeDb(state: { there: number; readable: boolean }, rows: AppRow[]) {
  const asked: string[] = [];
  return { asked, db: { query: async (sql: string) => {
    asked.push(sql);
    if (/from pg_proc/.test(sql)) return { rows: [] };
    if (/from pg_class c join pg_namespace n/.test(sql)) return { rows: [{ there: state.there, readable: state.readable }] };
    if (/from foundation\.apps/.test(sql)) return { rows };
    return { rows: [] };
  } } as never };
}

test('loadOwnership: the table when it is there and readable; the code map when it is absent; a plain error when it is there but unreadable', async () => {
  const t = fakeDb({ there: 1, readable: true }, [...seedRows(), fourth]);
  const got = await loadOwnership(t.db);
  assert.equal(got.source, 'table');
  assert.deepEqual(ownersOf(got.map), ['foundation', 'palimpath', 'vehiclecomparo', 'filemakerclone']);
  assert.match(t.asked.at(-1)!, /where status = 'active'/, 'only active apps');
  // A database before 0007 has none of the later doorways: the code map stands in for the table, minus what isn't there.
  const none = await loadOwnership(fakeDb({ there: 0, readable: false }, []).db);
  const later = [...DOORWAYS_0007, ...DOORWAYS_0008, ...DOORWAYS_0009, ...DOORWAYS_0011];
  assert.equal(none.source, 'code');
  assert.deepEqual(none.map.publicObjects.foundation, OWNERSHIP.publicObjects.foundation.filter((n) => !later.includes(n)), 'the doorways nothing backs are left out');
  assert.deepEqual({ ...none.map, publicObjects: { ...none.map.publicObjects, foundation: [] } }, { ...OWNERSHIP, publicObjects: { ...OWNERSHIP.publicObjects, foundation: [] } }, 'and nothing else changes');
  // One that has them all (queried back) gets the code map itself.
  const all = { query: async (sql: string) => (/pg_proc/.test(sql) ? { rows: later.map((proname) => ({ proname })) } : { rows: [{ there: 0, readable: false }] }) } as never;
  assert.deepEqual(await loadOwnership(all), { map: OWNERSHIP, source: 'code' });
  assert.equal(await appsTableState(fakeDb({ there: 1, readable: false }, []).db), 'unreadable');
  await assert.rejects(loadOwnership(fakeDb({ there: 1, readable: false }, []).db), /exists but this login can't read it/);
  await assert.rejects(loadOwnership(fakeDb({ there: 1, readable: true }, seedRows().filter((r) => r.id !== 'foundation')).db), /no active foundation row/);
});

// ---- the handover check on a database at 0007 or later ----
test('verifyHandover: from 0007 on, another App owner steps down by losing their foundation square (members.role is a read-only copy), not by a role write', async () => {
  const { verifyHandover } = await import('../src/db/verified-handover.ts');
  const run = async (squares: boolean) => {
    const calls: string[] = [];
    const db = { query: async (sql: string) => { calls.push(sql); return { rows: /to_regclass\('foundation\.role_assignments'\)/.test(sql) ? [{ t: squares }] : [] }; } } as never;
    const at = (local: string) => [local, 'example.invalid'].join('@'); // built at run time: no address in this file
    const people = { owner: at('jane.doe'), admin: at('joan.anderson'), member: at('john.smith'), stranger: at('not.invited') };
    const suite = (owner: string) => ({ owner, people, world: async () => {}, probes: [{ name: `${owner} p`, visitor: 'server' as const, sql: 'select 1' }] });
    await verifyHandover(db, { map: OWNERSHIP, suites: [suite('foundation'), suite('palimpath'), suite('vehiclecomparo')], showValues: false, snapshotFn: async () => ({ p: [{ r: true }] }) });
    return calls;
  };
  const after0007 = await run(true), before0007 = await run(false);
  assert.ok(after0007.some((c) => /^delete from foundation\.role_assignments where app = 'foundation' and role = 'app_owner'/.test(c)));
  assert.ok(!after0007.some((c) => /^update foundation\.members set role = 'admin'/.test(c)), 'no direct write to members.role');
  assert.ok(before0007.some((c) => /^update foundation\.members set role = 'admin' where role = 'owner'/.test(c)), 'before 0007 it is as it was');
  assert.ok(!before0007.some((c) => /^delete from foundation\.role_assignments/.test(c)));
});

test("a fourth app's refusals name the app, not a seed app's folder (wording only: they refuse as before)", () => {
  const map = ownershipFromRows([...seedRows(), fourth]);
  const suite = (owner: string) => ({ owner, people: {} as never, world: async () => {}, probes: [{ name: 'p', sql: 'select 1', as: 'server' }] as never, anchors: () => [] });
  const missing = suitesProblem(map, [suite('foundation'), suite('palimpath'), suite('vehiclecomparo')])!;
  assert.match(missing, /probes of filemakerclone were not given/);
  assert.doesNotMatch(missing, /VehicleComparo|MapsInteractiveFun/);
  const folder = fingerprintFolderProblem('filemakerclone', 'something-else')!;
  assert.match(folder, /"filemakerclone"/);
  assert.doesNotMatch(folder, /~\/tetsuapps/);
  const parsed = parseRolesArgs(['fingerprint', 'nonsense name'], { anyApp: true });
  assert.ok('problem' in parsed && !/palimpath|vehiclecomparo/.test(parsed.problem));
  const pw = parseRolesArgs(['new-password', 'x'], { anyApp: true });
  assert.ok('problem' in pw && !/palimpath|vehiclecomparo/.test(pw.problem));
});
