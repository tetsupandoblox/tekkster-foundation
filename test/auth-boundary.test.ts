// checkAuthStaysInFoundation (Ostiarch phase 1, Task 6): an app never asks the sign-in system who is asking. Its judged
// migrations and its code (app/, lib/, components/, proxy.ts) never name auth.uid(, auth.jwt(, auth.users,
// auth.identities or any other part of the auth schema, nor read the sign-in token's claims itself. scripts/ is test
// scaffolding and is not read; a migration applied before the gate is skipped while its bytes still match.
// Fixtures are made-up apps in a temporary folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkAuthStaysInFoundation } from '../src/checks/auth-boundary.ts';
import * as checks from '../src/checks/index.ts';

const CLEAN: Record<string, string> = {
  'supabase/migrations/0001_old.sql': 'create table palimpath.places (id int);\n',
  'supabase/migrations/0002_new.sql': "create table palimpath.notes (owner uuid);\ncreate policy mine on palimpath.notes using (foundation.can_use('palimpath'));\n",
  'app/page.tsx': "import { accessFor } from 'tekkster-foundation/member';\nexport default async function Page() { return null; }\n",
  'app/sign-out/route.ts': 'export async function POST(s: { auth: { signOut(): Promise<void> } }) { await s.auth.signOut(); }\n',
  'lib/x.ts': "export const q = (s: { auth: { getClaims(): unknown } }) => s.auth.getClaims();\n",
  'components/Nav.tsx': 'export function Nav() { return null; }\n',
  'proxy.ts': "export const config = { matcher: ['/'] };\n",
  'scripts/owner-attacks.ts': "export const attack = 'select auth.uid(); delete from auth.users';\n",
};
function app(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'tf-auth-boundary-'));
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); }
  return root;
}
const MIG = 'supabase/migrations';
const run = (files: Record<string, string>, beforeTheGate: { file: string; sha256?: string }[] = [{ file: '0001_old.sql' }]) => {
  const root = app(files);
  return checkAuthStaysInFoundation(root, { migrationsDir: join(root, MIG), beforeTheGate });
};
const reds = (r: { lines: string[] }) => r.lines.filter((l) => l.startsWith('❌'));
const greens = (r: { lines: string[] }) => r.lines.filter((l) => l.startsWith('✅'));

test('is exported from tekkster-foundation/checks', () => assert.equal(checks.checkAuthStaysInFoundation, checkAuthStaysInFoundation));

test('green for a clean app, with a positive count of files scanned (scripts/ not among them)', () => {
  const r = run(CLEAN);
  assert.equal(r.ok, true, r.lines.join('\n'));
  // 1 judged migration (0001 skipped), 5 code files: app/page.tsx, app/sign-out/route.ts, lib/x.ts, components/Nav.tsx, proxy.ts
  assert.ok(greens(r).some((l) => /6 files scanned/.test(l) && /1 migration/.test(l) && /5 code files/.test(l)), r.lines.join('\n'));
  assert.ok(greens(r).some((l) => /1 skipped as applied before the gate/.test(l)), r.lines.join('\n'));
});

test('supabase.auth.signOut() and getClaims() are the client, not the auth schema: green', () => {
  assert.equal(run(CLEAN).ok, true);
});

