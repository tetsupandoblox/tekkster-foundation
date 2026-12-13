// access.ts (Ostiarch phase 1, Task 5): the declaration file an app keeps, the one question can(), and the check that
// the database holds what the file says. The database halves (the runner sending the declaration, the check on real
// tables) are the scratch block declareViaRunner. Made-up app names only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import type { SupabaseClient } from '@supabase/supabase-js';
import { accessProblems, BUILT_IN_CAPABILITIES, BUILT_IN_ROLES, can, declarationOf, type AppAccess } from '../src/access.ts';
import { checkDeclaration } from '../src/checks/declaration.ts';
import * as checks from '../src/checks/index.ts';
import { applyAppMigrations, declaredLine } from '../src/db/app-migrate.ts';

const good = (): AppAccess => ({
  app: 'palimpath',
  capabilities: [{ name: 'edit_values', label: 'Edit values', defaultRoles: ['member', 'admin'] }, { name: 'export_all', label: 'Export everything' }],
  roles: [{ name: 'scribe', label: 'Scribe', rank: 20 }],
});

test('accessProblems: a good file has none', () => {
  assert.deepEqual(accessProblems(good()), []);
  assert.deepEqual(accessProblems({ app: 'palimpath', capabilities: [], parts: [], settings: [] }), []);
});

test('accessProblems: the built-in capability and role names are refused', () => {
  for (const name of BUILT_IN_CAPABILITIES) {
    const a = good(); a.capabilities.push({ name, label: 'Mine' });
    assert.ok(accessProblems(a).some((p) => p.includes(`"${name}"`) && /built-in capability/.test(p)), name);
  }
  for (const name of BUILT_IN_ROLES) {
    const a = good(); a.roles = [{ name, label: 'Mine', rank: 5 }];
    assert.ok(accessProblems(a).some((p) => p.includes(`"${name}"`) && /built-in role/.test(p)), name);
  }
});

test('accessProblems: bad names (lower case, digits and _, starting with a letter) are refused, for apps, capabilities and roles', () => {
  for (const name of ['Edit', '1edit', 'edit-values', 'edit values', '', '_x']) {
    const a = good(); a.capabilities = [{ name, label: 'X' }];
    assert.ok(accessProblems(a).some((p) => /capability name/.test(p)), `capability "${name}"`);
    const b = good(); b.roles = [{ name, label: 'X', rank: 1 }];
    assert.ok(accessProblems(b).some((p) => /role name/.test(p)), `role "${name}"`);
    const c = good(); c.app = name;
    assert.ok(accessProblems(c).some((p) => /app name/.test(p)), `app "${name}"`);
  }
});

test('accessProblems: duplicates are refused, once each', () => {
  const a = good(); a.capabilities.push({ name: 'edit_values', label: 'Again' });
  assert.equal(accessProblems(a).filter((p) => /declared twice/.test(p) && p.includes('"edit_values"')).length, 1);
  const b = good(); b.roles!.push({ name: 'scribe', label: 'Again', rank: 21 });
  assert.equal(accessProblems(b).filter((p) => /declared twice/.test(p) && p.includes('"scribe"')).length, 1);
});

test('accessProblems: a rank must be a whole number below 100; labels may not be empty', () => {
  for (const rank of [100, 101, 5.5, Number.NaN]) {
    const a = good(); a.roles = [{ name: 'scribe', label: 'Scribe', rank }];
    assert.ok(accessProblems(a).some((p) => /rank/.test(p)), `rank ${rank}`);
  }
  const ok = good(); ok.roles = [{ name: 'scribe', label: 'Scribe', rank: 99 }];
  assert.deepEqual(accessProblems(ok), []);
  const a = good(); a.capabilities = [{ name: 'edit_values', label: '  ' }]; a.roles = [{ name: 'scribe', label: '', rank: 1 }];
  assert.equal(accessProblems(a).filter((p) => /label/.test(p)).length, 2);
});

