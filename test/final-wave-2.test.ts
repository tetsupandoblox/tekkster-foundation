// The final re-review's nine minors (final fix wave 2, 10 Dec 2026). Pure: no database. The database half is in
// scripts/test-scratch.ts and scripts/login-proof.ts, run on scratch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyHandover, type HandoverSuite } from '../src/db/verified-handover.ts';
import { OWNERSHIP } from '../db/roles/ownership.ts';

const PEOPLE = { owner: 'o@t.example.com', admin: 'a@t.example.com', member: 'm@t.example.com', stranger: 's@t.example.com' };
const suite = (owner: HandoverSuite['owner'], extra: Partial<HandoverSuite> = {}): HandoverSuite =>
  ({ owner, people: PEOPLE, world: async (db) => { await db.query(`-- world ${owner}`); }, probes: [{ name: `${owner} p`, visitor: 'server', sql: 'select 1' }], ...extra });
const same = async () => ({ 'a probe': [{ r: true }], 'another': [{ r: 'x' }] });
function recorder() {
  const calls: string[] = [];
  return { calls, db: { query: async (sql: string) => { calls.push(sql); return { rows: [] }; } } as never };
}

// ---- N9: a database error inside the check never prints a row's values on live ----

// What Postgres can say when the real owner's row is rejected: a trigger's own words naming the row, a quoted
// value, and the "Failing row contains" form (which a message can carry when a raise copies it in).
const ROW_ERROR = Object.assign(new Error('guard_members: real.owner@person.invalid may not become "Real Owner Name"; Failing row contains (7, real.owner@person.invalid, Real Owner Name, owner)'), { code: '23514' });
const breaks = (owner: HandoverSuite['owner']) => suite(owner, { world: async () => { throw ROW_ERROR; } });

