// One runner for every app (migration-safety design §5.5): the pure parts of applyAppMigrations. The database
// path is exercised on scratch later; every decision it makes lives here, where it can be tested.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appOptionsProblem, deployAddressProblem, fileStepSql, fingerprintProblems, planMigrations, sha256Of, untilFromArgv,
} from '../src/db/run.ts';
import * as db from '../src/db/index.ts';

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

test('ledger rows not fingerprinted yet: one problem, pointing at db:roles --fingerprint', () => {
  const d = dir({ '0001_a.sql': A, '0002_b.sql': B });
  const p = fingerprintProblems(d, [{ filename: '0001_a.sql', fingerprint: null }, { filename: '0002_b.sql', fingerprint: null }]);
  assert.equal(p.length, 1);
  assert.match(p[0], /not fingerprinted yet: run db:roles --fingerprint/);
  assert.match(p[0], /0001_a\.sql, 0002_b\.sql/);
});

test('only .sql files count (a manifest or note in the folder is not a migration)', () => {
  const d = dir({ '0001_a.sql': A, '0000_notes.md': 'hi', 'before-the-gate.json': '[]' });
  assert.deepEqual(fingerprintProblems(d, [{ filename: '0001_a.sql', fingerprint: sha(A) }]), []);
  rmSync(d, { recursive: true });
});

// ---- the address: only this owner's deploy login ----

const url = (user: string) => `postgresql://${user}:pw@example.invalid:5432/postgres`;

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
  const secret = 'postgresql://postgres.projref:s3cret@db.projref.example:5432/postgres';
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
