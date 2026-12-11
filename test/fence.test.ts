// The fence around the foundation's own database migrations (spec §15.2): they may touch only schema
// foundation, plus five named public wrappers that keep today's apps working.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { foundationFence } from '../src/db/fence.ts';

function dir(files: Record<string, string>): string {
  const d = mkdtempSync(join(tmpdir(), 'tf-fence-'));
  for (const [f, body] of Object.entries(files)) writeFileSync(join(d, f), body);
  return d;
}

test('allows objects in schema foundation', () => {
  const r = foundationFence(dir({ '0001_a.sql': 'create table foundation.x (id int);\ncreate or replace function foundation.f() returns int language sql set search_path = \'\' as $$ select 1 $$;' }));
  assert.equal(r.checked, 1);
  assert.deepEqual(r.failures, []);
});

test('allows the five named public wrappers', () => {
  const r = foundationFence(dir({ '0001_a.sql': [
    'alter table public.members set schema foundation;',
    'create or replace view public.members with (security_invoker = true) as select 1;',
    'create or replace function public.current_email() returns text language sql set search_path = \'\' as $$ select foundation.current_email() $$;',
    'drop function public.my_member();',
    'create function public.my_member() returns int language sql as $$ select 1 $$;',
    'create or replace function public.member_directory() returns int language sql as $$ select 1 $$;',
    'create or replace function public.hook_before_user_created(event jsonb) returns jsonb language sql as $$ select event $$;',
    'grant select on public.members to authenticated;',
  ].join('\n') }));
  assert.deepEqual(r.failures, []);
});

test('refuses any other public object', () => {
  const r = foundationFence(dir({ '0001_a.sql': 'create function public.oops() returns int language sql as $$ select 1 $$;' }));
  assert.equal(r.failures.length, 1);
  assert.match(r.failures[0], /public\.oops/);
});

test("refuses a search_path other than ''", () => {
  const r = foundationFence(dir({ '0001_a.sql': 'create function foundation.f() returns int language sql set search_path = public as $$ select 1 $$;' }));
  assert.equal(r.failures.length, 1);
  assert.match(r.failures[0], /search_path/);
});

test('refuses default privileges outside foundation', () => {
  const r = foundationFence(dir({ '0001_a.sql': 'alter default privileges in schema public revoke all on tables from anon;' }));
  assert.equal(r.failures.length, 1);
  assert.match(r.failures[0], /default privileges/);
});

test('an empty folder is a failure', () => {
  const r = foundationFence(dir({}));
  assert.equal(r.checked, 0);
  assert.ok(r.failures.some((f) => /no foundation migrations found/.test(f)));
});

test('comments do not count', () => {
  const r = foundationFence(dir({ '0001_a.sql': '-- create function public.oops() would be refused\ncreate table foundation.x (id int);' }));
  assert.deepEqual(r.failures, []);
});

test('a function body saying "on conflict" is not mistaken for a target', () => {
  const r = foundationFence(dir({ '0001_a.sql': "create or replace function foundation.f() returns int language plpgsql set search_path = '' as $$ begin insert into foundation.x values (1) on conflict do nothing; return 1; end $$;" }));
  assert.deepEqual(r.failures, []);
});

test('an index or trigger on a public table is refused', () => {
  const r = foundationFence(dir({ '0001_a.sql': 'create index foundation_i on public.vehicles (id);' }));
  assert.ok(r.failures.length >= 1);
});

test('versions compare as numbers, part by part (the runner never downgrades)', async () => {
  const { newerVersion } = await import('../src/db/migrate.ts');
  assert.equal(newerVersion('0.10.0', '0.9.3'), true);
  assert.equal(newerVersion('0.2.0', '0.2.0'), false);
  assert.equal(newerVersion('0.1.9', '0.2.0'), false);
  assert.equal(newerVersion('1.0.0', '0.99.99'), true);
});

