// One gate for every app (migration-safety design §5.4): fence(dir, policy). Each app passes its own policy;
// the foundation's fence is fence(dir, FOUNDATION_POLICY). Every rule applies to every owner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ADOPTED_PUBLIC, fence, FOUNDATION_POLICY, foundationFence, MASTER_OWNED_SCHEMAS, readBeforeTheGate, stripComments,
  type MigrationPolicy,
} from '../src/db/fence.ts';
import * as db from '../src/db/index.ts';

function dir(files: Record<string, string>): string {
  const d = mkdtempSync(join(tmpdir(), 'tf-fence-policy-'));
  for (const [f, body] of Object.entries(files)) writeFileSync(join(d, f), body);
  return d;
}
const PAL: MigrationPolicy = { own: ['palimpath', 'palimpath_ops'], reads: ['foundation'] };
const VC: MigrationPolicy = { own: [], ownsPublic: true, reads: ['foundation'] };
const failuresOf = (sql: string, policy: MigrationPolicy = PAL) => fence(dir({ '0001_a.sql': sql }), policy).failures;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

test('the public names and lists are exported, with the agreed values', () => {
  assert.deepEqual(ADOPTED_PUBLIC, ['check_one_owner', 'guard_members', 'transfer_ownership', 'is_member', 'can_administer', 'can_manage_admins']);
  assert.deepEqual(MASTER_OWNED_SCHEMAS, ['foundation_signin']);
  assert.deepEqual(FOUNDATION_POLICY.own, ['foundation']);
  assert.deepEqual(FOUNDATION_POLICY.reads, []);
  assert.deepEqual(FOUNDATION_POLICY.publicNames, [...db.PUBLIC_WRAPPERS, ...ADOPTED_PUBLIC]);
  for (const name of ['fence', 'FOUNDATION_POLICY', 'ADOPTED_PUBLIC', 'MASTER_OWNED_SCHEMAS', 'readBeforeTheGate', 'foundationFence'])
    assert.ok(name in db, `${name} is exported from tekkster-foundation/db`);
});

// The 9 Dec review's seven: each got past Palimpath's old schemaFence. Each is now exactly one failure, naming the target.
const SEVEN: [string, RegExp][] = [
  ['delete from foundation.members where true;', /foundation\.members/],
  ['truncate foundation.members;', /foundation\.members/],
  ['grant select on foundation.members to anon;', /foundation\.members/],
  ['create materialized view foundation.mv as select 1;', /foundation\.mv/],
  ['create extension pg_trgm;', /pg_trgm/],
  ['insert into foundation.members (id) values (gen_random_uuid());', /foundation\.members/],
  ["update foundation.members set role = 'owner';", /foundation\.members/],
];
for (const [sql, target] of SEVEN)
  test(`the review's seven: refuses ${sql}`, () => {
    const f = failuresOf(sql);
    assert.equal(f.length, 1, f.join('\n'));
    assert.match(f[0], target);
  });

// The new rules, for every owner.
const NEW_RULES: [string, string, RegExp][] = [
  ['create role', 'create role x;', /role/],
  ['alter role', 'alter role authenticated set search_path = public;', /authenticated/],
  ['role membership grant', 'grant palimpath_owner to anon;', /palimpath_owner/],
  ['set role', 'set role postgres;', /set role/],
  ['set local role', 'set local role postgres;', /set local role/],
  ['set role = (generic SET)', 'set role = postgres;', /set role/],
  ['reset role', 'reset role;', /reset role/],
  ['set session authorization', 'set session authorization postgres;', /session authorization/],
  ['set_config role', "select set_config('role', 'postgres', true);", /set_config/],
  ['security definer without an empty search path', 'create function palimpath.f() returns int language sql security definer as $$ select 1 $$;', /palimpath\.f/],
  ['security definer, the empty search path only inside its body', "create function palimpath.f() returns void language plpgsql security definer as $$ begin set search_path = ''; end $$;", /palimpath\.f/],
  ['alter function to security definer', 'alter function palimpath.f() security definer;', /palimpath\.f/],
  ['a change through a reads schema', 'create table palimpath.t (m uuid); alter table foundation.members add column x int;', /foundation\.members/],
  ['a master-owned schema', "create function foundation_signin.my_verified_email() returns text language sql set search_path = '' as $$ select '' $$;", /foundation_signin\.my_verified_email/],
  ['quoted, spaced names', 'delete from "foundation" . "members" where true;', /foundation\.members/],
  ['a block comment between words', 'DELETE/**/FROM foundation.members;', /foundation\.members/],
  ['a nested block comment', 'delete /* a /* b */ c */ from foundation.members;', /foundation\.members/],
  ['merge into', 'merge into foundation.members m using palimpath.t t on m.id = t.id when matched then delete;', /foundation\.members/],
  ['copy from', 'copy foundation.members (id) from stdin;', /foundation\.members/],
  ['comment on', "comment on table foundation.members is 'mine now';", /foundation\.members/],
  ['default privileges naming a second schema', 'alter default privileges in schema palimpath, foundation revoke all on tables from anon;', /default privileges/],
];
for (const [what, sql, target] of NEW_RULES)
  test(`new rule: refuses ${what}`, () => {
    const f = failuresOf(sql);
    assert.ok(f.length >= 1, `expected a failure for: ${sql}`);
    assert.ok(f.some((m) => target.test(m)), f.join('\n'));
  });