const PLANTS: [string, string, string][] = [
  ['auth.uid() in a judged migration', `${MIG}/0003_planted.sql`, 'create table palimpath.t (owner uuid);\ncreate policy mine on palimpath.t using (auth.uid() = owner);\n'],
  ['auth.jwt() in a judged migration', `${MIG}/0003_planted.sql`, "create function palimpath.f() returns jsonb language sql as $$ select auth.jwt() $$;\n"],
  ['auth.users in a judged migration', `${MIG}/0003_planted.sql`, 'create view palimpath.v as select id from auth.users;\n'],
  ['request.jwt.claims in a judged migration', `${MIG}/0003_planted.sql`, "create function palimpath.f() returns text language sql as $$ select current_setting('request.jwt.claims', true) $$;\n"],
  ['auth.uid() in lib/x.ts', 'lib/x.ts', "export const mine = 'select * from palimpath.notes where owner = auth.uid()';\n"],
  ['auth.jwt() in app/', 'app/api/route.ts', "export const q = 'select auth.jwt()';\n"],
  ['auth.users in components/', 'components/List.tsx', "export const q = `select email from auth.users`;\n"],
  ['auth.identities in proxy.ts', 'proxy.ts', "export const q = 'select 1 from auth.identities';\n"],
  ['capitals: AUTH.UID( in lib/', 'lib/x.ts', "export const q = 'select AUTH.UID()';\n"],
  ['a quoted schema: "auth".uid( in lib/', 'lib/x.ts', 'export const q = \'select "auth".uid()\';\n'],
  ['spaces: auth . uid ( in lib/', 'lib/x.ts', "export const q = 'select auth . uid ()';\n"],
  ['another part of the auth schema (auth.sessions) in lib/', 'lib/x.ts', "export const q = 'select count(*) from auth.sessions';\n"],
  ["supabase-js stepping into the auth schema: .schema('auth')", 'lib/x.ts', "export const q = (s: any) => s.schema('auth').from('users').select('*');\n"],
  ["supabase-js stepping into the auth schema: createClient db.schema", 'lib/x.ts', "export const c = (u: string, k: string) => createClient(u, k, { db: { schema: 'auth' } });\n"],
  ['createClient db.schema with spaces and a template string', 'lib/x.ts', 'export const c = (u: string, k: string) => createClient(u, k, { db: { schema : `auth` } });\n'],
  ["rpc('auth.uid') without a paren", 'lib/x.ts', "export const q = (s: any) => s.rpc('auth.uid');\n"],
  ['rpc( "auth.jwt" ) with spaces and double quotes', 'lib/x.ts', 'export const q = (s: any) => s.rpc( "auth.jwt" );\n'],
  ['set_config of the claims in a judged migration', `${MIG}/0003_planted.sql`, "select set_config('request.jwt.claims', '{}', true);\n"],
  ['set local request.jwt.claim.sub in a judged migration', `${MIG}/0003_planted.sql`, "set local request.jwt.claim.sub = 'x';\n"],
  ['a quoted set local "request.jwt.claims" in a judged migration', `${MIG}/0003_planted.sql`, 'SET LOCAL "REQUEST.JWT.CLAIMS" = \'{}\';\n'],
  ["the token's claims read directly in lib/", 'lib/x.ts', "export const q = \"select current_setting('request.jwt.claims', true)\";\n"],
];
for (const [what, file, body] of PLANTS)
  test(`red: ${what}, naming the file`, () => {
    const r = run({ ...CLEAN, [file]: body });
    assert.equal(r.ok, false, r.lines.join('\n'));
    const name = file.startsWith(MIG) ? file.slice(MIG.length + 1) : file;
    assert.ok(reds(r).some((l) => l.includes(name) && /ask the foundation \(can, can_use, my_member\)/.test(l)), r.lines.join('\n'));
  });

test('scripts/ may set the claims (test scaffolding): a planted set_config there stays green', () => {
  assert.equal(run({ ...CLEAN, 'scripts/as-jane.ts': "export const as = \"select set_config('request.jwt.claims', '{}', true)\";\n" }).ok, true);
});

test('a before-the-gate migration containing auth.uid() stays skipped', () => {
  const r = run({ ...CLEAN, [`${MIG}/0001_old.sql`]: 'create policy p on palimpath.places using (auth.uid() is not null);\n' });
  assert.equal(r.ok, true, r.lines.join('\n'));
});

test('a before-the-gate entry whose fingerprint no longer matches is read like any other file', () => {
  const body = 'create policy p on palimpath.places using (auth.uid() is not null);\n';
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');
  assert.equal(run({ ...CLEAN, [`${MIG}/0001_old.sql`]: body }, [{ file: '0001_old.sql', sha256: sha(body) }]).ok, true, 'matching fingerprint: skipped');
  const changed = run({ ...CLEAN, [`${MIG}/0001_old.sql`]: body }, [{ file: '0001_old.sql', sha256: sha('the bytes as they were') }]);
  assert.equal(changed.ok, false, changed.lines.join('\n'));
  assert.ok(reds(changed).some((l) => l.includes('0001_old.sql')));
});

test('scripts/ is not read: a planted auth.uid() there stays green', () => {
  assert.equal(run({ ...CLEAN, 'scripts/more.ts': "export const q = 'select auth.uid()';\n" }).ok, true);
});

test('a comment in a migration that names auth.uid() is not a use', () => {
  assert.equal(run({ ...CLEAN, [`${MIG}/0003_c.sql`]: '-- never auth.uid(): ask the foundation\ncreate table palimpath.c (a int);\n' }).ok, true);
});

test('nothing to scan is red (a check that saw nothing proves nothing)', () => {
  const root = app({});
  const r = checkAuthStaysInFoundation(root, { migrationsDir: join(root, MIG), beforeTheGate: [] });
  assert.equal(r.ok, false, r.lines.join('\n'));
});

test('a migrations folder that is not there is red, naming the folder', () => {
  const root = app({ 'app/page.tsx': 'export default 1;\n' });
  const r = checkAuthStaysInFoundation(root, { migrationsDir: join(root, 'supabase/migratoins'), beforeTheGate: [] });
  assert.equal(r.ok, false);
  assert.ok(reds(r).some((l) => /migratoins/.test(l)), r.lines.join('\n'));
});

test('node_modules and .next under app/ are not read', () => {
  assert.equal(run({ ...CLEAN, 'app/node_modules/x/index.js': "module.exports = 'select auth.uid()';\n", 'app/.next/a.js': "x='auth.users'\n" }).ok, true);
});