// The reviewer's bypasses (final review of step 2a), each now a test.
const refused = (sql: string) => foundationFence(dir({ '0001_a.sql': sql })).failures;
test('bypass: a quoted "public" schema is refused', () => {
  assert.ok(refused('create function "public".oops() returns int language sql as $$ select 1 $$;').length >= 1);
  assert.ok(refused('create table "public"."oops" (id int);').length >= 1);
});
test('bypass: grants and revokes outside foundation are refused', () => {
  assert.ok(refused('grant select on auth.identities to authenticated;').length >= 1);
  assert.ok(refused('revoke all on schema public from anon;').length >= 1);
  assert.ok(refused('grant usage on schema storage to anon;').length >= 1);
});
test('bypass: data changes outside foundation are refused', () => {
  assert.ok(refused('delete from auth.users;').length >= 1);
  assert.ok(refused('insert into storage.buckets (id) values (1);').length >= 1);
  assert.ok(refused('update auth.users set email = null;').length >= 1);
  assert.ok(refused('truncate auth.users;').length >= 1);
});
test('bypass: procedures, materialized views, domains, event triggers and extensions are fenced', () => {
  assert.ok(refused("create procedure auth.p() language sql as $$ select 1 $$;").length >= 1);
  assert.ok(refused('create materialized view storage.mv as select 1;').length >= 1);
  assert.ok(refused('create domain public.d as int;').length >= 1);
  assert.ok(refused('create event trigger et on ddl_command_start execute function foundation.f();').length >= 1);
  assert.ok(refused('create extension pg_cron;').length >= 1);
});
test('bypass: dropping a wrapper table or view, or anything with cascade, is refused', () => {
  assert.ok(refused('drop view public.members;').length >= 1);
  assert.ok(refused('drop table public.members cascade;').length >= 1);
  assert.ok(refused('drop function foundation.f() cascade;').length >= 1);
});
test("bypass: '--' inside a string does not hide the rest of the line", () => {
  assert.ok(refused("select '--'; create function public.oops() returns int language sql as $$ select 1 $$;").length >= 1);
});
test('allowed: what 0001 really does stays allowed', () => {
  assert.deepEqual(refused([
    "grant usage on schema foundation to authenticated, service_role, supabase_auth_admin;",
    "grant select on foundation.members to supabase_auth_admin;",
    "revoke all on public.members from public, anon;",
    "grant select, insert, update, delete on public.members to authenticated;",
    "revoke execute on function foundation.current_email(), foundation.is_member() from public, anon, authenticated;",
    "create or replace function foundation.f() returns int language plpgsql set search_path = '' as $$ begin insert into foundation.x values (1) on conflict (only_row) do update set v = 1; update foundation.x set v = 2; return 1; end $$;",
    "drop function if exists public.my_member();",
  ].join('\n')), []);
});
test("the foundation's real migrations pass their own fence", async () => {
  const { FOUNDATION_DIR } = await import('../src/db/connect.ts');
  const r = foundationFence(FOUNDATION_DIR);
  assert.ok(r.checked + r.skipped.length >= 1); // 0001–0005 are before the gate (skipped while their bytes match)
  assert.deepEqual(r.failures, []);
});

// foundation 0.3.0: trigger timing ("before update on t") is not a data change; leaving may delete sign-in
// records (auth.users), and nothing else outside foundation.
test('trigger events are not data changes', () => {
  assert.deepEqual(refused('create trigger t before insert or update or delete on foundation.members for each row execute function foundation.f();'), []);
  assert.deepEqual(refused('create trigger t after update on foundation.members for each row execute function foundation.f();'), []);
});
// Fix round 5 of migration safety: the leaver exception is gone; leaving goes through the master-owned chokepoint.
test('sign-in records are never changed by a migration, not even by a leaving trigger', () => {
  assert.ok(refused('create function foundation.f() returns trigger language plpgsql as $$ begin delete from auth.users u where u.email = old.email; return null; end $$;').length >= 1);
  assert.ok(refused('create function foundation.f() returns void language sql as $$ update auth.users set email = null $$;').length >= 1);
  assert.ok(refused('create function foundation.f() returns void language sql as $$ insert into auth.users (id) values (null) $$;').length >= 1);
  assert.ok(refused('create function foundation.f() returns void language sql as $$ delete from auth.identities $$;').length >= 1);
  assert.ok(refused('create function foundation.f() returns void language sql as $$ delete from public.vehicles $$;').length >= 1);
});
test('a sign-in deletion outside a function body, or without a where clause, is refused', () => {
  assert.ok(refused('delete from auth.users where id = null;').length >= 1);
  assert.ok(refused('create function foundation.f() returns void language sql as $$ delete from auth.users $$;').length >= 1);
});

