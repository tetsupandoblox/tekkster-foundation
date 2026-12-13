// The final review's fix wave (10 Dec 2026): the handover's precondition (I1), its self-check (I2), fingerprint's
// folder and git guards (I5, M6), the live lock timeout (M1). Pure: no database. The database half (each refusal
// really leaving nothing written) is in scripts/test-scratch.ts, run on scratch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appOwnerOfPackage, fingerprintFolderProblem, gitDriftProblem, HANDOVER_PRECONDITION, handoverSql, LIVE_LOCK_TIMEOUT, runAsOneTransaction, undoSql, type OwnershipMap,
} from '../src/db/roles.ts';
import { FOUNDATION_SUITE, requiredSuiteOwners, suitesProblem, verifyHandover, type HandoverSuite } from '../src/db/verified-handover.ts';
import { loadSuites, runRolesCommand } from '../src/db/roles-cli.ts';
import { OWNERSHIP } from '../db/roles/ownership.ts';
import { substanceFailures } from '../src/checks/snapshot.ts';

// ---- I1: the handover refuses before 0006 ----

test('I1: the handover starts with its precondition, and undo does not (undo must always be able to run)', () => {
  assert.equal(handoverSql(OWNERSHIP)[0], HANDOVER_PRECONDITION);
  assert.ok(!undoSql(OWNERSHIP).includes(HANDOVER_PRECONDITION));
});

test("I1: the precondition checks what 0006 makes that the sign-in functions need, by their bodies, not a ledger row", () => {
  const p = HANDOVER_PRECONDITION;
  // both chokepoints exist, and foundation_owner may run them
  assert.match(p, /to_regprocedure\('foundation_signin\.my_verified_email\(\)'\) is null/);
  assert.match(p, /to_regprocedure\('foundation_signin\.forget_sign_in_records\(uuid, text\)'\) is null/);
  assert.match(p, /has_function_privilege\('foundation_owner', 'foundation_signin\.my_verified_email\(\)', 'execute'\)/);
  assert.match(p, /has_function_privilege\('foundation_owner', 'foundation_signin\.forget_sign_in_records\(uuid, text\)', 'execute'\)/);
  // current_email() and forget_sign_in() call them (their bodies, read from pg_proc)
  assert.match(p, /prosrc[\s\S]*to_regprocedure\('foundation\.current_email\(\)'\)/);
  assert.match(p, /position\('foundation_signin\.my_verified_email' in who\) = 0/);
  assert.match(p, /position\('foundation_signin\.forget_sign_in_records' in leaving\) = 0/);
  assert.doesNotMatch(p, /applied_migrations/, 'a ledger row is not the thing itself');
  // each refusal says nothing was written and names the step to run
  const raises = [...p.matchAll(/raise exception '([^']*)'/g)].map((m) => m[1]);
  assert.equal(raises.length, 3);
  for (const r of raises) assert.match(r, /^db:roles handover refused, nothing written: .*Run L[12]/);
  assert.match(raises[2], /Run L2 first \(npm run db:foundation\)/);
});

test("I1: the real 0006 bodies satisfy the precondition's text test (so it is not refused after L2)", async () => {
  const { readFileSync } = await import('node:fs');
  const sql = readFileSync(new URL('../db/migrations/0006_signin_chokepoints_and_bridges.sql', import.meta.url), 'utf8');
  const body = (fn: string) => sql.slice(sql.indexOf(`create or replace function ${fn}`)).split(/\$\$/)[1];
  assert.ok(body('foundation.current_email()').includes('foundation_signin.my_verified_email'));
  assert.ok(body('foundation.forget_sign_in()').includes('foundation_signin.forget_sign_in_records'));
  // ...and 0001's (what L3-before-L2 would meet) does not.
  const old = readFileSync(new URL('../db/migrations/0001_identity.sql', import.meta.url), 'utf8');
  const oldBody = old.slice(old.indexOf('function foundation.current_email()')).split(/\$\$/)[1];
  assert.ok(!oldBody.includes('foundation_signin'), "0001's current_email reads the sign-in records itself");
});