test('accessProblems: defaultRoles may only be member or admin', () => {
  const a = good(); a.capabilities = [{ name: 'edit_values', label: 'X', defaultRoles: ['member', 'app_owner'] as never }];
  assert.ok(accessProblems(a).some((p) => /defaultRoles/.test(p) && p.includes('app_owner')));
});

test('accessProblems: parts and settings must be empty (parts come in phase 3, settings later)', () => {
  const a = good(); (a as { parts: unknown[] }).parts = [{ x: 1 }];
  assert.ok(accessProblems(a).some((p) => /parts/.test(p)));
  const b = good(); (b as { settings: unknown[] }).settings = [{ x: 1 }];
  assert.ok(accessProblems(b).some((p) => /settings/.test(p)));
});

test('declarationOf: only the names, in the shape declare() takes', () => {
  assert.deepEqual(declarationOf(good()), {
    capabilities: [{ name: 'edit_values', label: 'Edit values', defaultRoles: ['member', 'admin'] }, { name: 'export_all', label: 'Export everything' }],
    roles: [{ name: 'scribe', label: 'Scribe', rank: 20 }],
  });
  assert.deepEqual(declarationOf({ app: 'palimpath', capabilities: [] }), { capabilities: [], roles: [] });
});

// ---- can(): the one question; any trouble means no ----

type Call = { fn: string; args: unknown };
const clientOf = (reply: () => unknown, calls: Call[] = []) =>
  ({ rpc: async (fn: string, args: unknown) => { calls.push({ fn, args }); return reply(); } }) as unknown as SupabaseClient;

test('can(): asks the can doorway with the app and the capability, and answers true only for true', async () => {
  const calls: Call[] = [];
  assert.equal(await can(clientOf(() => ({ data: true, error: null }), calls), 'palimpath', 'edit_values'), true);
  assert.deepEqual(calls, [{ fn: 'can', args: { app: 'palimpath', capability: 'edit_values' } }]);
  assert.equal(await can(clientOf(() => ({ data: false, error: null })), 'palimpath', 'edit_values'), false);
});

test('can(): an RPC error is false, never an error', async () => {
  assert.equal(await can(clientOf(() => ({ data: true, error: { message: 'boom' } })), 'palimpath', 'use'), false);
  assert.equal(await can(clientOf(() => ({ data: null, error: { message: 'boom' } })), 'palimpath', 'use'), false);
});

test('can(): a thrown exception is false (a rejected call, a network failure)', async () => {
  assert.equal(await can(clientOf(() => { throw new Error('network down'); }), 'palimpath', 'use'), false);
  const rejecting = { rpc: () => Promise.reject(new Error('nope')) } as unknown as SupabaseClient;
  assert.equal(await can(rejecting, 'palimpath', 'use'), false);
  assert.equal(await can({} as SupabaseClient, 'palimpath', 'use'), false);
});

test('can(): a reply that is not exactly a boolean true is false', async () => {
  for (const data of [null, undefined, 'true', 1, {}, [true], 'yes']) assert.equal(await can(clientOf(() => ({ data, error: null })), 'palimpath', 'use'), false, String(data));
});

test('can(): never prints anything (no address or email can reach a log)', async () => {
  const seen: unknown[] = [];
  const orig = [console.log, console.error, console.warn];
  console.log = console.error = console.warn = (...a: unknown[]) => { seen.push(a); };
  try { await can(clientOf(() => ({ data: null, error: { message: 'jane@example.invalid' } })), 'a', 'b'); await can(clientOf(() => { throw new Error('x'); }), 'a', 'b'); }
  finally { [console.log, console.error, console.warn] = orig; }
  assert.deepEqual(seen, []);
});

// ---- checkDeclaration: the file and the database agree, both ways ----

