// access.ts (Ostiarch phase 1, Task 5): the declaration file an app keeps, the one question can(), and the check that
// the database holds what the file says. The database halves (the runner sending the declaration, the check on real
// tables) are the scratch block declareViaRunner. Made-up app names only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { accessProblems, BUILT_IN_CAPABILITIES, BUILT_IN_ROLES, can, declarationOf, type AppAccess } from '../src/access.ts';
import { checkDeclaration } from '../src/checks/declaration.ts';
import * as checks from '../src/checks/index.ts';
import { applyAppMigrations } from '../src/db/app-migrate.ts';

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

test('accessProblems: parts and settings must be empty (phase 2 and later)', () => {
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

type Names = { caps: string[]; roles: string[]; appThere?: boolean; readable?: boolean };
function dbOf(n: Names) {
  return { query: async (sql: string) => {
    if (/has_table_privilege/.test(sql)) return { rows: [{ ok: n.readable ?? true }] };
    if (/from foundation\.apps/.test(sql)) return { rows: [{ n: n.appThere === false ? 0 : 1 }] };
    if (/from foundation\.capabilities/.test(sql)) return { rows: n.caps.map((capability) => ({ capability })) };
    if (/from foundation\.roles/.test(sql)) return { rows: n.roles.map((role) => ({ role })) };
    throw new Error(`unexpected query: ${sql}`);
  } } as never;
}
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
