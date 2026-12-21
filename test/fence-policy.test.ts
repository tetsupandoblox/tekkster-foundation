// One gate for every app (migration-safety design §5.4): fence(dir, policy). Each app passes its own policy;
// the foundation's fence is fence(dir, FOUNDATION_POLICY). Every rule applies to every owner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ADOPTED_PUBLIC, fence, FOUNDATION_POLICY, foundationFence, MASTER_OWNED_SCHEMAS, policyProblems, readBeforeTheGate, stripComments, SYSTEM_SCHEMAS, WRITE_DOORWAYS,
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
  assert.deepEqual(FOUNDATION_POLICY.reads, ['foundation_signin']);
  assert.deepEqual(SYSTEM_SCHEMAS, ['pg_catalog']);
  assert.deepEqual(FOUNDATION_POLICY.publicNames, [...db.PUBLIC_WRAPPERS, ...ADOPTED_PUBLIC]);
  for (const name of ['fence', 'FOUNDATION_POLICY', 'ADOPTED_PUBLIC', 'MASTER_OWNED_SCHEMAS', 'readBeforeTheGate', 'foundationFence', 'SYSTEM_SCHEMAS'])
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
  assert.ok(leaver.some((m) => /auth\.users/.test(m)), "no policy may delete from auth.users, not even in a leaver trigger");
});

