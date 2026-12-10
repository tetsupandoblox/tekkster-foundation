// One runner for every app (migration-safety design §5.5): the pure parts of applyAppMigrations. The database
// path is exercised on scratch later; every decision it makes lives here, where it can be tested.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  afterFileProblem, appOptionsProblem, beforeTheGateProblems, deployAddressProblem, fileStepSql, fingerprintProblems, fingerprintProblemsIn, planMigrations,
  sha256Of, snapshotOf, snapshotProblems, untilFromArgv,
} from '../src/db/run.ts';
import * as db from '../src/db/index.ts';
import { applyAppMigrations } from '../src/db/app-migrate.ts';

// ---- planMigrations: VehicleComparo's cases, moved with it (stamps plan final review, finding C1) ----

const FILES = ['0015_a.sql', '0016_b.sql', '0017_c.sql', '0018_d.sql'];
const DONE = new Set(['0015_a.sql']);

test('one file waiting: it is applied', () => {
  assert.deepEqual(planMigrations(FILES.slice(0, 2), DONE), { apply: ['0016_b.sql'] });
});

test('more than one waiting, no --until: refused, naming them', () => {
  const r = planMigrations(FILES, DONE);
  assert.ok('refuse' in r && /3 migrations are waiting/.test(r.refuse) && /0016_b\.sql, 0017_c\.sql, 0018_d\.sql/.test(r.refuse) && /--until/.test(r.refuse));
});

test('--until applies the waiting files up to and including the one named, never past it', () => {
  assert.deepEqual(planMigrations(FILES, DONE, '0017_c.sql'), { apply: ['0016_b.sql', '0017_c.sql'] });
  assert.deepEqual(planMigrations(FILES, new Set(['0015_a.sql', '0016_b.sql']), '0017_c.sql'), { apply: ['0017_c.sql'] });
});

test('--until naming no migration file is refused', () => {
  const r = planMigrations(FILES, DONE, '0017');
  assert.ok('refuse' in r && /names no migration/.test(r.refuse));
});

test('nothing waiting: nothing to apply', () => {
  assert.deepEqual(planMigrations(FILES.slice(0, 1), DONE), { apply: [] });
});

// ---- fingerprints: an applied file must still be the file that was applied ----

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
function dir(files: Record<string, string>): string {
  const d = mkdtempSync(join(tmpdir(), 'tf-run-'));
  for (const [f, body] of Object.entries(files)) writeFileSync(join(d, f), body);
  return d;
}
const A = 'create table palimpath.a (id int);\n', B = 'create table palimpath.b (id int);\n';

test('sha256Of is the hex SHA-256 of the file bytes', () => {
  const d = dir({ '0001_a.sql': A });
  assert.equal(sha256Of(join(d, '0001_a.sql')), sha(A));
});

test('fingerprints match: no problems (and a new file after the last applied one is fine)', () => {
  const d = dir({ '0001_a.sql': A, '0002_b.sql': B, '0003_new.sql': 'select 1;' });
  assert.deepEqual(fingerprintProblems(d, [{ filename: '0001_a.sql', fingerprint: sha(A) }, { filename: '0002_b.sql', fingerprint: sha(B) }]), []);
});

test('an applied file whose bytes changed: one problem, naming it', () => {
  const d = dir({ '0001_a.sql': A, '0002_b.sql': B + '-- edited\n' });
  const p = fingerprintProblems(d, [{ filename: '0001_a.sql', fingerprint: sha(A) }, { filename: '0002_b.sql', fingerprint: sha(B) }]);
  assert.equal(p.length, 1);
  assert.match(p[0], /0002_b\.sql/);
  assert.match(p[0], /changed since it was applied/);
});

test('a fingerprint in capitals still matches (hex is hex)', () => {
  const d = dir({ '0001_a.sql': A });
  assert.deepEqual(fingerprintProblems(d, [{ filename: '0001_a.sql', fingerprint: sha(A).toUpperCase() }]), []);
});