// ---- M1: a live lock wait gives up, and the command rolls back ----

function recorder() {
  const calls: string[] = [];
  return { calls, db: { query: async (sql: string) => { calls.push(sql); return { rows: [] }; } } as never };
}
const OPTS = { rollbackAtEnd: false, describe: (i: number) => `statement ${i + 1}`, failed: (w: string, e: unknown) => new Error(`${w} failed: ${(e as Error).message}`) };

test('M1: a lock timeout is set right after begin and the search path, before any statement', async () => {
  const r = recorder();
  await runAsOneTransaction(r.db, async () => ({ sql: ['select 1'] }), { ...OPTS, lockTimeout: LIVE_LOCK_TIMEOUT });
  assert.deepEqual(r.calls, ['begin', "set local search_path = ''", "set local lock_timeout = '5s'", 'select 1', 'commit']);
  assert.equal(LIVE_LOCK_TIMEOUT, '5s');
  await assert.rejects(runAsOneTransaction(recorder().db, async () => ({ sql: [] }), { ...OPTS, lockTimeout: "5s'; drop table x; --" }), /must look like/);
});

test('M1: every db:roles command sets it (through the real dispatch)', async () => {
  const r = recorder();
  await runRolesCommand({ command: 'setup', scratch: false }, r.db);
  assert.equal(r.calls[2], "set local lock_timeout = '5s'");
});

// ---- I2: the handover checks itself ----

const PEOPLE = { owner: 'o@t.example.com', admin: 'a@t.example.com', member: 'm@t.example.com', stranger: 's@t.example.com' };
const suite = (owner: HandoverSuite['owner'], extra: Partial<HandoverSuite> = {}): HandoverSuite =>
  ({ owner, people: PEOPLE, world: async (db) => { await db.query(`-- world ${owner}`); }, probes: [{ name: `${owner} p`, visitor: 'server', sql: 'select 1' }], ...extra });
const ALL3 = [suite('foundation'), suite('palimpath'), suite('vehiclecomparo')];
// A snapshot stand-in: answers from a counter, so a test can make "after" differ.
const same = async () => ({ 'a probe': [{ r: true }], 'another': [{ r: 'x' }] });

test("I2: the trial handover first runs the checks the world left waiting (live's one-owner trigger is deferred), then puts them back to deferred for the after snapshot", async () => {
  const calls: string[] = [];
  const db = { query: async (sql: string) => {
    calls.push(sql);
    return { rows: /condeferred/.test(sql) ? [{ name: '"foundation"."members_exactly_one_owner"' }] : [] };
  } } as never;
  await verifyHandover(db, { map: OWNERSHIP, suites: ALL3, showValues: false, snapshotFn: same });
  const trial = handoverSql(OWNERSHIP);
  for (const owner of ['foundation', 'palimpath', 'vehiclecomparo']) {
    const w = calls.indexOf(`-- world ${owner}`);
    const end = calls.indexOf('rollback to savepoint handover_check', w);
    const inside = calls.slice(w, end);
    const now = inside.indexOf('set constraints all immediate');
    const first = inside.indexOf(trial[0]);
    const back = inside.indexOf('set constraints "foundation"."members_exactly_one_owner" deferred');
    assert.ok(now > 0 && now < first, `${owner}: the waiting checks run before the trial handover (Postgres refuses to re-own a table with trigger events pending)`);
    assert.ok(back > first + trial.length - 1, `${owner}: and go back to deferred after it`);
    assert.ok(back < inside.indexOf('set local search_path to default', first), `${owner}: before the after snapshot`);
  }
  // No deferred constraint on the database: nothing to put back.
  const r = recorder();
  await verifyHandover(r.db, { map: OWNERSHIP, suites: ALL3, showValues: false, snapshotFn: same });
  assert.ok(r.calls.includes('set constraints all immediate'));
  assert.ok(!r.calls.some((c) => /^set constraints .* deferred$/.test(c)));
});