type Names = {
  caps: string[]; roles: string[]; appThere?: boolean; readable?: boolean;
  seesApps?: boolean;      // false: the login can read the tables but forced row-level security hides every row
  failOn?: RegExp;         // a statement that throws (a database error with a code)
  probeFails?: boolean;
};
// A stand-in connection that also keeps the role the way Postgres does: set local role sets it, reset role and a
// rollback to the savepoint put it back. `log` is every statement, `role` the role now in force (null = the login's own).
function dbOf(n: Names) {
  const log: string[] = [];
  const state = { role: null as string | null };
  const db = { log, state, query: async (sql: string) => {
    log.push(sql);
    if (n.failOn?.test(sql)) throw Object.assign(new Error('boom from the database'), { code: '42501' });
    if (/^savepoint /.test(sql) || /^release savepoint /.test(sql)) return { rows: [] };
    if (/^set local role /.test(sql)) { state.role = sql.slice('set local role '.length); return { rows: [] }; }
    if (sql === 'reset role' || /^rollback to savepoint /.test(sql)) { state.role = null; return { rows: [] }; }
    if (/has_schema_privilege/.test(sql)) { if (n.probeFails) throw Object.assign(new Error('permission denied for schema foundation'), { code: '42501' }); return { rows: [{ there: 3, readable: n.readable ?? true }] }; }
    if (/from foundation\.apps/.test(sql)) return { rows: [{ f: n.seesApps === false ? 0 : 1, n: n.seesApps === false || n.appThere === false ? 0 : 1 }] };
    if (/from foundation\.capabilities/.test(sql)) return { rows: n.caps.map((capability) => ({ capability })) };
    if (/from foundation\.roles/.test(sql)) return { rows: n.roles.map((role) => ({ role })) };
    throw new Error(`unexpected query: ${sql}`);
  } };
  return db as unknown as pg.Client & { log: string[]; state: { role: string | null } };
}
// What 0007 seeds for an ordinary app: the four built-in capabilities every app has (manage_apps and manage_guest_list
// are the foundation app's only, so an app's rows never hold them).
const BUILT_CAPS = ['use', 'manage_people', 'manage_roles', 'read_log'], BUILT_ROLES = ['app_owner', 'admin', 'member'];

test('checkDeclaration: green when the file and the database hold the same names, with counts', async () => {
  const r = await checkDeclaration(dbOf({ caps: [...BUILT_CAPS, 'edit_values', 'export_all'], roles: [...BUILT_ROLES, 'scribe'] }), good());
  assert.equal(r.ok, true, r.lines.join('\n'));
  assert.ok(r.lines.every((l) => l.startsWith('✅')));
  assert.equal(r.lines.length, 3, r.lines.join('\n'));
  assert.ok(r.lines.some((l) => /every name in access\.ts is declared \(2 capabilities, 1 role\)/.test(l)), r.lines.join('\n'));
  assert.ok(r.lines.some((l) => /declares nothing access\.ts has dropped \(2 capabilities, 1 role of its own\)/.test(l)), r.lines.join('\n'));
});

test('checkDeclaration: in the file but not in the database is red, and says to run npm run db:migrate', async () => {
  const r = await checkDeclaration(dbOf({ caps: [...BUILT_CAPS, 'edit_values'], roles: BUILT_ROLES }), good());
  assert.equal(r.ok, false);
  assert.ok(r.lines.some((l) => l.startsWith('❌') && l.includes('"export_all"') && l.includes('run npm run db:migrate')), r.lines.join('\n'));
  assert.ok(r.lines.some((l) => l.startsWith('❌') && l.includes('"scribe"') && /role/.test(l) && l.includes('run npm run db:migrate')));
});