test('N9: on live, a database error inside the check is shown by its code and words, never its values', async () => {
  await assert.rejects(verifyHandover(recorder().db, { map: OWNERSHIP, suites: [suite('foundation'), breaks('palimpath'), suite('vehiclecomparo')], showValues: false, snapshotFn: same }),
    (e: Error) => {
      assert.match(e.message, /^handover refused, nothing written: checking palimpath's probes stopped \(database error 23514: guard_members: /);
      assert.doesNotMatch(e.message, /person\.invalid/, 'no address');
      assert.doesNotMatch(e.message, /Real Owner Name/, 'no quoted or listed value');
      assert.doesNotMatch(e.message, /Failing row contains \(/, 'no row');
      assert.match(e.message, /values hidden on live/);
      return true;
    });
});

test('N9: on scratch the whole message is shown (the people there are made up)', async () => {
  await assert.rejects(verifyHandover(recorder().db, { map: OWNERSHIP, suites: [suite('foundation'), breaks('palimpath'), suite('vehiclecomparo')], showValues: true, snapshotFn: same }),
    /checking palimpath's probes stopped \(guard_members: real\.owner@person\.invalid may not become "Real Owner Name"; Failing row contains/);
});

test('N9: an error that is not the database\'s (no code) keeps its words, still with no address', async () => {
  const bug = suite('palimpath', { world: async () => { throw new Error('world broke near x@y.invalid'); } });
  await assert.rejects(verifyHandover(recorder().db, { map: OWNERSHIP, suites: [suite('foundation'), bug, suite('vehiclecomparo')], showValues: false, snapshotFn: same }),
    (e: Error) => /checking palimpath's probes stopped \(world broke near <address>/.test(e.message));
});

// ---- N2: one picture of other people's data, from "before" to "after" ----

test('N2: every db:roles command is one repeatable-read transaction, so a visitor\'s write between before and after is not a difference', async () => {
  const { runRolesCommand } = await import('../src/db/roles-cli.ts');
  const { ROLES_ISOLATION } = await import('../src/db/roles.ts');
  assert.equal(ROLES_ISOLATION, 'repeatable read');
  const r = recorder();
  await runRolesCommand({ command: 'setup', scratch: false }, r.db);
  assert.equal(r.calls[0], 'begin isolation level repeatable read', 'the isolation is chosen at begin, before any query takes a snapshot');
  const h = recorder();
  await runRolesCommand({ command: 'handover', scratch: true, apps: [] }, h.db, { suites: [suite('foundation'), suite('palimpath'), suite('vehiclecomparo')], snapshotFn: same, notes: [] });
  assert.equal(h.calls[0], 'begin isolation level repeatable read');
  assert.ok(h.calls.indexOf('savepoint handover_check') > 0, 'the check runs inside that one transaction');
});

test('N2: runAsOneTransaction takes only the isolation levels it knows', async () => {
  const { runAsOneTransaction } = await import('../src/db/roles.ts');
  const OPTS = { rollbackAtEnd: true, describe: (i: number) => `statement ${i + 1}`, failed: (w: string, e: unknown) => new Error(`${w} failed: ${(e as Error).message}`) };
  const plain = recorder();
  await runAsOneTransaction(plain.db, async () => ({ sql: [] }), OPTS);
  assert.equal(plain.calls[0], 'begin', 'without it, the database default');
  await assert.rejects(runAsOneTransaction(recorder().db, async () => ({ sql: [] }), { ...OPTS, isolation: 'read committed; drop table x' as never }), /isolation/);
});

// ---- N3 and N5: the runners refuse before the handover (and after its undo) ----

// A stand-in database: logged in as `who`, the ledger owned by `ledgerOwner`. Anything after the owner look-up
// stops with PAST THE GUARD, so a test can tell "refused at the guard" from "went on".
function standIn(who: string, ledgerOwner: string) {
  const calls: string[] = [];
  const db = {
    query: async (sql: string) => {
      calls.push(sql);
      if (/select current_user/.test(sql)) return { rows: [{ u: who }] };
      if (/pg_get_userbyid\(c\.relowner\)/.test(sql)) return { rows: [{ o: ledgerOwner }] };
      throw new Error('PAST THE GUARD');
    },
    end: async () => {},
  };
  return { calls, connect: async () => db as never };
}
async function withEnvVar(name: string, value: string, fn: () => Promise<void>) {
  const { mkdtempSync } = await import('node:fs'); const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
  const cwd = process.cwd(), saved = process.env[name];
  process.chdir(mkdtempSync(join(tmpdir(), 'tf-n3-')));   // no .env.local to load
  process.env[name] = value;
  try { await fn(); } finally { process.chdir(cwd); if (saved === undefined) delete process.env[name]; else process.env[name] = saved; }
}
async function appFolder(): Promise<string> {
  const { mkdtempSync, writeFileSync } = await import('node:fs'); const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
  const d = mkdtempSync(join(tmpdir(), 'tf-n3-app-'));
  writeFileSync(join(d, '0001_t.sql'), 'create table palimpath.t (a int primary key);\n');
  return d;
}

test("N3: the app runner refuses when the ledger is still master's (before L3, or after its undo), and reads nothing more", async () => {
  const { applyAppMigrations } = await import('../src/db/app-migrate.ts');
  const dir = await appFolder();
  await withEnvVar('TF_N3_URL', 'postgresql://palimpath_deploy.abc:pw@127.0.0.1:1/postgres', async () => {
    const opts = { dir, policy: { own: ['palimpath'], reads: [] }, owner: 'palimpath', ledger: 'palimpath_ops.applied_migrations', urlVar: 'TF_N3_URL' };
    const master = standIn('palimpath_deploy', 'postgres');
    await assert.rejects(applyAppMigrations({ ...opts, connect: master.connect }),
      /^Error: nothing applied: palimpath_ops\.applied_migrations belongs to postgres, not palimpath_owner: the objects are not handed over .*run this app's migrations the old way.*before-migration-safety/);
    assert.equal(master.calls.length, 2, 'who am I, whose is the ledger: then nothing');
    // Control: handed over, it goes on (to the ledger read).
    const handed = standIn('palimpath_deploy', 'palimpath_owner');
    await assert.rejects(applyAppMigrations({ ...opts, connect: handed.connect }), /PAST THE GUARD/);
  });
});

test("N5: db:foundation's deploy path refuses the same way, and names the foundation's own way back", async () => {
  const { applyFoundationAsDeploy, DEPLOY_VAR } = await import('../src/db/foundation-run.ts');
  await withEnvVar(DEPLOY_VAR, 'postgresql://foundation_deploy.abc:pw@127.0.0.1:1/postgres', async () => {
    const master = standIn('foundation_deploy', 'postgres');
    const err = await applyFoundationAsDeploy({ version: '0.6.0', connect: master.connect }).then(() => null, (e: Error) => e);
    assert.ok(err, 'refused');
    assert.match(err.message, /^nothing applied: foundation\.applied_migrations belongs to postgres, not foundation_owner: the objects are not handed over/);
    assert.match(err.message, /no new foundation migration can be applied until the handover is redone.*git checkout before-migration-safety && npm install && npm run db:foundation/);
    assert.equal(master.calls.length, 2);
    const handed = standIn('foundation_deploy', 'foundation_owner');
    await assert.rejects(applyFoundationAsDeploy({ version: '0.6.0', connect: handed.connect }), /PAST THE GUARD/);
  });
});

// ---- N7: Supabase's own schemas, and one app reaching for another's ----

test("N7: every Supabase-managed schema is reserved: the supabase_ prefix, pgsodium's two, _realtime, _analytics, pgtle", async () => {
  const { policyProblems } = await import('../src/db/fence.ts');
  for (const s of ['supabase_functions', 'supabase_migrations', 'supabase_anything_new', 'Supabase_Admin_X', 'pgsodium', 'pgsodium_masks', '_realtime', '_analytics', 'pgtle', 'vault', 'graphql_public', 'pg_whatever']) {
    assert.equal(policyProblems({ own: ['palimpath', s], reads: [] }).length, 1, `own ${s}`);
    assert.equal(policyProblems({ own: ['palimpath'], reads: [s] }).length, 1, `reads ${s}`);
  }
  // Not reserved: an app's own names, even ones that start like a reserved one.
  assert.deepEqual(policyProblems({ own: ['palimpath', 'palimpath_ops', 'supabasey', 'realtime_ish'], reads: ['foundation'] }), []);
});

test("N7: with the ownership map, a policy owning or reading another app's own schema is refused", async () => {
  const { policyProblems, fence } = await import('../src/db/fence.ts');
  const ctx = { owner: 'palimpath', schemasByOwner: OWNERSHIP.schemas };
  assert.deepEqual(policyProblems({ own: ['palimpath', 'palimpath_ops'], reads: ['foundation'] }, ctx), [], "Palimpath's real shape");
  assert.match(policyProblems({ own: ['palimpath', 'ops'], reads: [] }, ctx).join(), /own lists ops, which is vehiclecomparo's schema .*not palimpath's/);
  assert.match(policyProblems({ own: ['palimpath'], reads: ['ops'] }, ctx).join(), /reads lists ops, vehiclecomparo's own schema/);
  assert.deepEqual(policyProblems({ own: ['ops'], ownsPublic: true, reads: ['foundation'] }, { owner: 'vehiclecomparo', schemasByOwner: OWNERSHIP.schemas }), [], "VehicleComparo's real shape");
  // No owner named: the map still tells when one policy spans two apps.
  assert.match(policyProblems({ own: ['palimpath', 'ops'], reads: [] }, { schemasByOwner: OWNERSHIP.schemas }).join(), /more than one owner's schemas \(palimpath: palimpath; vehiclecomparo: ops\)/);
  assert.match(policyProblems({ own: ['palimpath'], reads: ['ops'] }, { schemasByOwner: OWNERSHIP.schemas }).join(), /reads lists ops, vehiclecomparo's own schema/);
  // Schemas the map doesn't know are judged as before (the login proof's proof_app).
  assert.deepEqual(policyProblems({ own: ['proof_app'], reads: [] }, ctx), []);
  // The fence refuses every file when the policy is wrong this way.
  const { mkdtempSync, writeFileSync } = await import('node:fs'); const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
  const d = mkdtempSync(join(tmpdir(), 'tf-n7-'));
  writeFileSync(join(d, '0001_t.sql'), 'create table palimpath.t (a int);\n');
  assert.equal(fence(d, { own: ['palimpath'], reads: [] }, ctx).failures.length, 0);
  assert.match(fence(d, { own: ['palimpath', 'ops'], reads: [] }, ctx).failures.join(), /vehiclecomparo's schema/);
});

test("N7: the runner judges with the map and its own owner (a policy naming another app's schema never reaches the database)", async () => {
  const { applyAppMigrations } = await import('../src/db/app-migrate.ts');
  const dir = await appFolder();
  await withEnvVar('TF_N7_URL', 'postgresql://palimpath_deploy.abc:pw@127.0.0.1:1/postgres', async () => {
    const db = standIn('palimpath_deploy', 'palimpath_owner');
    await assert.rejects(applyAppMigrations({ dir, policy: { own: ['palimpath'], reads: ['ops'] }, owner: 'palimpath', ledger: 'palimpath_ops.applied_migrations', urlVar: 'TF_N7_URL', connect: db.connect }),
      /the gate refused .*reads lists ops, vehiclecomparo's own schema/);
    assert.equal(db.calls.length, 0, 'refused before connecting');
  });
});

// ---- N1: how long the check holds the guest list ----

// A stand-in database for snapshot(): answers who-is-who look-ups, and records every message it is sent.
function snapDb(fail?: RegExp) {
  const sent: string[] = [];
  const db = {
    query: async (sql: string) => {
      sent.push(sql);
      if (/^select id from|^select pg_get_userbyid\(relowner\)|^select id from foundation\.members where left_at/.test(sql)) return { rows: /relowner/.test(sql) ? [{ o: 'postgres' }] : [{ id: '00000000-0000-0000-0000-000000000001' }] };
      if (/to_regprocedure/.test(sql)) return { rows: [{ name: 'x', e: true }] };
      if (fail && fail.test(sql)) throw Object.assign(new Error('refused'), { code: '42501' });
      // A batch: one result per statement; the probe's answer is the last one's rows.
      if (/^savepoint snapshot_probe\n;/.test(sql)) return sql.split('\n;\n').filter((x) => x.trim()).map((_, i, all) => ({ rows: i === all.length - 1 ? [{ r: 'last' }] : [{ r: 'not last' }] }));
      return { rows: [] };
    },
  };
  return { sent, db: db as never };
}

test('N1: each probe is two round trips: everything up to its answer in one, its rollback in the other', async () => {
  const { snapshot } = await import('../src/checks/snapshot.ts');
  const s = snapDb();
  const probes = [{ name: 'a', visitor: 'member' as const, sql: ['set local role {tableOwner}', 'select 1 as r'] }, { name: 'b', visitor: 'anon' as const, sql: 'select 2 as r' }];
  const out = await snapshot(s.db, probes, PEOPLE);
  assert.deepEqual(out, { a: [{ r: 'last' }], b: [{ r: 'last' }] }, "the answer is the last statement's rows");
  const batches = s.sent.filter((q) => /^savepoint snapshot_probe\n;/.test(q));
  const backs = s.sent.filter((q) => q === 'rollback to savepoint snapshot_probe; release savepoint snapshot_probe');
  assert.equal(batches.length, 2); assert.equal(backs.length, 2);
  assert.match(batches[0], /^savepoint snapshot_probe\n;\nselect set_config\('request\.jwt\.claims', '\{"sub":"[^']+","email":"m@t\.example\.com","role":"authenticated","amr":\[\{"method":"oauth","timestamp":1\}\]\}', true\)\n;\nset local role authenticated\n;\nset local role postgres\n;\nselect 1 as r$/);
  // a refused probe is still answered by its code, and still rolled back
  const f = snapDb(/select 2/);
  const refused = await snapshot(f.db, probes, PEOPLE);
  assert.deepEqual(refused.b, { error: '42501' });
  assert.equal(f.sent.at(-1), 'rollback to savepoint snapshot_probe; release savepoint snapshot_probe');
});

test("N1: the foundation's open world rule is made inside each probe's savepoint (as the guest list's owner), never for the whole suite", async () => {
  const { snapshot, addSnapshotWorld, FOUNDATION_PROBES, WORLD_RULE } = await import('../src/checks/snapshot.ts');
  assert.ok(FOUNDATION_PROBES.length > 100 && FOUNDATION_PROBES.every((p) => p.world === WORLD_RULE), 'every foundation probe carries it');
  assert.deepEqual(WORLD_RULE, ['set local role {tableOwner}', 'create policy snapshot_world_all on foundation.members for all to authenticated, service_role using (true) with check (true)', 'reset role']);
  const s = snapDb();
  await snapshot(s.db, [FOUNDATION_PROBES[0]], PEOPLE);
  const batch = s.sent.find((q) => /^savepoint snapshot_probe\n;/.test(q))!;
  assert.match(batch, /^savepoint snapshot_probe\n;\nset local role postgres\n;\ncreate policy snapshot_world_all on foundation\.members [^\n]*\n;\nreset role\n;\nselect set_config\('request\.jwt\.claims'/, 'made first, before the visitor is set');
  // ...and the world itself no longer makes it (it held Postgres's strongest lock on the guest list for the whole suite).
  const w: string[] = [];
  await addSnapshotWorld({ query: async (sql: string) => { w.push(sql); return { rows: [{ id: '00000000-0000-0000-0000-000000000002' }] }; } } as never, PEOPLE);
  assert.ok(w.length > 5 && !w.some((q) => /create policy|alter table|lock table/i.test(q)), 'nothing in the world locks the guest list against visitors');
});

test('N1: a made-up claim can carry no quote into the batch (addresses with quotes are refused, as before)', async () => {
  const { snapshot } = await import('../src/checks/snapshot.ts');
  await assert.rejects(snapshot(snapDb().db, [{ name: 'a', visitor: 'member', sql: 'select 1' }], { ...PEOPLE, member: "m'@t.example.com" }), /quotes or braces/);
});