test('an applied file missing from disk: one problem, naming it', () => {
  const d = dir({ '0001_a.sql': A });
  const p = fingerprintProblems(d, [{ filename: '0001_a.sql', fingerprint: sha(A) }, { filename: '0002_b.sql', fingerprint: sha(B) }]);
  assert.equal(p.length, 1);
  assert.match(p[0], /0002_b\.sql/);
  assert.match(p[0], /missing/);
});

test('a new file sorting before the last applied one: one problem, naming it', () => {
  const d = dir({ '0001_a.sql': A, '0001b_sneaky.sql': 'select 1;', '0002_b.sql': B });
  const p = fingerprintProblems(d, [{ filename: '0001_a.sql', fingerprint: sha(A) }, { filename: '0002_b.sql', fingerprint: sha(B) }]);
  assert.equal(p.length, 1);
  assert.match(p[0], /0001b_sneaky\.sql/);
  assert.match(p[0], /inserted before an applied migration/);
});

test('ledger rows not fingerprinted yet: one problem, naming the real command (db:roles -- fingerprint <owner>)', () => {
  const d = dir({ '0001_a.sql': A, '0002_b.sql': B });
  const rows = [{ filename: '0001_a.sql', fingerprint: null }, { filename: '0002_b.sql', fingerprint: null }];
  const p = fingerprintProblems(d, rows, 'palimpath');
  assert.equal(p.length, 1);
  assert.ok(p[0].includes('run: npm run db:roles -- fingerprint palimpath ('), p[0]);
  assert.doesNotMatch(p[0], /--fingerprint/);
  assert.ok(fingerprintProblems(d, rows)[0].includes('fingerprint <owner>'));
  assert.match(p[0], /0001_a\.sql, 0002_b\.sql/);
});

test('only .sql files count (a manifest or note in the folder is not a migration)', () => {
  const d = dir({ '0001_a.sql': A, '0000_notes.md': 'hi', 'before-the-gate.json': '[]' });
  assert.deepEqual(fingerprintProblems(d, [{ filename: '0001_a.sql', fingerprint: sha(A) }]), []);
  rmSync(d, { recursive: true });
});

// ---- the gate judges exactly the bytes that run (Task 2 review, ruling 1) ----

test('a snapshot holds each .sql file once: its bytes and their fingerprint', () => {
  const d = dir({ '0001_a.sql': A, '0002_b.sql': B, 'notes.md': 'x' });
  const s = snapshotOf(d);
  assert.deepEqual(s.map((f) => f.file), ['0001_a.sql', '0002_b.sql']);
  assert.equal(s[0].bytes.toString('utf8'), A);
  assert.equal(s[0].sha256, sha(A));
});

test('the folder unchanged since the snapshot: no problems', () => {
  const d = dir({ '0001_a.sql': A, '0002_b.sql': B });
  assert.deepEqual(snapshotProblems(d, snapshotOf(d)), []);
});

test('a file whose bytes changed after the snapshot: refused, naming it', () => {
  const d = dir({ '0001_a.sql': A, '0002_b.sql': B });
  const s = snapshotOf(d);
  writeFileSync(join(d, '0002_b.sql'), B + 'delete from foundation.members;\n');
  const p = snapshotProblems(d, s);
  assert.equal(p.length, 1);
  assert.match(p[0], /0002_b\.sql changed while/);
});

test('a file that appeared or vanished after the snapshot: refused, naming it', () => {
  const d = dir({ '0001_a.sql': A, '0002_b.sql': B });
  const s = snapshotOf(d);
  writeFileSync(join(d, '0003_new.sql'), 'select 1;');
  rmSync(join(d, '0001_a.sql'));
  const p = snapshotProblems(d, s);
  assert.equal(p.length, 2);
  assert.ok(p.some((m) => /0003_new\.sql appeared/.test(m)), p.join('\n'));
  assert.ok(p.some((m) => /0001_a\.sql vanished/.test(m)), p.join('\n'));
});