test('the new rules hold for the foundation too', () => {
  assert.ok(failuresOf('set role postgres;', FOUNDATION_POLICY).length >= 1);
  assert.ok(failuresOf('create role x;', FOUNDATION_POLICY).length >= 1);
  assert.ok(failuresOf('create function foundation.f() returns int language sql security definer as $$ select 1 $$;', FOUNDATION_POLICY).length >= 1);
  assert.ok(failuresOf("create function foundation_signin.f() returns int language sql set search_path = '' as $$ select 1 $$;", FOUNDATION_POLICY).length >= 1);
  const leaver = failuresOf("create function palimpath.f() returns trigger language plpgsql set search_path = '' as $$ begin delete from auth.users u where u.email = old.email; return null; end $$;", PAL);
  assert.ok(leaver.some((m) => /auth\.users/.test(m)), "the leaver's deletion is the foundation's exception only");
});

test('a master-owned schema stays outside even if a policy lists it as its own', () => {
  const f = failuresOf("create function foundation_signin.f() returns int language sql set search_path = '' as $$ select 1 $$;", { own: ['foundation', 'foundation_signin'], reads: [] });
  assert.ok(f.some((m) => /foundation_signin\.f/.test(m)), f.join('\n'));
});

// What an app's migration really does stays allowed.
const ALLOWED = [
  'create table palimpath.t (id uuid primary key, m uuid references foundation.members(id));',
  'create policy p on palimpath.t for select to authenticated using (foundation.is_member());',
  'grant select on palimpath.t to authenticated;',
  'alter default privileges in schema palimpath revoke execute on functions from public;',
  "create function palimpath.f() returns int language sql security definer set search_path = '' as $$ select 1 $$;",
  "create or replace function palimpath.g() returns trigger language plpgsql set search_path = '' as $$ begin update palimpath.t set role = 'x' where id = new.id; return new; end $$;",
  "insert into palimpath_ops.x (id) values (1) on conflict (id) do update set role = excluded.role;",
  "select '/* not a comment */'; create table palimpath.u (id int check (foundation.is_member()));",
];
for (const sql of ALLOWED)
  test(`allowed: ${sql}`, () => assert.deepEqual(failuresOf(sql), []));

// VehicleComparo until step 6: it lives in public, but never on the foundation's two lists.
test('ownsPublic: new public objects are allowed, the foundation\'s public names are not', () => {
  assert.deepEqual(failuresOf('create table public.vehicles2 (id int);', VC), []);
  assert.deepEqual(failuresOf("create or replace function public.can_edit_values() returns boolean language sql set search_path = '' as $$ select public.is_member() $$;", VC), []);
  const adopted = failuresOf("create or replace function public.guard_members() returns trigger language plpgsql set search_path = '' as $$ begin return new; end $$;", VC);
  assert.ok(adopted.length >= 1 && adopted.some((m) => /public\.guard_members/.test(m)), adopted.join('\n'));
  const wrapper = failuresOf('create or replace view public.members as select 1;', VC);
  assert.ok(wrapper.length >= 1 && wrapper.some((m) => /public\.members/.test(m)), wrapper.join('\n'));
  assert.ok(failuresOf('grant select on public.members to anon;', VC).length >= 1);
  assert.ok(failuresOf('drop view public.members;', VC).length >= 1);
  assert.ok(failuresOf('create trigger t before update on public.members for each row execute function public.f();', VC).length >= 1);
  assert.ok(failuresOf('revoke all on schema public from anon;', VC).length >= 1);
});
test('without ownsPublic, an app may not name public at all', () => {
  assert.ok(failuresOf('create table public.vehicles2 (id int);').length >= 1);
});