test('checkDeclaration: in the database but not in the file is red, and says removed from access.ts but still declared', async () => {
  const r = await checkDeclaration(dbOf({ caps: [...BUILT_CAPS, 'edit_values', 'export_all', 'old_cap'], roles: [...BUILT_ROLES, 'scribe', 'old_role'] }), good());
  assert.equal(r.ok, false);
  assert.ok(r.lines.some((l) => l.startsWith('❌') && l.includes('"old_cap"') && l.includes('removed from access.ts but still declared')), r.lines.join('\n'));
  assert.ok(r.lines.some((l) => l.startsWith('❌') && l.includes('"old_role"') && l.includes('removed from access.ts but still declared')));
  assert.ok(!r.lines.some((l) => l.includes('run npm run db:migrate')), 'only the one direction is red here');
});

test('checkDeclaration: built-in names in the database are not "extra"; an app the database does not list is red', async () => {
  const only = await checkDeclaration(dbOf({ caps: BUILT_CAPS, roles: BUILT_ROLES }), { app: 'palimpath', capabilities: [] });
  assert.equal(only.ok, true, only.lines.join('\n'));
  const none = await checkDeclaration(dbOf({ caps: [], roles: [], appThere: false }), good());
  assert.equal(none.ok, false);
  assert.ok(none.lines.some((l) => l.startsWith('❌') && /foundation\.apps/.test(l)));
});

// ---- checkDeclaration reads safely through any login (review I1) ----
const NAMES = { caps: [...BUILT_CAPS, 'edit_values', 'export_all'], roles: [...BUILT_ROLES, 'scribe'] };
const reds = (r: { lines: string[] }) => r.lines.filter((l) => l.startsWith('❌'));

test('checkDeclaration: a login that cannot read the tables steps into foundation_owner, reads, and steps out (green)', async () => {
  const db = dbOf({ ...NAMES, readable: false });
  const r = await checkDeclaration(db, good());
  assert.equal(r.ok, true, r.lines.join('\n'));
  assert.ok(r.lines.length >= 3 && r.lines.every((l) => l.startsWith('✅')));
  const at = (re: RegExp) => db.log.findIndex((q: string) => re.test(q));
  assert.ok(at(/^savepoint /) >= 0 && at(/^savepoint /) < at(/^set local role foundation_owner$/), db.log.join(' | '));
  assert.ok(at(/^set local role foundation_owner$/) < at(/from foundation\.capabilities/) && at(/from foundation\.capabilities/) < at(/^reset role$/));
  assert.equal(db.state.role, null, 'the role is back to the login\'s own');
});

test('checkDeclaration: a login that can read the tables does not step in at all', async () => {
  const db = dbOf({ ...NAMES, readable: true });
  const r = await checkDeclaration(db, good());
  assert.equal(r.ok, true, r.lines.join('\n'));
  assert.ok(!db.log.some((q: string) => /^(savepoint|release|rollback|set local role|reset role)/.test(q)), db.log.join(' | '));
});

test('checkDeclaration: an error while stepped in is ONE red line naming the cause, the role is put back, nothing throws', async () => {
  const db = dbOf({ ...NAMES, readable: false, failOn: /from foundation\.roles/ });
  const r = await checkDeclaration(db, good());
  assert.equal(r.ok, false);
  assert.equal(reds(r).length, 1, r.lines.join('\n'));
  assert.equal(r.lines.length, 1, 'no declaration line is judged from a half read');
  assert.match(reds(r)[0], /could not read the declaration tables/);
  assert.match(reds(r)[0], /boom from the database/);
  assert.ok(db.log.some((q: string) => /^rollback to savepoint /.test(q)));
  assert.equal(db.state.role, null, 'the role is back to the login\'s own after the error');
});

test('checkDeclaration: a login that cannot set role foundation_owner is ONE red line, not a throw', async () => {
  const db = dbOf({ ...NAMES, readable: false, failOn: /^set local role/ });
  const r = await checkDeclaration(db, good());
  assert.equal(r.ok, false);
  assert.equal(r.lines.length, 1, r.lines.join('\n'));
  assert.match(r.lines[0], /^❌ could not read the declaration tables/);
  assert.equal(db.state.role, null);
});