test('I2: the suites needed: the foundation always; each app with entries in the map (a partial map needs fewer)', () => {
  assert.deepEqual(requiredSuiteOwners(OWNERSHIP), ['foundation', 'palimpath', 'vehiclecomparo']);
  const none = { foundation: [], palimpath: [], vehiclecomparo: [] };
  const partial: OwnershipMap = { schemas: { ...none, foundation: ['foundation'], palimpath: ['palimpath'] }, publicObjects: none, ledgers: OWNERSHIP.ledgers };
  assert.deepEqual(requiredSuiteOwners(partial), ['foundation', 'palimpath']);
  assert.equal(suitesProblem(partial, [suite('foundation'), suite('palimpath')]), null);
});

test("I2: the live map without both apps' probes is refused, naming the missing app and the command", () => {
  assert.match(suitesProblem(OWNERSHIP, [suite('foundation')])!, /palimpath and vehiclecomparo were not given.*handover \. \.\.\/<another app's folder>/);
  assert.match(suitesProblem(OWNERSHIP, [suite('foundation'), suite('vehiclecomparo')])!, /palimpath were not given/);
  assert.match(suitesProblem(OWNERSHIP, [...ALL3, suite('palimpath')])!, /given twice/);
  assert.match(suitesProblem(OWNERSHIP, [suite('foundation'), suite('palimpath', { probes: [] }), suite('vehiclecomparo')])!, /no probes/);
  assert.equal(suitesProblem(OWNERSHIP, ALL3), null);
});

test('I2: each suite runs in a savepoint: owners step down (a database before 0007; from 0007, see ownership-source.test.ts), world, before, trial handover, after, then all rolled back', async () => {
  const r = recorder();
  const lines = await verifyHandover(r.db, { map: OWNERSHIP, suites: ALL3, showValues: false, snapshotFn: same });
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^foundation: 2 probes, identical before and after/);
  assert.equal(r.calls[0], HANDOVER_PRECONDITION, 'the precondition comes first, on its own');
  const trial = handoverSql(OWNERSHIP);
  for (const owner of ['foundation', 'palimpath', 'vehiclecomparo']) {
    const w = r.calls.indexOf(`-- world ${owner}`);
    const start = r.calls.lastIndexOf('savepoint handover_check', w);
    const end = r.calls.indexOf('rollback to savepoint handover_check', w);
    assert.ok(start >= 0 && end > w, owner);
    const inside = r.calls.slice(start, end);
    assert.match(inside[2], /^update foundation\.members set role = 'admin' where role = 'owner'/, 'any other owner steps down first');
    const h = inside.indexOf(trial[1]);
    assert.ok(h > inside.indexOf(`-- world ${owner}`), 'the trial handover runs after the world is built');
    assert.equal(inside[h - 2], "set local search_path = ''", 'the handover runs with no search path');
    assert.deepEqual(inside.slice(h - 1, h - 1 + trial.length), trial, 'the trial is exactly the real statements');
  }
  assert.equal(r.calls.filter((c) => c === 'rollback to savepoint handover_check').length, 3);
  assert.ok(!r.calls.includes('commit') && !r.calls.includes('rollback'), 'it never ends the transaction itself');
});