// The reviewer's three bypasses (final review, 2026-11-27): a DO block runs once, as the migration runs; a where
// clause that doesn't name the row being changed (old. / new.) can delete everyone.
test('a sign-in deletion in a DO block, or one not tied to the row being changed, is refused', () => {
  assert.ok(refused('do $$ begin delete from auth.users u where u.email = old.email; end $$;').length >= 1);
  assert.ok(refused('do language plpgsql $$ begin delete from auth.users where true; end $$;').length >= 1);
  assert.ok(refused('create function foundation.f() returns trigger language plpgsql as $$ begin delete from auth.users where true; return null; end $$;').length >= 1);
  assert.ok(refused('create function foundation.f() returns void language sql as $$ delete from auth.users where id is not null $$; select foundation.f();').length >= 1);
});

// foundation 0.5.0 (M5): leaving deletes the leaver's own logins (auth.identities) where an account also holds
// another login, under exactly the same rule as auth.users: a function body, a where clause naming old./new.
test("the leaver's own logins (auth.identities) are never changed by a migration either", () => {
  const body = (stmt: string) => `create function foundation.f() returns trigger language plpgsql as $$ begin ${stmt}; return null; end $$;`;
  assert.ok(refused(body("delete from auth.identities i where lower(i.identity_data ->> 'email') = old.email")).length >= 1);
  assert.ok(refused(body('delete from auth.identities')).length >= 1, 'no where clause');
  assert.ok(refused(body("delete from auth.identities i where i.provider = 'google'")).length >= 1, 'a where clause naming no old./new.');
  assert.ok(refused("do $$ begin delete from auth.identities i where i.user_id = old.id; end $$;").length >= 1, 'inside a DO block');
  assert.ok(refused("delete from auth.identities where user_id = null;").length >= 1, 'outside any body');
  assert.ok(refused(body('update auth.identities set provider = null where user_id = old.id')).length >= 1, 'an update');
  assert.ok(refused(body('insert into auth.identities (user_id) values (old.id)')).length >= 1, 'an insert');
});

// Ostiarch phase 1, Task 1: 0007 comes after the gate, so the gate reads it (it is not skipped) and it passes.
test('0007 (apps, roles, capabilities, can()) is judged by the gate, not skipped, and passes', async () => {
  const { FOUNDATION_DIR } = await import('../src/db/connect.ts');
  const r = foundationFence(FOUNDATION_DIR);
  assert.ok(!r.skipped.includes('0007_apps_roles_capabilities.sql'), '0007 is after the gate: never skipped');
  assert.ok(r.checked >= 2, `0006 and 0007 are both read (${r.checked} checked)`);
  assert.deepEqual(r.failures, []);
});

// Ostiarch phase 1, Task 2: 0008 (the one change path, the chained log, declare()) is judged by the gate too, and passes.
test('0008 (request_change, the change log, declare()) is judged by the gate, not skipped, and passes', async () => {
  const { FOUNDATION_DIR } = await import('../src/db/connect.ts');
  const r = foundationFence(FOUNDATION_DIR);
  assert.ok(!r.skipped.includes('0008_change_path_and_log.sql'), '0008 is after the gate: never skipped');
  // Exact, but derived: every migration file from 0006 on is read (the gate skips only the ones before it), so a new file adds one.
  const { readdirSync } = await import('node:fs');
  const fromTheGate = readdirSync(FOUNDATION_DIR).filter((f) => /^\d{4}_.*\.sql$/.test(f) && f >= '0006').length;
  assert.equal(r.checked, fromTheGate, `every migration from 0006 on is read (${r.checked} checked, ${fromTheGate} files)`);
  assert.deepEqual(r.failures, []);
});