test('checkDeclaration: an error on the direct read (no step-in) is ONE red line too', async () => {
  const r = await checkDeclaration(dbOf({ ...NAMES, readable: true, failOn: /from foundation\.capabilities/ }), good());
  assert.equal(r.lines.length, 1, r.lines.join('\n'));
  assert.match(r.lines[0], /^❌ could not read the declaration tables/);
});

test('checkDeclaration: the privilege probe itself failing is ONE red line, not a throw', async () => {
  const r = await checkDeclaration(dbOf({ ...NAMES, probeFails: true }), good());
  assert.equal(r.lines.length, 1, r.lines.join('\n'));
  assert.match(r.lines[0], /^❌ could not read the declaration tables/);
});

test('checkDeclaration: forced row-level security that hides every row is ONE red line about security, never a false declaration red (either branch)', async () => {
  for (const readable of [true, false]) {
    const r = await checkDeclaration(dbOf({ ...NAMES, readable, seesApps: false }), good());
    assert.equal(r.ok, false);
    assert.equal(r.lines.length, 1, `readable=${readable}: ${r.lines.join('\n')}`);
    assert.match(r.lines[0], /^❌ cannot see foundation\.apps \(row-level security\)/);
    assert.ok(!/not a row|run npm run db:migrate|removed from access/.test(r.lines[0]));
  }
});

test('checkDeclaration: a file that breaks its own rules is red before the database is read', async () => {
  const bad = good(); bad.capabilities.push({ name: 'use', label: 'x' });
  let asked = 0;
  const db = { query: async () => { asked++; return { rows: [] }; } } as never;
  const r = await checkDeclaration(db, bad);
  assert.equal(r.ok, false);
  assert.ok(r.lines.some((l) => l.startsWith('❌') && /built-in capability/.test(l)));
  assert.equal(asked, 0);
});

test('checkDeclaration is exported from the checks, and ./access from the package', async () => {
  assert.equal(typeof (checks as Record<string, unknown>).checkDeclaration, 'function');
  const pkg = JSON.parse((await import('node:fs')).readFileSync('package.json', 'utf8'));
  assert.equal(pkg.exports['./access'], './src/access.ts');
});

// ---- the runner: access is checked before anything connects ----

const POLICY = { own: ['palimpath', 'palimpath_ops'], reads: ['foundation'] };
test('applyAppMigrations: an access file that breaks its rules, or names another app, is refused before the gate or any address', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tf-access-'));
  writeFileSync(join(dir, '0001_a.sql'), 'create table palimpath.a (id int);\n');
  const base = { dir, policy: POLICY, owner: 'palimpath', ledger: 'palimpath_ops.applied_migrations', urlVar: 'TF_ACCESS_UNSET_VAR' };
  const bad = good(); bad.capabilities.push({ name: 'use', label: 'x' });
  await assert.rejects(applyAppMigrations({ ...base, access: bad }), /access\.ts: .*built-in capability/);
  await assert.rejects(applyAppMigrations({ ...base, access: { ...good(), app: 'vehiclecomparo' } }), /access\.ts is for "vehiclecomparo".*"palimpath"/);
});

// ---- what the CLI says about the declaration (review M2) ----
test('declaredLine: says how many names were new and what the file holds, for new and for repeat runs', () => {
  const access: AppAccess = { app: 'palimpath', capabilities: [{ name: 'edit_places', label: 'E' }, { name: 'export_all', label: 'X' }], roles: [{ name: 'cartographer', label: 'C', rank: 30 }] };
  assert.equal(declaredLine(access, 3), '✅ declared         3 new for palimpath (2 capabilities, 1 role in access.ts), in the same transaction as the files');
  assert.match(declaredLine(access, 0), /nothing new for palimpath \(2 capabilities, 1 role in access\.ts\)/);
  assert.match(declaredLine({ app: 'palimpath', capabilities: [{ name: 'one', label: 'O' }] }, 1), /1 new for palimpath \(1 capability, 0 roles in access\.ts\)/);
});