// Files applied before the gate existed: skipped while their bytes match the manifest, judged when they don't.
test('beforeTheGate: a listed file with its fingerprint is skipped; one changed byte and it is judged', () => {
  const body = 'drop table palimpath.old cascade;';
  const d = dir({ '0001_old.sql': body, '0002_new.sql': 'create table palimpath.t (id int);' });
  const skipped = fence(d, { ...PAL, beforeTheGate: [{ file: '0001_old.sql', sha256: sha256(body) }] });
  assert.deepEqual(skipped.failures, []);
  assert.deepEqual(skipped.skipped, ['0001_old.sql']);
  assert.equal(skipped.checked, 1);

  const changed = fence(d, { ...PAL, beforeTheGate: [{ file: '0001_old.sql', sha256: sha256(body + ' ') }] });
  assert.deepEqual(changed.skipped, []);
  assert.equal(changed.checked, 2);
  assert.ok(changed.failures.some((m) => /0001_old\.sql.*fingerprint no longer matches/.test(m)), changed.failures.join('\n'));
  assert.ok(changed.failures.some((m) => /0001_old\.sql.*cascade/.test(m)), changed.failures.join('\n'));
});
test('beforeTheGate: a manifest entry with no such file is a failure', () => {
  const r = fence(dir({ '0001_a.sql': 'create table palimpath.t (id int);' }), { ...PAL, beforeTheGate: [{ file: '0009_gone.sql', sha256: sha256('x') }] });
  assert.ok(r.failures.some((m) => /0009_gone\.sql/.test(m)), r.failures.join('\n'));
});
test('readBeforeTheGate: [] when absent; the entries when present; loud when malformed', () => {
  const d = dir({ 'good.json': JSON.stringify([{ file: '0001_a.sql', sha256: sha256('a') }]), 'bad.json': JSON.stringify([{ file: '0001_a.sql' }]) });
  assert.deepEqual(readBeforeTheGate(join(d, 'missing.json')), []);
  assert.deepEqual(readBeforeTheGate(join(d, 'good.json')), [{ file: '0001_a.sql', sha256: sha256('a') }]);
  assert.throws(() => readBeforeTheGate(join(d, 'bad.json')), /before-the-gate/);
});

test('block comments are stripped outside strings, and only there', () => {
  assert.equal(stripComments('a/* x */b'), 'a b');
  assert.equal(stripComments("select '/* kept */';"), "select '/* kept */';");
});

// Every fixture in test/fence.test.ts gives the same answer through either name.
const OLD_FIXTURES = [
  'create table foundation.x (id int);\ncreate or replace function foundation.f() returns int language sql set search_path = \'\' as $$ select 1 $$;',
  'create function public.oops() returns int language sql as $$ select 1 $$;',
  'create function foundation.f() returns int language sql set search_path = public as $$ select 1 $$;',
  'alter default privileges in schema public revoke all on tables from anon;',
  '-- create function public.oops() would be refused\ncreate table foundation.x (id int);',
  'create index foundation_i on public.vehicles (id);',
  'create function "public".oops() returns int language sql as $$ select 1 $$;',
  'grant select on auth.identities to authenticated;',
  'delete from auth.users;',
  'create extension pg_cron;',
  'drop table public.members cascade;',
  "select '--'; create function public.oops() returns int language sql as $$ select 1 $$;",
  'create function foundation.f() returns trigger language plpgsql as $$ begin delete from auth.users u where u.email = old.email; return null; end $$;',
  'do $$ begin delete from auth.users u where u.email = old.email; end $$;',
];
test('fence(dir, FOUNDATION_POLICY) gives exactly foundationFence(dir)', () => {
  for (const sql of OLD_FIXTURES) {
    const d = dir({ '0001_a.sql': sql });
    assert.deepEqual(fence(d, FOUNDATION_POLICY), foundationFence(d), sql);
  }
  const empty = dir({});
  assert.deepEqual(fence(empty, FOUNDATION_POLICY), foundationFence(empty));
});