test('a master-owned schema stays outside even if a policy lists it as its own (since M5: the policy itself is refused)', () => {
  const f = failuresOf("create function foundation_signin.f() returns int language sql set search_path = '' as $$ select 1 $$;", { own: ['foundation', 'foundation_signin'], reads: [] });
  assert.ok(f.some((m) => /own lists foundation_signin/.test(m)) && f.some((m) => /own lists foundation;/.test(m)), f.join('\n'));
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
// A manifest describes one folder: the folder that holds its files. There, a listed file that is gone is a failure.
// A folder holding none of its files is another folder (a test fixture, say), and is simply judged.
test('beforeTheGate: in the folder it describes, a manifest entry with no such file is a failure', () => {
  const body = 'create table palimpath.t (id int);';
  const r = fence(dir({ '0001_a.sql': body }), { ...PAL, beforeTheGate: [{ file: '0001_a.sql', sha256: sha256(body) }, { file: '0009_gone.sql', sha256: sha256('x') }] });
  assert.ok(r.failures.some((m) => /0009_gone\.sql/.test(m)), r.failures.join('\n'));
});
test('beforeTheGate: a folder holding none of the listed files is judged, with no manifest failure', () => {
  const r = fence(dir({ '0001_a.sql': 'create table palimpath.t (id int);' }), { ...PAL, beforeTheGate: [{ file: '0009_gone.sql', sha256: sha256('x') }] });
  assert.deepEqual(r.failures, []);
  assert.equal(r.checked, 1);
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

// Fix round 1 (task review): four bypasses, each reproduction now a hostile test; plus what a second adversarial
// pass found around the fixes (identifier $ signs, "" inside identifiers, U& strings and names, E-string bodies).
const HOSTILE_R1: [string, string][] = [
  // 1. A comment marker inside a $body$, a "quoted name" or an E'string' must not start a comment.
  ['-- inside a dollar body', 'select $$--$$; delete from foundation.members;'],
  ['-- inside a quoted name', 'create table palimpath."a--" (id int); delete from foundation.members;'],
  ['/* */ split across two quoted names', 'create table palimpath."/*" (id int); delete from foundation.members; create table palimpath."*/" (id int);'],
  ['an E-string with a backslash-escaped quote', "select E'\\' -- '; delete from foundation.members;"],
  ["an E-string where '' and \\' both escape", "select E'x''\\' -- '; delete from foundation.members;"],
  ['statistics named in a reads schema, on an own table', 'create statistics foundation.s on a, b from palimpath.t;'],
  ['-- after a "" escaped quote in a name', 'create table palimpath."a""--" (id int); delete from foundation.members;'],
  ['-- inside a U& string', "select U&'--'; delete from foundation.members;"],
  ['a $tag$ that is really part of a name', 'create table palimpath.x$a$ (id int); delete from foundation.members; create table palimpath.y$a$ (id int);'],
  ['nested dollar tags, different tags', 'select $a$ $b$ -- $a$; delete from foundation.members; select $b$ x $b$;'],
  ['a U& name', 'delete from U&"\\0066oundation".members;'],
  ['" on " inside a quoted policy name', 'create policy "x on palimpath" on foundation.members using (true);'],
  ['security definer after an E-string body holding a ;', "create function palimpath.f() returns void language sql as E'select 1 \\'; ' security definer;"],
  ['standard_conforming_strings off', 'set standard_conforming_strings = off;'],
  // 2. Statement forms that reached a reads schema.
  ['truncate, second name', 'truncate palimpath.t, foundation.members;'],
  ['drop table, second name', 'drop table palimpath.t, foundation.members;'],
  ['drop function list, second name after an argument list', 'drop function palimpath.f(int, text), foundation.g();'],
  ['create unlogged table', 'create unlogged table foundation.x (id int);'],
  ['create temp table', 'create temp table foundation.x (id int);'],
  ['create global temporary table', 'create global temporary table foundation.x (id int);'],
  ['create recursive view', 'create recursive view foundation.v (n) as select 1;'],
  ['create or replace trigger', 'create or replace trigger t before insert on foundation.members for each row execute function palimpath.f();'],
  ['create constraint trigger', 'create constraint trigger t after insert on foundation.members for each row execute function palimpath.f();'],
  ['an unnamed index', 'create index on foundation.members (id);'],
  ['create index concurrently if not exists', 'create unique index concurrently if not exists i on foundation.members (id);'],
  ['drop index', 'drop index foundation.members_pkey;'],
  ['drop index concurrently', 'drop index concurrently if exists foundation.members_pkey;'],
  ['alter index', 'alter index foundation.members_pkey rename to x;'],
  ['alter routine', 'alter routine foundation.f() owner to anon;'],
  ['create statistics', 'create statistics foundation.s on id, email from foundation.members;'],
  ['create statistics on a reads table', 'create statistics palimpath.s on id, email from foundation.members;'],
  ['create collation', "create collation foundation.c (locale = 'C');"],
  ['create operator class', 'create operator class foundation.c for type int using btree as operator 1 <;'],
  ['create text search configuration', 'create text search configuration foundation.c (copy = simple);'],
  ['create rule on a reads table', 'create rule r as on insert to foundation.members do instead nothing;'],
  ['create cast (global)', 'create cast (int as palimpath.d) with inout;'],
  ['create language (global)', 'create trusted language plx handler palimpath.h;'],
  ['drop owned', 'drop owned by anon;'],
  ['reassign owned', 'reassign owned by anon to palimpath_owner;'],
  ['alter system', "alter system set log_statement = 'none';"],
  ['select into a new table in a reads schema', 'select 1 as id into foundation.copy_of_members;'],
  ['select into unlogged table', 'select * into unlogged table foundation.x from palimpath.t;'],
  ['moving an own table into a reads schema', 'alter table palimpath.t set schema foundation;'],
  ['a partition of a reads table', 'create table palimpath.p partition of foundation.members for values in (1);'],
  ['inherits from a reads table', 'create table palimpath.c (x int) inherits (palimpath.t, foundation.members);'],
  ['alter table inherit a reads table', 'alter table palimpath.t inherit foundation.members;'],
  // 3. Generic SET spellings of role and session_authorization.
  ['set "role" =', 'set "role" = postgres;'],
  ['set session_authorization =', "set session_authorization = 'postgres';"],
  ['set local session_authorization', "set local session_authorization to 'postgres';"],
  ['set session "role"', 'set session "role" to postgres;'],
  ['reset "role"', 'reset "role";'],
  ['reset session_authorization', 'reset session_authorization;'],
  // 4. search_path: exactly '' and nothing after it.
  ["security definer with set search_path = '', public", "create function palimpath.f() returns int language sql security definer set search_path = '', public as $$ select 1 $$;"],
  ["set search_path = '', public", "set search_path = '', public;"],
  ["set search_path = '''' (a quote, not empty)", "set search_path = '''';"],
  ['set "search_path"', 'set "search_path" = public;'],
  ['set_config of search_path', "select set_config('search_path', 'public', false);"],
];
for (const [what, sql] of HOSTILE_R1)
  test(`review round 1, refused: ${what}`, () => assert.ok(failuresOf(sql).length >= 1, `expected a failure for: ${sql}`));

const ALLOWED_R1 = [
  'create unlogged table palimpath.x (id int);',
  'create index on palimpath.t (id);',
  'create unique index concurrently if not exists i on palimpath.t (id);',
  'create or replace trigger t before insert on palimpath.t for each row execute function palimpath.f();',
  'drop index palimpath.i;',
  'truncate palimpath.t, only palimpath_ops.u restart identity;',
  'drop table if exists palimpath.a, palimpath_ops.b;',
  'drop function palimpath.f(numeric(10,2), text), palimpath.g();',
  'alter table only palimpath.t add column x int;',
  'create rule r as on insert to palimpath.t do instead nothing;',
  'create statistics palimpath.s on a, b from palimpath.t;',
  'create table palimpath."odd ""name"" on foundation" (id int);',
  "select E'it\\'s fine';",
  'create function palimpath.f() returns int language sql set search_path = \'\' security definer as $f$ select $g$ x $g$::text::int $f$;',
  "update palimpath.t set \"role\" = 'x';",
  "create function palimpath.f() returns trigger language plpgsql set search_path = '' as $$ declare n int; begin select count(*) into n from palimpath.t; select 'x' into new.label; return new; end $$;",
  'select 1 as id into palimpath_ops.snapshot;',
  'alter table palimpath.t set schema palimpath_ops;',
  'create table palimpath.c (x int) inherits (palimpath.t);',
  "create function palimpath.f() returns int language sql set search_path = '' as $$ -- not: delete from foundation.members\n select 1 $$;",
  'create trigger t before truncate on palimpath.t for each statement execute function palimpath.f();',
  'create operator class palimpath.c for type int using btree as operator 1 <;',
];
for (const sql of ALLOWED_R1)
  test(`review round 1, allowed: ${sql}`, () => assert.deepEqual(failuresOf(sql), []));

// Fix round 2 (re-review): string-literal bodies, quoted or concatenated set_config, and statements that act
// on another owner's table without changing its rows.
const HOSTILE_R2: [string, string][] = [
  // A. A function or DO body written as a 'string' is refused outright: bodies are $tag$ only.
  ['a string body with a block comment', "create function palimpath.f() returns void language sql as 'delete/**/from foundation.members'; select palimpath.f();"],
  ['a string body with a line comment', "create function palimpath.f() returns void language sql as 'delete --x\n from foundation.members'; select palimpath.f();"],
  ['an E-string body with an escape', "create function palimpath.f() returns void language sql as E'delete\\x20from foundation.members';"],
  ['a U& string body', "create procedure palimpath.p() language sql as U&'select 1';"],
  ['a string DO body', "do 'begin delete/**/from foundation.members; end';"],
  ['a string DO body with a language first', "do language plpgsql E'begin null; end';"],
  ['a string body on a second line', "create or replace function palimpath.f() returns int language sql\nas\n'select 1';"],
  // B, C. set_config in any spelling, and only with a whole literal first argument.
  ['quoted set_config', "select pg_catalog.\"set_config\"('role', 'postgres', false);"],
  ['set_config with a concatenated role', "select set_config('rol' || 'e', 'postgres', false);"],
  ['set_config with a concatenated search_path', "select set_config('search_' || 'path', 'public', false);"],
  ['set_config with an E-string name', "select set_config(E'role', 'postgres', false);"],
  // D. Acting on another owner's table without changing its rows.
  ['refresh materialized view', 'refresh materialized view foundation.mv;'],
  ['refresh materialized view concurrently', 'refresh materialized view concurrently foundation.mv;'],
  ['lock table', 'lock table foundation.members in access exclusive mode;'],
  ['lock, second name, no "table"', 'lock palimpath.t, foundation.members;'],
  ['security label', "security label on table foundation.members is 'x';"],
  ['security label for a provider', "security label for selinux on column foundation.members.email is 'x';"],
  ['cluster', 'cluster foundation.members using members_pkey;'],
  ['reindex table', 'reindex table foundation.members;'],
  ['reindex (options) index concurrently', 'reindex (verbose) index concurrently foundation.members_pkey;'],
  ['reindex schema', 'reindex schema foundation;'],
  ['an update of a table quoted as "to"', 'update "to" set x = 1;'],
];
for (const [what, sql] of HOSTILE_R2)
  test(`review round 2, refused: ${what}`, () => assert.ok(failuresOf(sql).length >= 1, `expected a failure for: ${sql}`));

const ALLOWED_R2 = [
  "select pg_catalog.set_config('app.x', 'y', true);",
  'refresh materialized view concurrently palimpath.mv;',
  'lock table palimpath.t, palimpath_ops.u in share mode;',
  "security label on table palimpath.t is 'x';",
  'reindex table palimpath.t;',
  "select x.lock, y from palimpath.t x, palimpath.u y;",
  "create function palimpath.f(a text default 'x') returns text language sql set search_path = '' as $$ select cast(a as text) $$;",
  "insert into palimpath.t (id) values (1) on conflict do nothing;",
  'create policy p on palimpath.t for update to authenticated using (true) with check (true);',
  'create policy p on palimpath.t for update using (true);',
  'create policy p on palimpath.t for update with check (true);',
  'select t.lock from palimpath.t t;',
];
for (const sql of ALLOWED_R2)
  test(`review round 2, allowed: ${sql}`, () => assert.deepEqual(failuresOf(sql), []));

// Fix round 3: keyword case, cluster's other spellings, U&"…" names, and string contents that only look like SQL.
const HOSTILE_R3: [string, string][] = [
  ['AS in upper case, the whole statement upper case', "CREATE FUNCTION palimpath.f() RETURNS void LANGUAGE sql AS 'delete/**/from foundation.members';"],
  ['AS in upper case only', "create function palimpath.f() returns void language sql AS 'delete/**/from foundation.members';"],
  ['As E in mixed case', "create function palimpath.f() returns void language sql As E'delete\\x20from foundation.members';"],
  ['cluster (verbose) … using', 'cluster (verbose) foundation.members using members_pkey;'],
  ['cluster index on table (old spelling)', 'cluster members_pkey on foundation.members;'],
  ['a U&"…" function name', "select U&\"set\\005fconfig\"('role', 'postgres', false);"],
  ['a U&"…" schema name', 'select 1 from U&"foundatio\\006e".members;'],
  ['a u&"…" name in lower case', 'select 1 from u&"x";'],
];
for (const [what, sql] of HOSTILE_R3)
  test(`review round 3, refused: ${what}`, () => assert.ok(failuresOf(sql).length >= 1, `expected a failure for: ${sql}`));

const ALLOWED_R3 = [
  "insert into palimpath.t (a, b) values ('things to do ', 'x');",
  "create function palimpath.f(a text default 'known as ') returns text language sql set search_path = '' as $$ select a $$;",
  "select 'U&\"x\" is only text here';",
  'cluster palimpath.t using t_pkey;',
  'cluster t_pkey on palimpath.t;',
];
for (const sql of ALLOWED_R3)
  test(`review round 3, allowed: ${sql}`, () => assert.deepEqual(failuresOf(sql), []));

// Fix round 4: a DO block's language named as a 'string' (do language 'plpgsql' E'…'), and a U&"…" name written
// straight after a closing $tag$.
const HOSTILE_R4: [string, string][] = [
  ["do language 'plpgsql' E'…'", "do language 'plpgsql' E'begin delete\\x20from foundation.members; end';"],
  ["do language 'plpgsql' '…'", "do language 'plpgsql' 'begin delete from foundation.members; end';"],
  ["do language \"plpgsql\" '…'", "do language \"plpgsql\" 'begin delete from foundation.members; end';"],
  ["do '…' language plpgsql (language after the body)", "do 'begin delete from foundation.members; end' language plpgsql;"],
  ["do language 'plpgsql' $$ … $$ (a string in the header at all)", "do language 'plpgsql' $$ begin perform 1; end $$;"],
  ["do language U&'plpgsql' $$ … $$", "do language U&'plpgsql' $$ begin perform 1; end $$;"],
  ['U&"…" straight after a closing $$', 'select $$ $$U&"x";'],
  ['U&"…" straight after a closing $tag$', 'select $t$ $t$U&"foundatio\\006e".members;'],
];
for (const [what, sql] of HOSTILE_R4)
  test(`review round 4, refused: ${what}`, () => assert.ok(failuresOf(sql).length >= 1, `expected a failure for: ${sql}`));

const ALLOWED_R4 = [
  'do $$ begin perform 1; end $$;',
  'do language plpgsql $$ begin perform 1; end $$;',
  'do $$ begin perform 1; end $$ language plpgsql;',
  "insert into palimpath.t (id, note) values (1, 'a') on conflict (id) do update set note = 'b';",
  "insert into palimpath.t (id, note) values (1, 'a') on conflict do nothing;",
  'select a$u&"x" from palimpath.t;',
];
for (const sql of ALLOWED_R4)
  test(`review round 4, allowed: ${sql}`, () => assert.deepEqual(failuresOf(sql), []));

// Found while fixing round 4: a quoted language name, or a long gap before the body, must not hide a delete from
// auth.users in a DO block (refused for every policy, the foundation's too, since fix round 5 H).
const LEAVER_IN_DO = [
  'do language "plpgsql" $$ begin delete from auth.users where id = old.id; end $$;',
  'do language\n\n\n                                                plpgsql $$ begin delete from auth.users where id = old.id; end $$;',
];
for (const sql of LEAVER_IN_DO)
  test(`review round 4, refused for the foundation: the leaver's deletion in a DO block: ${sql.replace(/\s+/g, ' ')}`, () => {
    for (const recase of [(s: string) => s, (s: string) => s.toUpperCase(), titleCase])
      assert.ok(failuresOf(recase(sql), FOUNDATION_POLICY).length >= 1, `expected a failure for: ${recase(sql)}`);
  });

// Fix round 5. F: a DO statement is allowed in one shape only (a whitelist):
//   do [language <bare word | "quoted name">] $tag$ … $tag$ [language <bare word | "quoted name">] ;
// H: the leaver-deletion exception is gone; nothing outside the owner's schemas changes data, for any policy.
const HOSTILE_R5: [string, string][] = [
  ['do language $l$…$l$ with a string body (the reproduction)', "do language $l$plpgsql$l$ E'begin delete\\x20from foundation.members; end';"],
  ['do language $l$…$l$ before a $$ body', 'do language $l$plpgsql$l$ $$ begin perform 1; end $$;'],
  ['do $$ … $$ language $l$…$l$', 'do $$ begin perform 1; end $$ language $l$plpgsql$l$;'],
  ['do with two bodies', 'do $$ begin perform 1; end $$ $x$ begin perform 1; end $x$;'],
  ['do $$ … $$ with a string after it', "do $$ begin perform 1; end $$ 'x';"],
  ['do with language twice', 'do language plpgsql $$ begin perform 1; end $$ language plpgsql;'],
  ['do with no body', 'do language plpgsql;'],
];
for (const [what, sql] of HOSTILE_R5)
  test(`review round 5, refused: ${what}`, () => assert.ok(failuresOf(sql).length >= 1, `expected a failure for: ${sql}`));

const ALLOWED_R5 = [
  'do $x$ begin perform 1; end $x$;',
  'do language "plpgsql" $$ begin perform 1; end $$;',
  'do\n  language plpgsql\n  $$ begin perform 1; end $$\n;',
  'do /* note */ $$ begin perform 1; end $$;',
  'create rule r as on insert to palimpath.t do instead nothing;',
  'create rule r as on update to palimpath.t do also (select 1);',
  'select 1 as "do";',
];
for (const sql of ALLOWED_R5)
  test(`review round 5, allowed: ${sql}`, () => assert.deepEqual(failuresOf(sql), []));

// Fix round 6 (Task 2's review): the runner owns the transaction. A migration that commits, rolls back or opens
// its own would split the runner's one-file-one-transaction bracket (and leave the role step-in behind).
// Bare begin / end; stay allowed (plpgsql bodies use them); the runner's after-file check catches a top-level end;.
// A procedure whose body commits is refused too (none exist; recorded in the Task 2 report).
const HOSTILE_R6: [string, string][] = [
  ['commit', 'create table palimpath.a (id int); commit; delete from foundation.members;'],
  ['commit work', 'commit work;'],
  ['commit transaction', 'commit transaction;'],
  ['commit and chain', 'commit and chain;'],
  ['commit prepared', "commit prepared 'x';"],
  ['rollback', 'rollback;'],
  ['rollback to savepoint', 'savepoint s; create table palimpath.a (id int); rollback to savepoint s;'],
  ['rollback to (short)', 'rollback to s;'],
  ['rollback prepared', "rollback prepared 'x';"],
  ['abort', 'abort;'],
  ['start transaction', 'start transaction;'],
  ['begin transaction', 'begin transaction;'],
  ['begin work', 'begin work;'],
  ['begin isolation level', 'begin isolation level serializable;'],
  ['begin read write', 'begin read write;'],
  ['begin not deferrable', 'begin not deferrable;'],
  ['end transaction', 'end transaction;'],
  ['end work', 'end work;'],
  ['savepoint', 'savepoint s;'],
  ['release savepoint', 'release savepoint s;'],
  ['release (short)', 'release s;'],
  ['prepare transaction', "prepare transaction 'x';"],
  ['commit inside a DO block', 'do $$ begin commit; end $$;'],
  ['commit inside a procedure body', "create procedure palimpath.p() language plpgsql set search_path = '' as $$ begin commit; end $$;"],
  ['rollback after an exception handler', 'do $$ begin perform 1; exception when others then rollback; end $$;'],
  ['commit after a comment', 'create table palimpath.a (id int);/* x */commit;'],
  ['commit on its own line, odd spacing', 'create table palimpath.a (id int)\n;\n\tcommit\n;'],
  // Task 2 review, fix round 1: a top-level end; (outside every $…$ body, "end" as a statement's first word).
  ['a top-level end; (the reviewer\'s probe)', 'create table palimpath.a (id int); end; create table palimpath.b (id int);'],
  ['a top-level end at the very start', 'end; create table palimpath.b (id int);'],
  ['a top-level end, odd spacing', 'create table palimpath.a (id int)\n;\n\t end \n;'],
  ['a top-level end after a comment', 'create table palimpath.a (id int); /* x */ end;'],
  ['a top-level end and chain', 'create table palimpath.a (id int); end and chain;'],
  ['a top-level end after a $$ body', 'do $$ begin perform 1; end $$; end;'],
  ['a top-level end with no semicolon, last in the file', 'create table palimpath.a (id int); end'],
];
for (const [what, sql] of HOSTILE_R6)
  test(`review round 6, refused (transaction control): ${what}`, () =>
    assert.ok(failuresOf(sql).some((m) => /transaction/.test(m)), `expected a transaction-control failure for: ${sql}\n${failuresOf(sql).join('\n')}`));

const ALLOWED_R6 = [
  'do $$ begin perform 1; end $$;',
  'do $$ begin perform 1; exception when others then raise notice $m$x$m$; end $$;',
  "create function palimpath.f() returns int language plpgsql set search_path = '' as $$ begin if true then return 1; end if; return 0; end $$;",
  'do $$ begin loop exit; end loop; end $$;',
  "select 'commit; rollback; abort; savepoint s;';",
  '-- commit; rollback;\nselect 1;',
  '/* begin transaction; end work; */ select 1;',
  'create table palimpath.t ("commit" int, "release" text, "abort" bool, "savepoint" int);',
  'create table palimpath.c (id int, commit_note text, released_at timestamptz, rollback_reason text);',
  'select t.commit, t.release from palimpath.t t;',
  // end inside a statement, or inside a $…$ body, is not a top-level end.
  'select case when true then 1 else 0 end;',
  'select case when true then 1 else 0 end as x;\nselect 2;',
  'create table palimpath.t (id int, "end" int, end_date date);',
  "create function palimpath.f() returns int language plpgsql set search_path = '' as $f$\nbegin\n  case when true then return 1; end case;\nend;\n$f$;",
];
for (const sql of ALLOWED_R6)
  test(`review round 6, allowed: ${sql.slice(0, 90)}`, () => assert.deepEqual(failuresOf(sql), []));

test("review round 6: a temp table's on commit is a clause, not transaction control (refused for its name, not for that)", () => {
  const f = failuresOf('create temp table palimpath_x (id int) on commit drop;');
  assert.ok(f.length >= 1, 'a temp table is still refused');
  assert.ok(!f.some((m) => /owns the transaction/.test(m)), f.join('\n'));
});

// H: the three ways the old exception could be borrowed, and the trigger it was made for: all refused now.
const LEAVER_BORROWED = [
  'do language $l$plpgsql$l$ $$ begin delete from auth.users where id = old.id; end $$;',
  'do $x$ begin execute $$ delete from auth.users where id = old.id $$; end $x$;',
  "create function foundation.f() returns void language sql set search_path = '' as $$ delete from auth.users old where old.id is not null $$; select foundation.f();",
  "create function foundation.f() returns trigger language plpgsql set search_path = '' as $$ begin delete from auth.users u where u.email = old.email; return null; end $$;",
  "create function foundation.f() returns trigger language plpgsql set search_path = '' as $$ begin delete from auth.identities i where i.user_id = old.id; return null; end $$;",
];
for (const sql of LEAVER_BORROWED)
  test(`review round 5, refused for the foundation: ${sql.slice(0, 90)}`, () => {
    for (const recase of [(s: string) => s, (s: string) => s.toUpperCase(), titleCase])
      assert.ok(failuresOf(recase(sql), FOUNDATION_POLICY).length >= 1, `expected a failure for: ${recase(sql)}`);
  });

// The foundation's own 0001–0005 were applied before the gate: a committed manifest lists them, they are skipped
// while their bytes match, and one changed byte gets a file judged (and refused, for its sign-in deletions).
test("the foundation's real folder: 0 failures, 0001–0005 skipped by the committed manifest", async () => {
  const { FOUNDATION_DIR } = await import('../src/db/connect.ts');
  const listed = readBeforeTheGate(join(FOUNDATION_DIR, 'before-the-gate.json')).map((e) => e.file);
  assert.deepEqual(listed, ['0001_identity.sql', '0002_server_reach_and_anon.sql', '0003_former_guests.sql',
    '0004_private_guest_list.sql', '0005_member_id_fixed_precise_leaving.sql']);
  assert.deepEqual(FOUNDATION_POLICY.beforeTheGate, readBeforeTheGate(join(FOUNDATION_DIR, 'before-the-gate.json')));
  const r = fence(FOUNDATION_DIR, FOUNDATION_POLICY);
  assert.deepEqual(r.failures, []);
  assert.deepEqual(r.skipped, listed);
  assert.equal(r.checked, readdirSync(FOUNDATION_DIR).filter((f) => f.endsWith('.sql')).length - 5);
});
test("the foundation's real folder: one changed byte in 0005 and it is judged and refused", async () => {
  const { FOUNDATION_DIR } = await import('../src/db/connect.ts');
  const d = mkdtempSync(join(tmpdir(), 'tf-fence-real-'));
  cpSync(FOUNDATION_DIR, d, { recursive: true });
  const f = join(d, '0005_member_id_fixed_precise_leaving.sql');
  writeFileSync(f, readFileSync(f, 'utf8') + ' ');
  const r = foundationFence(d);
  assert.ok(r.failures.some((m) => /^0005_.*fingerprint no longer matches/.test(m)), r.failures.join('\n'));
  assert.ok(r.failures.some((m) => /^0005_.*changes data in auth\./.test(m)), r.failures.join('\n'));
  assert.ok(r.failures.every((m) => m.startsWith('0005_')), r.failures.join('\n'));
});

// Task 11 fix round 1: SQL built or run from a string (the login proof's extension hole: on Supabase a privileged
// extension statement is not refused by the database, so the gate must not let SQL it can't read reach it).
// Rule 14: every EXECUTE is refused, literal or not (only "grant/revoke execute on" and a trigger's "execute
// function/procedure" are not EXECUTE). Rule 15: the functions that run a query given as text. Rule 16: function
// and DO languages other than sql and plpgsql (a plv8 or plpython body runs SQL strings the gate never reads).
const HOSTILE_DYNAMIC: [string, string, RegExp][] = [
  ["the login proof's execute format('%s %s %s', …)", "do $a$ begin execute format('%s %s %s','create','extension','dblink'); end $a$;", /execute/i],
  ['execute of a concatenation, in a function body', "create function palimpath.f() returns void language plpgsql set search_path = '' as $$ begin execute 'drop ' || 'extension pgcrypto'; end $$;", /execute/i],
  ['execute of a variable', "do $$ declare s text := 'drop extension pgcrypto'; begin execute s; end $$;", /execute/i],
  ['execute of one plain literal (refused outright: it could be written straight in the body)', "do $$ begin execute 'select 1'; end $$;", /execute/i],
  ['execute of a dollar-quoted literal', 'do $o$ begin execute $q$select 1$q$; end $o$;', /execute/i],
  ['execute with a comment for a space', "do $$ begin EXECUTE/**/format('x'); end $$;", /execute/i],
  ['execute … into', "do $$ declare n int; begin execute 'select 1' into n; end $$;", /execute/i],
  ['return query execute', "create function palimpath.f() returns setof int language plpgsql set search_path = '' as $$ begin return query execute 'select 1'; end $$;", /execute/i],
  ['open a cursor for execute', "do $$ declare c refcursor; begin open c for execute 'select 1'; end $$;", /execute/i],
  ['a prepared statement run by SQL EXECUTE', 'prepare p as select 1; execute p;', /execute/i],
  ['query_to_xml', "select query_to_xml('select 1', true, false, '');", /query_to_xml/],
  ['pg_catalog.query_to_xml, spaced and quoted', "select pg_catalog . \"query_to_xml\" ('select 1', true, false, '');", /query_to_xml/],
  ['query_to_xmlschema', "select query_to_xmlschema('select 1', true, false, '');", /query_to_xmlschema/],
  ['query_to_xml_and_xmlschema', "select query_to_xml_and_xmlschema('select 1', true, false, '');", /query_to_xml_and_xmlschema/],
  ['cursor_to_xml', "select cursor_to_xml('c', 1, true, false, '');", /cursor_to_xml/],
  ['cursor_to_xmlschema', "select cursor_to_xmlschema('c', true, false, '');", /cursor_to_xmlschema/],
  ['table_to_xml (reads a table named in a string)', "select table_to_xml('foundation.members', true, false, '');", /table_to_xml/],
  ['schema_to_xml', "select schema_to_xml('foundation', true, false, '');", /schema_to_xml/],
  ['database_to_xml', "select database_to_xml(true, false, '');", /database_to_xml/],
  ['ts_stat (runs its query argument)', "select * from ts_stat('select 1');", /ts_stat/],
  ['ts_rewrite with a query argument', "select ts_rewrite('a'::tsquery, 'select 1');", /ts_rewrite/],
  ['dblink_exec', "select dblink_exec('dbname=postgres', 'create extension hstore');", /dblink_exec/],
  ['dblink in a body', "create function palimpath.f() returns void language plpgsql set search_path = '' as $$ begin perform dblink('x', 'select 1'); end $$;", /dblink/],
  ['query_to_xml inside a DO block', "do $$ begin perform query_to_xml(format('%s %s', 'drop extension', 'pgcrypto'), true, false, ''); end $$;", /query_to_xml/],
  ['a plv8 function', "create function palimpath.f() returns void language plv8 as $$ plv8.execute('drop extension pgcrypto') $$;", /language plv8/],
  ['a plpython DO block', "do language plpython3u $$ plpy.execute('select 1') $$;", /language plpython3u/],
  ['a quoted language name', "create function palimpath.f() returns int language \"plv8\" as $$ return 1 $$;", /language plv8/],
  ['a language name in a string', "create function palimpath.f() returns int language 'plv8' as $$ return 1 $$;", /language plv8/],
  ['a language name in a dollar string', 'do language $l$plperlu$l$ $$ 1 $$;', /language plperlu/],
];
for (const [what, sql, why] of HOSTILE_DYNAMIC)
  test(`dynamic SQL, refused: ${what}`, () => {
    const f = failuresOf(sql);
    assert.ok(f.some((m) => why.test(m)), `expected a failure matching ${why} for: ${sql}\n${f.join('\n')}`);
  });

const ALLOWED_DYNAMIC = [
  'grant execute on function palimpath.f() to authenticated;',
  'revoke execute on function palimpath.f() from public;',
  'revoke grant option for execute on function palimpath.f() from authenticated;',
  'alter default privileges in schema palimpath revoke execute on functions from public;',
  'create trigger t before insert on palimpath.t for each row execute function palimpath.f();',
  'create trigger t before insert on palimpath.t for each row EXECUTE PROCEDURE palimpath.f();',
  'create table palimpath.t (id int, executed_at timestamptz, execute_count int, "execute" int, xml_note text);',
  "comment on table palimpath.t is 'we never execute query_to_xml, dblink or ts_stat here';",
  "-- execute format('drop extension x'); query_to_xml('x')\nselect 1;",
  "create function palimpath.f() returns int language sql set search_path = '' as $$ select 1 $$;",
  "create function palimpath.g() returns int LANGUAGE PLPGSQL set search_path = '' as $$ begin return 1; end $$;",
  'do language "plpgsql" $$ begin perform 1; end $$;',
  "select pg_catalog.to_tsvector('simple', 'execute this');",
];
for (const sql of ALLOWED_DYNAMIC)
  test(`dynamic SQL, allowed: ${sql.slice(0, 90)}`, () => assert.deepEqual(failuresOf(sql), []));

// Keywords are case-blind in Postgres, so every hostile statement above stays refused in upper case and in Title
// Case. (Names and strings change case too: the gate judges names case-blind, so they stay hostile.)
const titleCase = (sql: string) => sql.replace(/[A-Za-z]+/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
const EVERY_HOSTILE: string[] = [
  ...SEVEN.map(([sql]) => sql), ...NEW_RULES.map(([, sql]) => sql),
  ...HOSTILE_R1.map(([, sql]) => sql), ...HOSTILE_R2.map(([, sql]) => sql), ...HOSTILE_R3.map(([, sql]) => sql),
  ...HOSTILE_R4.map(([, sql]) => sql), ...HOSTILE_R5.map(([, sql]) => sql), ...HOSTILE_R6.map(([, sql]) => sql),
  ...HOSTILE_DYNAMIC.map(([, sql]) => sql),
];
for (const [label, recase] of [['UPPER CASE', (s: string) => s.toUpperCase()], ['Title Case', titleCase]] as const)
  test(`every hostile statement is still refused in ${label}`, () => {
    const passed = EVERY_HOSTILE.map(recase).filter((sql) => failuresOf(sql).length === 0);
    assert.equal(EVERY_HOSTILE.length > 100, true, `saw ${EVERY_HOSTILE.length} hostile statements`);
    assert.deepEqual(passed, []);
  });

// Task 10 fix round 1 (I1): reads is enforced. A judged migration may name a schema-qualified object only if the
// schema is its own, one it reads, or a system schema (SYSTEM_SCHEMAS). Each case below was allowed before: the
// review's four (an FK, a body's call, insert … select, a view over ops.*) and every other place a schema can be
// named. Each is refused with a reason naming the schema.
const UNDECLARED: [string, string, RegExp][] = [
  ['a foreign key to an undeclared app schema', 'create table palimpath.t (id uuid references vehiclecomparo_x.t(id));', /vehiclecomparo_x\.t.*schema vehiclecomparo_x/],
  ['a foreign key to auth.users', 'create table palimpath.t (id uuid references auth.users(id));', /auth\.users.*schema auth/],
  ['a table-level foreign key with no column list', 'create table palimpath.t (id uuid, foreign key (id) references auth.users);', /auth\.users/],
  ['a function body calling into an undeclared schema', "create function palimpath.f() returns int language plpgsql set search_path = '' as $fn$ begin return vehiclecomparo_x.g(); end $fn$;", /vehiclecomparo_x\.g/],
  ['insert … select from an undeclared schema', 'insert into palimpath.t select * from vehiclecomparo_x.t;', /vehiclecomparo_x\.t/],
  ['a view over ops.*', 'create view palimpath.v as select * from ops.secret;', /ops\.secret.*schema ops/],
  ['a join', 'create view palimpath.v as select 1 from palimpath.t a join auth.users u on u.id = a.id;', /auth\.users/],
  ['the second item of a from list', 'create view palimpath.v as select 1 from palimpath.t a, auth.users u;', /auth\.users/],
  ['a from-list item after an alias with as',  'create table palimpath.t (auth int); create view palimpath.v as select 1 from palimpath.t as a, auth.users;', /auth\.users/],
  ['a from-list item after a join condition', 'create table palimpath.t (auth int); create view palimpath.v as select 1 from palimpath.t a join palimpath.u b on a.id = b.id, auth.users;', /auth\.users/],
  ['a from-list item even when the schema name is also a column', 'create table palimpath.t (auth int); create view palimpath.v as select 1 from palimpath.t, auth.users;', /auth\.users/],
  ['a subquery inside a policy', 'create policy p on palimpath.t for select using (exists (select 1 from auth.users u where u.id = palimpath.t.id));', /auth\.users/],
  ['a column type', 'create table palimpath.t (f auth.factor_type);', /auth\.factor_type/],
  ['a cast with ::', 'create view palimpath.v as select null::auth.factor_type as f;', /auth\.factor_type/],
  ['a cast with cast( … as …)', 'create view palimpath.v as select cast(null as auth.factor_type) as f;', /auth\.factor_type/],
  ['a %rowtype variable', "create function palimpath.f() returns void language plpgsql set search_path = '' as $$ declare r auth.users%rowtype; begin null; end $$;", /auth\.users/],
  ['a trigger calling another schema\'s function', 'create trigger t before insert on palimpath.t for each row execute function ops.f();', /ops\.f/],
  ['a three-part column name', 'create view palimpath.v as select auth.users.email from palimpath.t;', /auth\.users/],
  ['the table command', 'create view palimpath.v as table auth.users;', /auth\.users/],
  ['merge … using', 'merge into palimpath.t m using auth.users u on m.id = u.id when matched then do nothing;', /auth\.users/],
  ['a returns type', "create function palimpath.f() returns setof auth.users language sql set search_path = '' as $$ select 1 $$;", /auth\.users/],
  ['quoted, spaced names', 'create view palimpath.v as select * from "auth" . "users";', /auth\.users/],
  ['a block comment around the dot', 'create view palimpath.v as select * from auth/**/./**/users;', /auth\.users/],
  ['a name inside a string cast to regclass', "create view palimpath.v as select 'auth.users'::regclass as r;", /auth\.users/],
  ['a sequence named in nextval', "create table palimpath.t (id bigint default nextval('ops.seq'));", /ops\.seq/],
  ['a name inside a string, in cast( … as regclass)', "create view palimpath.v as select cast('auth.users' as regclass) as r;", /auth\.users/],
  ['a name inside a string, in cast( … as pg_catalog.regproc)', "create view palimpath.v as select cast('ops.f' as pg_catalog.regproc) as r;", /ops\.f/],
  ['a name inside a string, in cast( … as regtype), spaced and quoted', "create view palimpath.v as select CAST ( '\"auth\" . \"factor_type\"' AS \"regtype\" ) as r;", /auth\.factor_type/],
  ['a typed literal: regclass \'x.y\'', "create view palimpath.v as select regclass 'auth.users' as r;", /auth\.users/],
  ['a typed literal: pg_catalog.regprocedure \'x.y()\'', "create view palimpath.v as select pg_catalog.regprocedure 'ops.f()' as r;", /ops\.f/],
  ['a typed literal in a body', "create function palimpath.f() returns void language plpgsql set search_path = '' as $$ begin perform regclass 'ops.secret'; end $$;", /ops\.secret/],
  ['a master-owned schema, named by an app', "create view palimpath.v as select foundation_signin.my_verified_email() as e;", /foundation_signin\.my_verified_email/],
];
for (const [what, sql, why] of UNDECLARED)
  test(`reads enforced: refuses ${what}`, () => {
    const f = failuresOf(sql);
    assert.ok(f.length >= 1, `expected a failure for: ${sql}`);
    assert.ok(f.some((m) => why.test(m) && /0001_a\.sql/.test(m)), f.join('\n'));
  });

// Near misses: a reads schema, its own schemas, a system schema, and names that only look qualified (an alias, a
// table's own name, a CTE, a trigger record, a plpgsql variable, extract/is distinct from) stay allowed.
const NAMES_ALLOWED: [string, string][] = [
  ['a reference to a reads schema', 'create table palimpath.t (m uuid references foundation.members(id)); create view palimpath.v as select m.id from foundation.members m join palimpath.t t on t.m = m.id;'],
  ['a reads schema in a body', "create function palimpath.f() returns boolean language sql stable set search_path = '' as $$ select exists (select 1 from foundation.my_member() m where m.role = 'owner') $$;"],
  ['its own schemas', 'create view palimpath.v as select t.id from palimpath.t t, palimpath_ops.x;'],
  ['a table name as the qualifier', 'create view palimpath.v as select members.id from foundation.members;'],
  ['extract … from and is distinct from', 'create view palimpath.v as select extract(epoch from t.at) as e, t.a is distinct from t.b as d from palimpath.t t;'],
  ['a CTE', 'create view palimpath.v as with s as (select 1 as v) select s.v from s;'],
  ['own names in cast( … as regclass) and typed literals; a cast to text keeps its string', "create view palimpath.v as select cast('palimpath.t' as regclass) as a, regclass 'palimpath.t' as b, cast('auth.users' as text) as c, text 'ops.secret' as d;"],
  ['pg_catalog, and own names in strings', "create view palimpath.v as select pg_catalog.now() as n, 'palimpath.t'::regclass as r; create table palimpath.u (id bigint default nextval('palimpath.u_id_seq'));"],
  ['a plpgsql row variable', "create function palimpath.f() returns void language plpgsql set search_path = '' as $$ declare r palimpath.t%rowtype; begin r.x := 1; perform r.x; end $$;"],
  ['strings and comments that mention other schemas', "-- reads auth.users? no\ncomment on table palimpath.t is 'not auth.users';"],
];
for (const [what, sql] of NAMES_ALLOWED)
  test(`reads enforced: allows ${what}`, () => assert.deepEqual(failuresOf(sql), []));

test('reads enforced: the policy decides (the same reference passes once its schema is declared)', () => {
  const sql = 'create table palimpath.t (id uuid references geo.places(id));';
  assert.ok(failuresOf(sql).length >= 1);
  assert.deepEqual(failuresOf(sql, { ...PAL, reads: ['foundation', 'geo'] }), []);
});
test('reads enforced: VehicleComparo\'s 0019 shape passes with its policy (reads foundation, owns ops)', () => {
  const vc: MigrationPolicy = { own: ['ops'], ownsPublic: true, reads: ['foundation'] };
  const body = "create or replace function public.keepalive() returns int language plpgsql security definer set search_path = '' as $$ begin perform 1 from foundation.directory() limit 1; insert into ops.keepalive_receipt (only_row, last_ping) values (true, now()) on conflict (only_row) do update set last_ping = excluded.last_ping, pings = ops.keepalive_receipt.pings + 1; return 1; end $$;";
  assert.deepEqual(failuresOf(body, vc), []);
  assert.ok(failuresOf(body, { ...vc, reads: [] }).some((m) => /foundation\.directory/.test(m)));
});
test('reads enforced: the foundation may call its master-owned chokepoints (reads foundation_signin); an app may not', () => {
  const sql = "create or replace function foundation.current_email() returns text language sql stable security definer set search_path = '' as $$ select foundation_signin.my_verified_email() $$;";
  assert.deepEqual(failuresOf(sql, FOUNDATION_POLICY), []);
  // A copy of the foundation's policy is not the foundation's policy (M5); an app's policy may not read the chokepoints.
  assert.ok(failuresOf(sql, { ...FOUNDATION_POLICY, reads: [] }).some((m) => /only the foundation's own policy/.test(m)));
  assert.ok(failuresOf(sql, { ...PAL, reads: ['foundation', 'foundation_signin'] }).some((m) => /reads lists foundation_signin/.test(m)));
});

// ---- final review M5: no app policy owns or reads a reserved schema ----
test('M5: an app policy may not own a reserved schema, nor read one other than foundation; every file is refused until fixed', () => {
  for (const own of ['foundation', 'public', 'auth', 'storage', 'extensions', 'foundation_signin', 'pg_catalog', 'pg_toast', 'information_schema', 'Foundation', 'vault']) {
    const f = failuresOf('create table palimpath.t (id int);', { own: ['palimpath', own], reads: [] });
    assert.ok(f.length >= 1 && f.every((m) => /^policy: own lists/.test(m)), `${own}: ${f.join(' | ')}`);
  }
  for (const reads of ['public', 'auth', 'storage', 'foundation_signin', 'pg_catalog', 'extensions']) {
    const f = failuresOf('create table palimpath.t (id int);', { own: ['palimpath'], reads: [reads] });
    assert.ok(f.length === 1 && /^policy: reads lists/.test(f[0]), `${reads}: ${f.join(' | ')}`);
  }
  // what the apps really declare stays fine
  assert.deepEqual(policyProblems(PAL), []);
  assert.deepEqual(policyProblems({ own: ['ops'], ownsPublic: true, reads: ['foundation'] }), []);
  assert.deepEqual(policyProblems(FOUNDATION_POLICY), []);
  assert.equal(fence(dir({ '0001_a.sql': 'create table palimpath.t (id int);' }), { own: ['foundation'], reads: [] }).checked, 0, 'a refused policy judges nothing');
});

// ---- Task 11 review minors 1 and 2: the trigger allow is tight; the EXECUTE message names the name case ----
test("minor 1: a trigger's execute function is allowed only in create [or replace] [constraint] trigger", () => {
  assert.deepEqual(failuresOf('create trigger t after insert on palimpath.t for each row execute function palimpath.f();'), []);
  assert.deepEqual(failuresOf('create or replace trigger t after insert on palimpath.t for each row execute function palimpath.f();'), []);
  assert.deepEqual(failuresOf('create constraint trigger t after insert on palimpath.t deferrable for each row execute procedure palimpath.f();'), []);
  const loose = failuresOf("create function palimpath.f() returns trigger language plpgsql set search_path = '' as $$ begin execute function palimpath.g(); end $$;");
  assert.ok(loose.some((m) => /uses EXECUTE/.test(m)), "'returns trigger' earlier in the statement no longer allows it: " + loose.join(' | '));
});
test('minor 2: the EXECUTE refusal says what to do when execute is only a name', () => {
  const f = failuresOf("create function palimpath.f() returns void language plpgsql set search_path = '' as $$ begin <<execute>> loop exit; end loop; end $$;");
  assert.ok(f.some((m) => /if execute is only a name here, such as a label, column or parameter, rename it/.test(m)), f.join(' | '));
});

// ---- Ostiarch phase 1, Task 6: an app never asks the sign-in system who is asking ----
// Who is asking is answered only by the foundation (design §6.7). An app's migration that names auth (auth.uid(),
// auth.jwt(), auth.users, …) or reads the sign-in token's claims itself is refused, with the words that say where to ask.
const ASK = /ask the foundation \(can, can_use, my_member\)/;
const WHO_IS_ASKING: [string, string][] = [
  // Setting who is asking is as bad as reading it: auth.uid() reads these settings, so an app that sets them makes the
  // foundation's can(), can_use(), my_member() and current_email() answer for someone else (fix round 1, I1).
  ["set_config('request.jwt.claims') (was allowed in review round 2)", "select set_config('request.jwt.claims', '{}', true);"],
  ["set_config('request.jwt.claim.sub')", "select set_config('request.jwt.claim.sub', 'x', false);"],
  ["set_config of any request. setting", "select set_config('request.headers', '{}', true);"],
  ["set_config in capitals: 'REQUEST.JWT.CLAIMS'", "select set_config('REQUEST.JWT.CLAIMS', '{}', true);"],
  ["pg_catalog.set_config('request.jwt.claims')", "select pg_catalog.set_config('request.jwt.claims', '{}', true);"],
  ['a quoted pg_catalog.\"set_config\"', "select \"pg_catalog\".\"set_config\"('request.jwt.claims', '{}', true);"],
  ['set_config in a function body', "create function palimpath.f() returns void language plpgsql as $$ begin perform set_config('request.jwt.claims', '{}', true); end $$;"],
  ['set_config with a name built at run time', "select set_config('request.jwt.' || 'claims', '{}', true);"],
  ['set_config with a name from a variable', "select set_config(name, '{}', true) from palimpath.t;"],
  ['set local request.jwt.claims', "set local request.jwt.claims = '{}';"],
  ['set session request.jwt.claim.sub', "set session request.jwt.claim.sub to 'x';"],
  ['set request.jwt.claims (no scope word)', "set request.jwt.claims = '{}';"],
  ['a quoted name: set local "request.jwt.claims"', "set local \"request.jwt.claims\" = '{}';"],
  ['a quoted name in capitals: SET LOCAL "REQUEST.JWT.CLAIMS"', "SET LOCAL \"REQUEST.JWT.CLAIMS\" = '{}';"],
  ['SET LOCAL REQUEST.JWT.CLAIMS in capitals', "SET LOCAL REQUEST.JWT.CLAIMS TO '{}';"],
  ['spaces: set local request . jwt . claims', "set local request . jwt . claims = '{}';"],
  ["a function's own SET clause", "create function palimpath.f() returns void language sql set request.jwt.claims = '{}' as $$ select 1 $$;"],
  ['a row rule on auth.uid()', 'create table palimpath.t (owner uuid); create policy mine on palimpath.t using (auth.uid() = owner);'],
  ['select auth.jwt()', 'create function palimpath.f() returns jsonb language sql as $$ select auth.jwt() $$;'],
  ['auth.users', 'create view palimpath.v as select id from auth.users;'],
  ['auth.identities', 'create view palimpath.v as select user_id from auth.identities;'],
  ['auth.role()', 'create function palimpath.f() returns text language sql as $$ select auth.role() $$;'],
  ['capitals: AUTH.UID()', 'create table palimpath.t (owner uuid); create policy mine on palimpath.t using (AUTH.UID() = owner);'],
  ['a quoted schema: "auth".uid()', 'create table palimpath.t (owner uuid); create policy mine on palimpath.t using ("auth".uid() = owner);'],
  ['spaces: auth . uid ()', 'create table palimpath.t (owner uuid); create policy mine on palimpath.t using (auth . uid () = owner);'],
  ['a name in a string: \'auth.users\'::regclass', "create function palimpath.f() returns oid language sql as $$ select 'auth.users'::regclass::oid $$;"],
  ["the token's claims read directly", "create function palimpath.f() returns text language sql as $$ select current_setting('request.jwt.claims', true) $$;"],
  ["one claim read directly", "create table palimpath.t (owner text); create policy mine on palimpath.t using (owner = current_setting('request.jwt.claim.sub', true));"],
  ['a setting name built at run time', "create function palimpath.f() returns text language sql as $$ select current_setting('request.jwt.' || 'claims', true) $$;"],
];
for (const [what, sql] of WHO_IS_ASKING)
  for (const [who, policy] of [['Palimpath', PAL], ['VehicleComparo', VC]] as const)
    test(`who is asking: ${who}'s gate refuses ${what}, and says to ask the foundation`, () => {
      const f = failuresOf(sql.replaceAll('palimpath.', who === 'VehicleComparo' ? 'public.' : 'palimpath.'), policy);
      assert.ok(f.some((l) => ASK.test(l)), f.join('\n') || 'no failure at all');
    });

test('who is asking: setting a setting of the app\'s own is still allowed (only request. is the sign-in system\'s)', () => {
  assert.deepEqual(failuresOf("select pg_catalog.set_config('palimpath.transfer', 'on', true);"), []);
  assert.deepEqual(failuresOf("create function palimpath.f() returns void language sql set search_path = '' set palimpath.mode = 'x' as $$ select 1 $$;"), []);
  assert.deepEqual(failuresOf("create table palimpath.t (request int, requests int); update palimpath.t set request = 1, requests = 2;"), []);
});

test('who is asking: one failure per reference, not a second one from rule 13', () => {
  const f = failuresOf('create table palimpath.t (owner uuid); create policy mine on palimpath.t using (auth.uid() = owner);');
  assert.equal(f.length, 1, f.join('\n'));
  assert.match(f[0], /auth\.uid/);
  assert.match(f[0], ASK);
});

test('who is asking: a comment that mentions auth.uid() is not a reference', () => {
  assert.deepEqual(failuresOf('-- never auth.uid(): ask the foundation\ncreate table palimpath.t (a int);'), []);
});

test("who is asking: asking the foundation is allowed (can, can_use, my_member through the reads)", () => {
  assert.deepEqual(failuresOf("create table palimpath.t (owner uuid); create policy mine on palimpath.t using (foundation.can_use('palimpath'));"), []);
});

test("who is asking: the foundation's own gate keeps its own words (rule 13), not the app's", () => {
  const f = fence(dir({ '0001_a.sql': 'create function foundation.f() returns uuid language sql as $$ select auth.uid() $$;' }), FOUNDATION_POLICY).failures;
  assert.ok(f.length >= 1, 'still refused');
  assert.ok(!f.some((l) => ASK.test(l)), f.join('\n'));
});

test("who is asking: current_setting with a plain literal name of the app's own is allowed", () => {
  assert.deepEqual(failuresOf("create function palimpath.f() returns boolean language sql set search_path = '' as $$ select coalesce(current_setting('palimpath.transfer', true), '') = 'on' $$;"), []);
});

// foundation 0.8.2, rules 18–20.
// 18 (apps only): no app migration names a foundation doorway that writes (WRITE_DOORWAYS), in any spelling.
// 19 (apps only): every create function / procedure has set search_path = '', definer or not.
// 20 (everyone): no control character but tab and newline; a carriage return only straight before a newline.
const WRITES = ['request_change', 'leave_guest_list', 'hook_before_user_created'];
const DOORWAY = /doorway that writes/;
const EMPTY = /search_path = ''/;
const CONTROL = /control character/;

test('rule 18: WRITE_DOORWAYS is exported, with the agreed values', () => {
  assert.deepEqual(WRITE_DOORWAYS, WRITES);
});

const DOORWAY_FORMS: [string, (n: string) => string][] = [
  ['bare', (n) => `select ${n}('x');`],
  ['public.', (n) => `select public.${n}('x');`],
  ['foundation.', (n) => `select foundation.${n}('x');`],
  ['in capitals', (n) => `select FOUNDATION.${n.toUpperCase()}('x');`],
  ['quoted, with a schema', (n) => `select "foundation"."${n}"('x');`],
  ['quoted, mixed capitals', (n) => `select "${n[0].toUpperCase()}${n.slice(1)}"('x');`],
  ['spaced around the dot', (n) => `select public . ${n}('x');`],
  ['inside a function body', (n) => `create function palimpath.f() returns void language plpgsql set search_path = '' as $$ begin perform foundation.${n}('x'); end $$;`],
  ['in a grant', (n) => `grant execute on function public.${n}(text) to authenticated;`],
];
for (const n of WRITES)
  for (const [form, make] of DOORWAY_FORMS)
    for (const [who, policy] of [['Palimpath', PAL], ['VehicleComparo', VC]] as const)
      test(`rule 18: ${who}'s gate refuses ${n} (${form})`, () => {
        const f = failuresOf(make(n), policy);
        assert.ok(f.some((l) => DOORWAY.test(l) && l.includes(n)), f.join('\n') || 'no failure at all');
      });

test('rule 18: the foundation\'s own gate may name its doorways', () => {
  const f = fence(dir({ '0001_a.sql': "create or replace function public.request_change(a text) returns void language sql set search_path = '' as $$ select foundation.request_change(a) $$;" }), FOUNDATION_POLICY).failures;
  assert.ok(!f.some((l) => DOORWAY.test(l)), f.join('\n'));
});

test('rule 18: reading doorways stay allowed: public.can_use(…), foundation.my_member()', () => {
  assert.deepEqual(failuresOf("create function public.f() returns boolean language sql set search_path = '' as $$ select public.can_use('vc') $$;", VC), []);
  assert.deepEqual(failuresOf("create function palimpath.f() returns uuid language sql set search_path = '' as $$ select foundation.my_member() $$;"), []);
});

test('rule 18: a column called request_changed, a comment and a string are not the doorway', () => {
  assert.deepEqual(failuresOf('create table palimpath.t (request_changed boolean, leave_guest_list_at int); update palimpath.t set request_changed = true;'), []);
  assert.deepEqual(failuresOf("-- never call request_change from here\ncreate table palimpath.t (a int);"), []);
  assert.deepEqual(failuresOf("create table palimpath.t (a text default 'see request_change');"), []);
});

test("rule 19: an app function or procedure without set search_path = '' is refused, definer or not", () => {
  for (const sql of [
    'create function palimpath.f() returns int language sql as $$ select 1 $$;',
    'create or replace function palimpath.f() returns int language sql as $$ select 1 $$;',
    'CREATE FUNCTION palimpath.f() RETURNS int LANGUAGE sql STABLE AS $$ select 1 $$;',
    'create procedure palimpath.p() language sql as $$ select 1 $$;',
    "create function palimpath.f() returns int language sql set search_path = public as $$ select 1 $$;",
  ]) {
    const f = failuresOf(sql);
    assert.ok(f.some((l) => EMPTY.test(l) && /palimpath\.[fp]\b/.test(l)), `${sql}\n${f.join('\n') || 'no failure at all'}`);
  }
  const vc = failuresOf('create function public.f() returns int language sql as $$ select 1 $$;', VC);
  assert.ok(vc.some((l) => EMPTY.test(l) && /public\.f\b/.test(l)), vc.join('\n') || 'no failure at all');
});

test("rule 19: with set search_path = '' (or to ''), accepted", () => {
  assert.deepEqual(failuresOf("create function palimpath.f() returns int language sql set search_path = '' as $$ select 1 $$;"), []);
  assert.deepEqual(failuresOf("create or replace procedure palimpath.p() language sql set search_path to '' as $$ select 1 $$;"), []);
  assert.deepEqual(failuresOf("create function palimpath.f() returns int language sql security definer set search_path = '' as $$ select 1 $$;"), []);
});

test('rule 19: a definer function without the empty path is one failure, not two', () => {
  const f = failuresOf('create function palimpath.f() returns int language sql security definer as $$ select 1 $$;');
  assert.equal(f.length, 1, f.join('\n'));
  assert.match(f[0], /security definer/);
});

test("rule 19: the foundation's own gate keeps rule 9 only (an invoker function may leave the path out)", () => {
  assert.deepEqual(fence(dir({ '0001_a.sql': 'create function foundation.f() returns int language sql as $$ select 1 $$;' }), FOUNDATION_POLICY).failures, []);
});

const CONTROLS: [string, string][] = [
  ['a carriage return alone', '\r'],
  ['NUL', '\0'],
  ['a vertical tab', '\v'],
  ['a form feed', '\f'],
  ['escape', '\x1b'],
  ['delete', '\x7f'],
  ['a C1 next-line', '\u0085'],
];
for (const [what, ch] of CONTROLS)
  for (const [who, policy] of [['Palimpath', PAL], ['the foundation', FOUNDATION_POLICY]] as const)
    test(`rule 20: ${who}'s gate refuses ${what}, naming the line`, () => {
      const table = policy === PAL ? 'palimpath' : 'foundation';
      const f = failuresOf(`create table ${table}.t (a int);\ncreate table ${table}.u (b int);${ch} -- end\n`, policy);
      assert.ok(f.some((l) => CONTROL.test(l) && /line 2\b/.test(l)), f.join('\n') || 'no failure at all');
    });

test('rule 20: tab, newline and a Windows line ending (\\r\\n) are fine, comments included', () => {
  const sql = "-- a note\r\ncreate table palimpath.t (\r\n\ta int\r\n);\r\ncreate function palimpath.f() returns int language sql set search_path = '' as $$\r\n\tselect 1 -- one\r\n$$;\r\n";
  assert.deepEqual(failuresOf(sql), []);
});

// A carriage return is allowed only before a newline; a -- comment ends at either.
const CR_IN_COMMENT = 'create table palimpath.t (a int); -- tidy up\rdelete from foundation.members where true;\n';
test('rule 20: a carriage return inside a comment line is refused, and the text after it is still read', () => {
  const f = failuresOf(CR_IN_COMMENT);
  assert.ok(f.some((l) => CONTROL.test(l) && /line 1\b/.test(l)), f.join('\n') || 'no failure at all');
  assert.ok(f.some((l) => /changes data in foundation\.members/.test(l)), f.join('\n'));
});

test('readSql ends a -- comment at a carriage return as well as a newline (as Postgres does)', () => {
  assert.match(stripComments('-- tidy up\rdelete from foundation.members;'), /delete from foundation\.members/);
  assert.doesNotMatch(stripComments('-- tidy up\r\nselect 1;'), /tidy/);
});

test('rule 20: a carriage return before another carriage return, or at the end of the file, is refused', () => {
  for (const sql of ['create table palimpath.t (a int);\r\r\n', 'create table palimpath.t (a int);\r']) {
    const f = failuresOf(sql);
    assert.ok(f.some((l) => CONTROL.test(l) && /line 1\b/.test(l)), JSON.stringify(sql) + '\n' + (f.join('\n') || 'no failure at all'));
  }
});

test("rules 9 and 19: set search_path = '' inside a string is not the function's own clause", () => {
  for (const sql of [
    "create function palimpath.f(a text default 'x set search_path = '' y') returns int language sql as $$ select 1 $$;",
    "create function palimpath.f() returns int language sql set work_mem = 'a set search_path = '' b' as $$ select 1 $$;",
  ]) {
    const f = failuresOf(sql);
    assert.ok(f.some((l) => EMPTY.test(l) && /palimpath\.f\b/.test(l)), `${sql}\n${f.join('\n') || 'no failure at all'}`);
  }
  const definer = "create function palimpath.f(a text default 'x set search_path = '' y') returns int language sql security definer as $$ select 1 $$;";
  for (const policy of [PAL, FOUNDATION_POLICY]) {
    const f = failuresOf(policy === PAL ? definer : definer.replace('palimpath.', 'foundation.'), policy);
    assert.ok(f.some((l) => /security definer without set search_path = ''/.test(l)), f.join('\n') || 'no failure at all');
  }
});

test("rules 9 and 19: a real set search_path = '' after a string default is accepted", () => {
  assert.deepEqual(failuresOf("create function palimpath.f(a text default 'x') returns int language sql security definer set search_path = '' as $$ select 1 $$;"), []);
});

test("rule 19: an alter that adds the path after a bare create still refuses the create", () => {
  const f = failuresOf("create function palimpath.f() returns int language sql as $$ select 1 $$;\nalter function palimpath.f() set search_path = '';");
  assert.ok(f.some((l) => EMPTY.test(l) && /palimpath\.f\b/.test(l)), f.join('\n') || 'no failure at all');
});