test('I2: any difference refuses the whole handover, naming the probe (values hidden on live, shown on scratch)', async () => {
  let n = 0;
  const flips = async () => (n++ % 2 === 0 ? { 'is_member as owner': [{ m: true }], 'x': [{ r: 1 }] } : { 'is_member as owner': [{ m: false }], 'x': [{ r: 1 }] });
  await assert.rejects(verifyHandover(recorder().db, { map: OWNERSHIP, suites: ALL3, showValues: false, snapshotFn: flips }),
    (e: Error) => /^handover refused, nothing written: 1 of foundation's probes answer differently after the handover: is_member as owner$/.test(e.message));
  n = 0;
  await assert.rejects(verifyHandover(recorder().db, { map: OWNERSHIP, suites: ALL3, showValues: true, snapshotFn: flips }), /is_member as owner: was \[\{"m":true\}\], now \[\{"m":false\}\]/);
  // a probe that disappears after is a difference too
  let k = 0;
  const loses = async () => (k++ % 2 === 0 ? { a: [{ r: 1 }], b: [{ r: 2 }] } : { a: [{ r: 1 }] });
  await assert.rejects(verifyHandover(recorder().db, { map: OWNERSHIP, suites: ALL3, showValues: false, snapshotFn: loses }), /answer differently.*: b$/);
});

test('I2: an error anywhere in a suite refuses it (and the savepoint is still rolled back)', async () => {
  const r = recorder();
  const bad = suite('palimpath', { world: async () => { throw new Error('world broke'); } });
  await assert.rejects(verifyHandover(r.db, { map: OWNERSHIP, suites: [suite('foundation'), bad, suite('vehiclecomparo')], showValues: false, snapshotFn: same }),
    /handover refused, nothing written: checking palimpath's probes stopped \(world broke\)/);
  assert.equal(r.calls.at(-2), 'rollback to savepoint handover_check');
});

test('I2: a hollow "before" (nothing said, or an anchor missing) is refused: identical emptiness proves nothing', async () => {
  const empty = async () => ({ a: [], b: [{ r: null }] });
  await assert.rejects(verifyHandover(recorder().db, { map: OWNERSHIP, suites: ALL3, showValues: false, snapshotFn: empty }), /said nothing before the handover/);
  const anchored = [suite('foundation', { anchors: () => ['is_member true for the owner (foundation.is_member() as owner: [{"m":false}])'] }), suite('palimpath'), suite('vehiclecomparo')];
  await assert.rejects(verifyHandover(recorder().db, { map: OWNERSHIP, suites: anchored, showValues: false, snapshotFn: same }),
    (e: Error) => /did not say what they must \(1: is_member true for the owner\)$/.test(e.message), 'live: the anchor is named, its value is not');
});

test("I2: the foundation's own suite is added when not given, with its anchors; its made-up people are example.com", async () => {
  // The stand-in database answers nothing, so the foundation's real world can't be built: the refusal names it,
  // which shows its suite was added, and asked first.
  await assert.rejects(verifyHandover(recorder().db, { map: OWNERSHIP, suites: [suite('palimpath'), suite('vehiclecomparo')], showValues: false, snapshotFn: same }),
    /checking foundation's probes stopped/);
  assert.equal(FOUNDATION_SUITE.probes.length > 100, true);
  assert.equal(FOUNDATION_SUITE.anchors, substanceFailures);
  for (const p of Object.values(FOUNDATION_SUITE.people)) assert.match(p, /@handover-check\.example\.com$/);
});

test('I2: through the real dispatch, the check runs inside the transaction, before the real statements', async () => {
  const r = recorder();
  const notes: string[] = [];
  await runRolesCommand({ command: 'handover', scratch: false, apps: [] }, r.db, { suites: ALL3, snapshotFn: same, notes });
  const firstSavepoint = r.calls.indexOf('savepoint handover_check');
  const realStart = r.calls.lastIndexOf(HANDOVER_PRECONDITION);
  assert.ok(r.calls.indexOf('begin isolation level repeatable read') === 0 && 0 < firstSavepoint && firstSavepoint < realStart && realStart < r.calls.indexOf('commit'));
  assert.equal(notes.length, 3);
  // and refused: no commit at all
  const r2 = recorder();
  await assert.rejects(runRolesCommand({ command: 'handover', scratch: false, apps: [] }, r2.db, { suites: [suite('foundation')], snapshotFn: same }), /were not given/);
  assert.ok(!r2.calls.includes('commit'));
  assert.equal(r2.calls.at(-1), 'rollback');
});

test("I2: loadSuites reads each app's HANDOVER_SUITE from its own folder, and refuses a folder that isn't an app's", async () => {
  const d = mkdtempSync(join(tmpdir(), 'tf-suites-'));
  const app = join(d, 'VehicleComparo');
  mkdirSync(join(app, 'scripts'), { recursive: true });
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'vehiclecomparo' }));
  writeFileSync(join(app, 'scripts', 'snapshot-probes.ts'), `export const HANDOVER_SUITE = { owner: 'vehiclecomparo', people: {}, world: async () => {}, probes: [{ name: 'p', visitor: 'server', sql: 'select 1' }] };`);
  const [s] = await loadSuites([app]);
  assert.equal(s.owner, 'vehiclecomparo');
  const other = join(d, 'Other');
  mkdirSync(other);
  writeFileSync(join(other, 'package.json'), JSON.stringify({ name: 'something-else' }));
  await assert.rejects(loadSuites([other]), /is not one of the apps' folders/);
  const liar = join(d, 'MapsInteractiveFun');
  mkdirSync(join(liar, 'scripts'), { recursive: true });
  writeFileSync(join(liar, 'package.json'), JSON.stringify({ name: 'palimpath' }));
  writeFileSync(join(liar, 'scripts', 'snapshot-probes.ts'), `export const HANDOVER_SUITE = { owner: 'vehiclecomparo', people: {}, world: async () => {}, probes: [] };`);
  await assert.rejects(loadSuites([liar]), /is palimpath's folder, but its probes say they are vehiclecomparo's/);
  const bare = join(d, 'Bare');
  mkdirSync(join(bare, 'scripts'), { recursive: true });
  writeFileSync(join(bare, 'package.json'), JSON.stringify({ name: 'palimpath' }));
  writeFileSync(join(bare, 'scripts', 'snapshot-probes.ts'), 'export const X = 1;');
  await assert.rejects(loadSuites([bare]), /exports no HANDOVER_SUITE/);
});

// ---- I5: fingerprint runs from its owner's folder ----

test("I5: fingerprint palimpath / vehiclecomparo refuse outside their own app's folder, naming the right one", () => {
  assert.equal(appOwnerOfPackage('palimpath'), 'palimpath');
  assert.equal(appOwnerOfPackage('vehiclecomparo'), 'vehiclecomparo');
  assert.equal(appOwnerOfPackage('tekkster-foundation'), null);
  assert.equal(fingerprintFolderProblem('palimpath', 'palimpath'), null);
  assert.equal(fingerprintFolderProblem('vehiclecomparo', 'vehiclecomparo'), null);
  assert.match(fingerprintFolderProblem('palimpath', 'vehiclecomparo')!, /^nothing fingerprinted: .*cd ~\/tetsuapps\/MapsInteractiveFun/);
  assert.match(fingerprintFolderProblem('vehiclecomparo', 'palimpath')!, /cd ~\/tetsuapps\/VehicleComparo/);
  assert.match(fingerprintFolderProblem('vehiclecomparo', undefined)!, /not an app/);
  // the foundation's files come with the installed package: from either app (or the foundation's own folder)
  for (const pkg of ['palimpath', 'vehiclecomparo', 'tekkster-foundation']) assert.equal(fingerprintFolderProblem('foundation', pkg), null);
});

test('I5: through the real dispatch, the wrong folder is refused before anything is read or written', async () => {
  const r = recorder();
  await assert.rejects(runRolesCommand({ command: 'fingerprint', owner: 'palimpath', scratch: false }, r.db, { cwdPackage: 'vehiclecomparo', git: () => '' }), /MapsInteractiveFun/);
  assert.ok(!r.calls.some((c) => /applied_migrations|update/.test(c)));
  assert.ok(!r.calls.includes('commit'));
});

// ---- M6: fingerprint describes the committed files ----

test('M6: fingerprint refuses when the migration files differ from git (edited, staged or new), names them, and passes when clean', () => {
  const repo = mkdtempSync(join(tmpdir(), 'tf-drift-'));
  const git = (args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const dir = join(repo, 'supabase', 'migrations');
  mkdirSync(dir, { recursive: true });
  git(['-C', repo, 'init', '-q']);
  writeFileSync(join(dir, '0001_a.sql'), 'select 1;');
  git(['-C', repo, 'add', '.']);
  git(['-C', repo, '-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-qm', 'a']);
  assert.equal(gitDriftProblem(dir, git), null, 'clean');
  writeFileSync(join(dir, '0001_a.sql'), 'select 2;');
  assert.match(gitDriftProblem(dir, git)!, /^nothing fingerprinted: the migration files differ from git \(0001_a\.sql\)/);
  git(['-C', repo, 'checkout', '--', '.']);
  writeFileSync(join(dir, '0002_b.sql'), 'select 3;');
  assert.match(gitDriftProblem(dir, git)!, /0002_b\.sql/, 'an untracked new file');
  git(['-C', repo, 'add', '.']);
  assert.match(gitDriftProblem(dir, git)!, /0002_b\.sql/, 'staged but not committed');
});

test("M6: files no git checkout tracks (the foundation's, in an installed package) are not compared: null", () => {
  const plain = mkdtempSync(join(tmpdir(), 'tf-nogit-'));
  writeFileSync(join(plain, '0001_a.sql'), 'select 1;');
  const git = (args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  assert.equal(gitDriftProblem(plain, git), null, 'not a git checkout at all');
  assert.equal(gitDriftProblem(plain, () => ''), null, 'inside a checkout but ignored (node_modules): nothing tracked');
});

test('M6: through the real dispatch, drift is refused before the ledger is read', async () => {
  const r = recorder();
  await assert.rejects(runRolesCommand({ command: 'fingerprint', owner: 'vehiclecomparo', scratch: false }, r.db, { cwdPackage: 'vehiclecomparo',
    git: (a) => (a.includes('ls-files') ? '0019_x.sql\n' : ' M 0019_x.sql\n') }), /differ from git \(0019_x\.sql\)/);
  assert.ok(!r.calls.some((c) => /applied_migrations/.test(c)));
});

// ---- M7: nothing in public outside the map is master's ----
import { unmappedMasterObjects } from '../src/checks/migration-safety.ts';
test("M7: an unmapped object in public that is master's is named; mapped ones, and an owner role's new ones, are not", () => {
  const objs = [
    { kind: 'table', name: 'vehicles', owner: 'postgres' },               // mapped (VehicleComparo's)
    { kind: 'function', name: 'current_email', owner: 'foundation_owner' }, // mapped (a wrapper), handed over
    { kind: 'table', name: 'new_by_migration', owner: 'vehiclecomparo_owner' }, // an app migration's own new table
    { kind: 'table', name: 'made_by_hand', owner: 'postgres' },
    { kind: 'function', name: 'dashboard_helper', owner: 'postgres' },
  ];
  assert.deepEqual(unmappedMasterObjects(objs, OWNERSHIP), ['function public.dashboard_helper', 'table public.made_by_hand']);
  assert.deepEqual(unmappedMasterObjects(objs.slice(0, 3), OWNERSHIP), []);
});

test("I2: the apps' two suites alone are enough: the foundation's is built in", () => {
  assert.equal(suitesProblem(OWNERSHIP, [suite('vehiclecomparo'), suite('palimpath')]), null);
  assert.match(suitesProblem(OWNERSHIP, [suite('vehiclecomparo')])!, /probes of palimpath were not given/);
});

// ---- M8: the runners refuse while the objects are not handed over (before L3, or after an undo) ----
import { ledgerOwnerProblem } from '../src/db/app-migrate.ts';
test('M8: the runner refuses unless its ledger belongs to its owner role, naming the way back', () => {
  assert.equal(ledgerOwnerProblem('ops.applied_migrations', 'vehiclecomparo', 'vehiclecomparo_owner'), null);
  assert.match(ledgerOwnerProblem('ops.applied_migrations', 'vehiclecomparo', 'postgres')!, /^nothing applied: ops\.applied_migrations belongs to postgres, not vehiclecomparo_owner: .*after its undo.*before-migration-safety/);
  assert.match(ledgerOwnerProblem('ops.applied_migrations', 'vehiclecomparo', undefined)!, /belongs to nobody/);
  assert.match(ledgerOwnerProblem('ops.applied_migrations', 'vehiclecomparo', 'palimpath_owner')!, /not vehiclecomparo_owner/);
});