test('fingerprints judged on a snapshot give the same answers as on the folder', () => {
  const d = dir({ '0001_a.sql': A, '0002_b.sql': B + '-- edited\n' });
  const ledger = [{ filename: '0001_a.sql', fingerprint: sha(A) }, { filename: '0002_b.sql', fingerprint: sha(B) }];
  assert.deepEqual(fingerprintProblemsIn(snapshotOf(d), d, ledger), fingerprintProblems(d, ledger));
  assert.equal(fingerprintProblems(d, ledger).length, 1);
});

// ---- after each file: still inside the runner's transaction, still the owner (Task 2 review, ruling 2) ----

test('after the file, the same transaction and the owner role: no problem', () => {
  const before = { role: 'palimpath_owner', tx: '2026-12-09 10:00:00.000001+00' };
  assert.equal(afterFileProblem(before, { ...before }, 'palimpath_owner'), null);
});

test("after the file, another transaction (a top-level end; or commit ended the runner's): refused", () => {
  const p = afterFileProblem({ role: 'palimpath_owner', tx: 't1' }, { role: 'palimpath_deploy', tx: 't2' }, 'palimpath_owner');
  assert.match(p ?? '', /ended the runner's transaction/);
  assert.match(afterFileProblem({ role: 'palimpath_owner', tx: 't1' }, { role: 'palimpath_owner', tx: 't2' }, 'palimpath_owner') ?? '', /ended the runner's transaction/);
});

test('after the file, another role in the same transaction: refused', () => {
  assert.match(afterFileProblem({ role: 'palimpath_owner', tx: 't1' }, { role: 'palimpath_deploy', tx: 't1' }, 'palimpath_owner') ?? '', /changed the role/);
});

test('before the file, the step-in itself must have worked', () => {
  assert.match(afterFileProblem({ role: 'palimpath_deploy', tx: 't1' }, { role: 'palimpath_deploy', tx: 't1' }, 'palimpath_owner') ?? '', /step into palimpath_owner/);
});

test('the check statement reads the role and the transaction id', () => {
  assert.equal(fileStepSql('palimpath', 'palimpath_ops.applied_migrations').check, 'select current_user as role, pg_current_xact_id()::text as tx');
});

// ---- review fix round 1 ----

// 2. The deploy login has no rights of its own: the ledger is read stepped into the owner, like every file.
test('the ledger is read stepped into the owner (deploy holds no rights of its own)', () => {
  const s = fileStepSql('palimpath', 'palimpath_ops.applied_migrations');
  assert.deepEqual(s.readLedger, [...s.enter, 'select filename, fingerprint from palimpath_ops.applied_migrations', 'commit']);
  assert.deepEqual(s.readLedger.slice(0, 2), ['begin', 'set local role palimpath_owner']);
});

// 1. A before-the-gate file was skipped by the gate, so it may never be applied by the runner: it must already
// be in the ledger. One manifest line with a new file's own fingerprint would otherwise bypass the gate.
test('a before-the-gate file already in the ledger: no problem', () => {
  assert.deepEqual(beforeTheGateProblems(['0001_a.sql', '0002_b.sql'], new Set(['0001_a.sql', '0002_b.sql', '0003_c.sql'])), []);
  assert.deepEqual(beforeTheGateProblems([], new Set()), []);
});

test('a before-the-gate file never applied here: refused, naming it', () => {
  const p = beforeTheGateProblems(['0001_a.sql', '0009_new.sql'], new Set(['0001_a.sql']));
  assert.equal(p.length, 1);
  assert.match(p[0], /0009_new\.sql/);
  assert.match(p[0], /listed as before the gate but never applied here: run it by hand via the master phrasebook, or remove it from the manifest/);
});

// 4. "The runner refuses before running anything" (Review Focus 2), pinned in order, with no database. Each test
// runs from an empty folder (no .env.local to load) and puts the environment and folder back afterwards.
async function inEmptyFolder(env: Record<string, string | undefined>, fn: () => Promise<void>) {
  const cwd = process.cwd(), saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  process.chdir(mkdtempSync(join(tmpdir(), 'tf-run-cwd-')));
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  try { await fn(); } finally {
    process.chdir(cwd);
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}
const PAL = { own: ['palimpath', 'palimpath_ops'], reads: ['foundation'] };
const UNSET = 'TF_RUN_TEST_NEVER_SET_URL';

test('the master address in MIGRATE_DATABASE_URL: refused before connecting', async () => {
  // An unreachable port: had it tried to connect, the error would be "couldn't reach", not the master account.
  await inEmptyFolder({ MIGRATE_DATABASE_URL: 'postgresql://postgres.abc:pw@127.0.0.1:1/postgres' }, async () => {
    const clean = dir({ '0001_a.sql': A });
    await assert.rejects(applyAppMigrations({ dir: clean, policy: PAL, owner: 'palimpath', ledger: 'palimpath_ops.applied_migrations' }), /the master account/);
  });
});

test("another owner's deploy address: refused before connecting", async () => {
  await inEmptyFolder({ MIGRATE_DATABASE_URL: 'postgresql://vehiclecomparo_deploy.abc:pw@127.0.0.1:1/postgres' }, async () => {
    await assert.rejects(applyAppMigrations({ dir: dir({ '0001_a.sql': A }), policy: PAL, owner: 'palimpath', ledger: 'palimpath_ops.applied_migrations' }), /another owner's/);
  });
});

test('a gate failure: refused before the address is even read', async () => {
  await inEmptyFolder({ [UNSET]: undefined }, async () => {
    const opts = { policy: PAL, owner: 'palimpath', ledger: 'palimpath_ops.applied_migrations', urlVar: UNSET };
    // Control: with a clean folder, the missing variable is what stops it (so the variable would be read)...
    await assert.rejects(applyAppMigrations({ ...opts, dir: dir({ '0001_a.sql': A }) }), new RegExp(`${UNSET} is empty`));
    // ...and with a failing file, the gate stops it first.
    const err = await applyAppMigrations({ ...opts, dir: dir({ '0001_a.sql': 'delete from foundation.members;' }) }).then(() => null, (e: Error) => e);
    assert.ok(err, 'expected a refusal');
    assert.match(err.message, /the gate refused/);
    assert.doesNotMatch(err.message, /is empty/);
  });
});

test('bad names: refused before the gate or the address', async () => {
  await inEmptyFolder({ [UNSET]: undefined }, async () => {
    await assert.rejects(applyAppMigrations({ dir: dir({ '0001_a.sql': 'delete from foundation.members;' }), policy: PAL, owner: 'pal;x', ledger: 'ops.applied_migrations', urlVar: UNSET }), /owner must be/);
  });
});

// ---- the address: only this owner's deploy login ----

const url = (user: string) => `postgresql://${user}:pw@db.example.com:5432/postgres`;

test("the master account's address is refused (pooler and direct spellings)", () => {
  assert.match(deployAddressProblem(url('postgres.abc'), 'palimpath_deploy') ?? '', /the master account/);
  assert.match(deployAddressProblem(url('postgres'), 'palimpath_deploy') ?? '', /the master account/);
  assert.match(deployAddressProblem(url('POSTGRES.abc'), 'palimpath_deploy') ?? '', /the master account/);
});

test("another owner's deploy login is refused", () => {
  assert.match(deployAddressProblem(url('vehiclecomparo_deploy.abc'), 'palimpath_deploy') ?? '', /another owner's/);
});

test("this owner's deploy login is accepted, with or without the project suffix", () => {
  assert.equal(deployAddressProblem(url('palimpath_deploy.abc'), 'palimpath_deploy'), null);
  assert.equal(deployAddressProblem(url('palimpath_deploy'), 'palimpath_deploy'), null);
  assert.equal(deployAddressProblem(url('palimpath_deploy.abc').replace('postgresql:', 'postgres:'), 'palimpath_deploy'), null);
});

test('any login that is not a deploy login is refused', () => {
  assert.match(deployAddressProblem(url('palimpath_owner.abc'), 'palimpath_deploy') ?? '', /not a deploy login/);
  assert.match(deployAddressProblem(url('authenticator.abc'), 'palimpath_deploy') ?? '', /not a deploy login/);
});

test('an address with no user, an unreadable one, or one that names its user twice is refused', () => {
  assert.match(deployAddressProblem('postgresql://example.invalid:5432/postgres', 'palimpath_deploy') ?? '', /names no user/);
  assert.match(deployAddressProblem('not an address', 'palimpath_deploy') ?? '', /isn't a database address/);
  assert.match(deployAddressProblem(url('palimpath_deploy.abc') + '?user=postgres', 'palimpath_deploy') ?? '', /user .* query/);
});

test('a refusal never repeats the address, its password, host or project suffix', () => {
  const secret = 'postgresql://postgres.projref:s3cret@db.projref.example.com:5432/postgres';
  const p = deployAddressProblem(secret, 'palimpath_deploy') ?? '';
  assert.ok(p.length > 0);
  for (const bit of ['projref', 's3cret', 'example', 'postgresql://']) assert.ok(!p.includes(bit), `${bit} leaked: ${p}`);
  const q = deployAddressProblem('nonsense://user:s3cret@@', 'palimpath_deploy') ?? '';
  assert.ok(q.length > 0 && !q.includes('s3cret'));
});

// ---- the names interpolated into SQL ----

test('owner and ledger must be plain lower-case names before they reach SQL', () => {
  assert.equal(appOptionsProblem({ owner: 'palimpath', ledger: 'palimpath_ops.applied_migrations' }), null);
  assert.equal(appOptionsProblem({ owner: 'vehiclecomparo', ledger: 'ops.applied_migrations' }), null);
  for (const owner of ['', 'Palimpath', '1pal', 'pal-impath', 'pal;drop', 'pal impath', 'postgres', '"pal"'])
    assert.match(appOptionsProblem({ owner, ledger: 'ops.applied_migrations' }) ?? '', /owner/, owner);
  for (const ledger of ['', 'applied_migrations', 'ops.', 'ops.applied_migrations.x', 'ops.applied migrations', 'ops."x"', 'Ops.x', 'ops.x;drop table y'])
    assert.match(appOptionsProblem({ owner: 'palimpath', ledger }) ?? '', /ledger/, ledger);
});

test("each file's transaction: step into the owner, empty search path, then record filename, fingerprint and who applied it", () => {
  const s = fileStepSql('palimpath', 'palimpath_ops.applied_migrations');
  assert.deepEqual(s.enter, ['begin', 'set local role palimpath_owner', "set local search_path = ''"]);
  assert.equal(s.expectedRole, 'palimpath_owner');
  assert.equal(s.record, 'insert into palimpath_ops.applied_migrations (filename, fingerprint, applied_by) values ($1, $2, $3)');
  assert.equal(s.appliedBy, 'palimpath_deploy');
  assert.throws(() => fileStepSql('pal;x', 'ops.applied_migrations'), /owner/);
});

test('--until is read from the command line the way VehicleComparo read it', () => {
  assert.equal(untilFromArgv(['node', 'x']), undefined);
  assert.equal(untilFromArgv(['node', 'x', '--until', '0017_c.sql']), '0017_c.sql');
  assert.equal(untilFromArgv(['node', 'x', '--until']), '');
});

test('the runner is exported from tekkster-foundation/db', () => {
  for (const name of ['applyAppMigrations', 'appMigrateCli', 'planMigrations', 'sha256Of', 'fingerprintProblems', 'deployAddressProblem'])
    assert.equal(typeof (db as Record<string, unknown>)[name], 'function', name);
});
