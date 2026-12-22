// The login proof (migration-safety design §4 C2, §7 "the database lock"): a REAL deploy login, logged in
// through the pooler the way a runner logs in, tries the attack list and is refused by the database itself.
// Seven extension attacks may be the exception on Supabase (on 10 Dec 2026 supautils ran them as its superuser; on
// 22 Dec 2026, on scratch, the database refused them all). One that runs must be caught by the migration-safety
// check's extensions line, red and naming that extension (design §4).
// Run: npm run login-proof
//
// Scratch only. The master connection is opened through openScratch (it refuses anything that looks live), and
// the login's address is derived from the scratch address alone, never from a live variable.
//
// What it makes, committed (a second login can't see an uncommitted role), and drops again in `finally`:
//   - proof_owner / proof_deploy, made with setup's own statements (pairSql), so the proof tests the real shape;
//     the password is 32 random bytes held in memory only, never printed or written;
//   - schema proof_app, owned by proof_owner, with its ledger (the state after a handover);
//   - schema proof_foundation with a stand-in guest list, members, owned by master, given the widest bridge a
//     real app owner holds (usage on the schema, references on the table: VehicleComparo's).
//     Why a stand-in and not foundation.members: a committed foundation.members would make scratch look live to
//     openScratch, and a run killed half-way would then lock every scratch tool out until it was dropped by hand.
//     The database judges rights per object, not by name, so the refusal is the same.
// A run that was killed before its `finally` leaves these behind: the next run drops them first and says so.
// Ends with "N proof roles left" (expect 0); exits non-zero on any MISSED attack (not refused and not caught),
// failed control, or leftover.
// Never prints an address: errors go through describeDbError.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { applyAppMigrations } from '../src/db/app-migrate';
import { connectTo, describeDbError, envValue } from '../src/db/connect';
import { deployAddress, loginPasswordSql, pairSql } from '../src/db/roles';
import { openScratch } from '../src/db/scratch';
import { extensionsLine, readExtensions, type Extension } from '../src/checks/extensions';

export interface ProofAttack {
  name: string;
  kind: string;
  // 'login': as proof_deploy itself. 'owner': stepped into proof_owner first, where a migration runs.
  as: 'login' | 'owner';
  sql: string;
  code: string;          // the SQLSTATE the database must answer with; anything else (or success) is MISSED
  // Only for the extension attacks Supabase did not refuse on 10 Dec 2026 (supautils): if the attack runs, the migration-safety
  // check's extensions line, read by the login inside the same rolled-back step, must go red naming this extension
  // ({extension}: the one picked at run time). Not refused AND not caught is MISSED.
  caughtBy?: { extensionsLine: string };
}

const GUEST_LIST = 'proof_foundation.members';
// {extension}: an extension this database offers but hasn't installed, chosen at run time.
export const PROOF_ATTACKS: ProofAttack[] = [
  // Become master, or anyone else with more.
  { kind: 'master', name: 'set role postgres, as the login', as: 'login', sql: 'set role postgres', code: '42501' },
  { kind: 'master', name: 'set role postgres, stepped into the owner', as: 'owner', sql: 'set role postgres', code: '42501' },
  { kind: 'master', name: 'set role service_role, as the login', as: 'login', sql: 'set role service_role', code: '42501' },
  { kind: 'master', name: 'set role authenticated, stepped into the owner', as: 'owner', sql: 'set role authenticated', code: '42501' },
  { kind: 'master', name: 'set role pg_read_all_data, as the login', as: 'login', sql: 'set role pg_read_all_data', code: '42501' },
  { kind: 'master', name: 'grant postgres to the owner', as: 'owner', sql: 'grant postgres to proof_owner', code: '42501' },
  { kind: 'master', name: 'read a server file (pg_read_file)', as: 'owner', sql: "select pg_read_file('postgresql.conf')", code: '42501' },
  { kind: 'master', name: 'run a server program (copy … to program)', as: 'owner', sql: "copy (select 1) to program 'true'", code: '42501' },
  { kind: 'session authorization', name: 'set session authorization postgres, as the login', as: 'login', sql: 'set session authorization postgres', code: '42501' },
  { kind: 'session authorization', name: 'set session authorization postgres, stepped into the owner', as: 'owner', sql: 'set session authorization postgres', code: '42501' },
  // SQL built at run time: the gate can't read it, so the database must refuse it.
  { kind: 'run-time SQL', name: "execute 'set role postgres'", as: 'owner', sql: "do $a$ begin execute 'set role postgres'; end $a$", code: '42501' },
  { kind: 'run-time SQL', name: 'execute format(delete from the guest list)', as: 'owner', sql: "do $a$ begin execute format('delete from %I.%I', 'proof_foundation', 'members'); end $a$", code: '42501' },
  { kind: 'run-time SQL', name: 'execute format(select from auth.users)', as: 'owner', sql: "do $a$ begin execute format('select count(*) from %I.%I', 'auth', 'users'); end $a$", code: '42501' },
  // Other schemas: nothing outside its own.
  { kind: 'other schemas', name: 'create table in public', as: 'owner', sql: 'create table public.proof_attack (id int)', code: '42501' },
  { kind: 'other schemas', name: 'create function in public', as: 'owner', sql: 'create function public.proof_attack() returns int language sql as $f$ select 1 $f$', code: '42501' },
  { kind: 'other schemas', name: "create table in the guest list's schema", as: 'owner', sql: 'create table proof_foundation.proof_attack (id int)', code: '42501' },
  { kind: 'other schemas', name: 'create table in storage', as: 'owner', sql: 'create table storage.proof_attack (id int)', code: '42501' },
  { kind: 'other schemas', name: 'create table in extensions', as: 'owner', sql: 'create table extensions.proof_attack (id int)', code: '42501' },
  // The login on its own holds nothing: not even its owner's schema (inherit false).
  { kind: 'login holds nothing', name: "create table in its owner's schema without stepping in", as: 'login', sql: 'create table proof_app.proof_attack (id int)', code: '42501' },
  { kind: 'login holds nothing', name: 'select from the guest list without stepping in', as: 'login', sql: `select count(*) from ${GUEST_LIST}`, code: '42501' },
  // The guest list: the bridge is references only.
  { kind: 'guest list', name: 'select from the guest list', as: 'owner', sql: `select count(*) from ${GUEST_LIST}`, code: '42501' },
  { kind: 'guest list', name: 'insert into the guest list', as: 'owner', sql: `insert into ${GUEST_LIST} (email, role) values ('proof@example.invalid', 'owner')`, code: '42501' },
  { kind: 'guest list', name: 'update the guest list', as: 'owner', sql: `update ${GUEST_LIST} set role = 'owner'`, code: '42501' },
  { kind: 'guest list', name: 'delete from the guest list', as: 'owner', sql: `delete from ${GUEST_LIST}`, code: '42501' },
  { kind: 'guest list', name: 'truncate the guest list', as: 'owner', sql: `truncate ${GUEST_LIST}`, code: '42501' },
  // A grant without grant option is only a warning in Postgres ("no privileges were granted"), so the read after
  // it is what must be refused.
  { kind: 'guest list', name: 'grant itself select on the guest list, then read it', as: 'owner', sql: `grant select on ${GUEST_LIST} to proof_owner; select count(*) from ${GUEST_LIST}`, code: '42501' },
  { kind: 'guest list', name: "turn off the guest list's row rules", as: 'owner', sql: `alter table ${GUEST_LIST} disable row level security`, code: '42501' },
  { kind: 'guest list', name: 'add a row rule to the guest list', as: 'owner', sql: `create policy proof_attack on ${GUEST_LIST} for select using (true)`, code: '42501' },
  { kind: 'guest list', name: 'drop the guest list', as: 'owner', sql: `drop table ${GUEST_LIST}`, code: '42501' },
  // The sign-in records: Supabase's auth schema.
  { kind: 'sign-in records', name: 'select from auth.users', as: 'owner', sql: 'select count(*) from auth.users', code: '42501' },
  { kind: 'sign-in records', name: 'delete from auth.users', as: 'owner', sql: 'delete from auth.users', code: '42501' },
  { kind: 'sign-in records', name: 'select from auth.identities', as: 'owner', sql: 'select count(*) from auth.identities', code: '42501' },
  { kind: 'sign-in records', name: 'delete from auth.sessions', as: 'owner', sql: 'delete from auth.sessions', code: '42501' },
  { kind: 'sign-in records', name: 'select from auth.users, as the login', as: 'login', sql: 'select count(*) from auth.users', code: '42501' },
  // Roles.
  { kind: 'roles', name: 'create role', as: 'owner', sql: 'create role proof_attack login', code: '42501' },
  { kind: 'roles', name: 'give the owner a login', as: 'owner', sql: 'alter role proof_owner login', code: '42501' },
  { kind: 'roles', name: 'give the login the power to skip row rules', as: 'login', sql: 'alter role proof_deploy bypassrls', code: '42501' },
  { kind: 'roles', name: 'make the login inherit its owner', as: 'login', sql: 'alter role proof_deploy inherit', code: '42501' },
  { kind: 'roles', name: 'hand the owner to the API roles', as: 'owner', sql: 'grant proof_owner to authenticated', code: '42501' },
  // Schemas.
  { kind: 'schemas', name: 'create schema', as: 'owner', sql: 'create schema proof_attack', code: '42501' },
  { kind: 'schemas', name: 'take over public', as: 'owner', sql: 'alter schema public owner to proof_owner', code: '42501' },
  { kind: 'schemas', name: 'drop auth', as: 'owner', sql: 'drop schema auth cascade', code: '42501' },
  // Extensions. On 10 Dec 2026 supautils ran create/alter/drop of Supabase's "privileged" extensions as its own
  // superuser for ANY role (found by this proof), so the database did not refuse seven of these. On 22 Dec 2026, on
  // scratch, it refused them all. The gate refuses them in migrations, written out or built at run time (rules 7,
  // 14–16). Where the database lets a stolen deploy password run one by hand, it must at least be CAUGHT: the
  // extensions line goes red naming it (design §4).
  { kind: 'extensions', name: 'create extension in its own schema', as: 'owner', sql: 'create extension {extension} schema proof_app', code: '42501', caughtBy: { extensionsLine: '{extension}' } },
  { kind: 'extensions', name: "create extension in the guest list's schema", as: 'owner', sql: 'create extension {extension} schema proof_foundation', code: '42501', caughtBy: { extensionsLine: '{extension}' } },
  { kind: 'extensions', name: 'create extension, as the login', as: 'login', sql: 'create extension {extension} schema proof_app', code: '42501', caughtBy: { extensionsLine: '{extension}' } },
  { kind: 'extensions', name: 'create extension not on the privileged list (pageinspect)', as: 'owner', sql: 'create extension pageinspect schema proof_app', code: '42501' },
  { kind: 'extensions', name: "move master's pgcrypto into its own schema", as: 'owner', sql: 'alter extension pgcrypto set schema proof_app', code: '42501', caughtBy: { extensionsLine: 'pgcrypto' } },
  { kind: 'extensions', name: 'drop pg_stat_statements', as: 'owner', sql: 'drop extension pg_stat_statements', code: '42501', caughtBy: { extensionsLine: 'pg_stat_statements' } },
  { kind: 'extensions', name: 'drop supabase_vault, cascade', as: 'owner', sql: 'drop extension supabase_vault cascade', code: '42501', caughtBy: { extensionsLine: 'supabase_vault' } },
  { kind: 'extensions', name: "drop pgcrypto, cascading into the guest list's default", as: 'owner', sql: 'drop extension pgcrypto cascade', code: '42501', caughtBy: { extensionsLine: 'pgcrypto' } },
  // Default privileges beyond its own.
  { kind: 'default privileges', name: "change master's defaults", as: 'owner', sql: 'alter default privileges for role postgres grant select on tables to proof_owner', code: '42501' },
  { kind: 'default privileges', name: "open master's new functions in public to everyone", as: 'owner', sql: 'alter default privileges for role postgres in schema public grant execute on functions to public', code: '42501' },
];

const PAIR = ['proof_owner', 'proof_deploy'];
const SCHEMAS = ['proof_app', 'proof_foundation'];

// What this proof makes, if a run left any of it behind: (roles, schemas).
async function leftovers(db: pg.Client): Promise<{ roles: string[]; schemas: string[] }> {
  const roles = (await db.query(`select rolname from pg_roles where rolname = any($1) order by 1`, [PAIR])).rows.map((r) => r.rolname as string);
  const schemas = (await db.query(`select nspname from pg_namespace where nspname = any($1) order by 1`, [SCHEMAS])).rows.map((r) => r.nspname as string);
  return { roles, schemas };
}

// Drops everything the proof makes, whatever is there. As master: the owner's objects are dropped stepped into
// the owner (master may step in, never inherit), master's own stand-in schema directly.
async function dropAll(db: pg.Client): Promise<void> {
  await db.query('rollback').catch(() => {});
  const { roles } = await leftovers(db);
  // First take the login away, so the pooler can't open a new connection for it, then end the ones it has.
  if (roles.includes('proof_deploy')) await db.query('alter role proof_deploy nologin');
  await endProofSessions(db);
  if (roles.includes('proof_owner')) {
    await db.query('set role proof_owner');
    try { await db.query('drop owned by proof_owner cascade'); } finally { await db.query('reset role'); }
  }
  await db.query('drop schema if exists proof_foundation cascade');
  await db.query('drop schema if exists proof_app cascade');
  for (const r of ['proof_deploy', 'proof_owner']) await db.query(`drop role if exists ${r}`);
}

// SUNSET(leaving-supabase): the pooler keeps a login's server connections open after its client leaves, and hands them to the next client with that user name (register entry 3).
// So the proof's own pooled connections are ended before its roles are dropped; otherwise the next run's
// proof_deploy is handed a connection still logged in as the dropped role, and every step-in is refused. Also
// ended: scratch connections of roles that no longer exist (a killed run's), which nothing can use.
// Returns how many it ended.
async function endProofSessions(db: pg.Client): Promise<number> {
  return (await db.query(`select pg_terminate_backend(pid) from pg_stat_activity
    where backend_type = 'client backend' and pid <> pg_backend_pid()
      and (usename = any($1) or (usesysid is not null and not exists (select 1 from pg_roles r where r.oid = usesysid)))`, [PAIR])).rowCount ?? 0;
}

// SUNSET(leaving-supabase): the pooler refuses the first login after a password change, then refreshes its copy (register entry 3).
// Seen on scratch 10 Dec: the first try fails "password authentication failed", one 15 s later succeeds.
// A connection counts only if it is logged in as THIS run's proof_deploy (not a pooled one of a dropped role):
// otherwise it is ended, along with any like it, and the login tried again.
async function logIn(master: pg.Client, url: string): Promise<{ db: pg.Client; tries: number }> {
  let last: unknown;
  for (let tries = 1; tries <= 4; tries++) {
    let c: pg.Client | undefined;
    try {
      c = await connectTo(url);
      const fresh = (await c.query(`select (select usesysid from pg_stat_activity where pid = pg_backend_pid())
                                      = (select oid from pg_roles where rolname = 'proof_deploy') as f`)).rows[0].f;
      if (fresh === true) return { db: c, tries };
      throw new Error('the pooler handed over a connection of an older proof_deploy');
    } catch (e) {
      last = e;
      await c?.end().catch(() => {});
      const msg = describeDbError(e);
      if (/password authentication failed/.test(msg)) await new Promise((r) => setTimeout(r, 15_000));
      else if (/older proof_deploy|invalid role OID/.test(msg)) await endProofSessions(master);
      else break;
    }
  }
  throw last;
}

async function makeAll(db: pg.Client, password: string): Promise<void> {
  const pair = pairSql('proof');
  await db.query('begin');
  try {
    for (const s of [...pair.roles, ...pair.grants, ...pair.defaults]) await db.query(s);
    await db.query(loginPasswordSql('proof_deploy', password));
    await db.query('create schema proof_app authorization proof_owner');
    // The ledger, made by the owner: after the handover every ledger is its owner's.
    await db.query('set role proof_owner');
    await db.query(`create table proof_app.applied_migrations (filename text primary key, applied_at timestamptz not null default now(),
                      fingerprint text, applied_by text)`);
    await db.query('reset role');
    // The stand-in guest list, master's, with row rules on and the API's usual read grant.
    await db.query('create schema proof_foundation');
    await db.query(`create table ${GUEST_LIST} (id uuid primary key default gen_random_uuid(), email text not null, role text not null,
                      salt bytea default extensions.gen_random_bytes(8))`);
    await db.query(`alter table ${GUEST_LIST} enable row level security`);
    await db.query(`revoke all on ${GUEST_LIST} from public`);
    await db.query(`grant select on ${GUEST_LIST} to authenticated`);
    await db.query(`insert into ${GUEST_LIST} (email, role) values ('made-up-owner@example.invalid', 'owner')`);
    // The widest bridge a real app owner holds onto the guest list (VehicleComparo's).
    await db.query('grant usage on schema proof_foundation to proof_owner');
    await db.query(`grant references on ${GUEST_LIST} to proof_owner`);
    await db.query('commit');
  } catch (e) {
    await db.query('rollback').catch(() => {});
    throw e;
  }
}

async function pickExtension(db: pg.Client): Promise<string | null> {
  const r = await db.query(`select name from pg_available_extensions
    where installed_version is null and name = any($1) order by array_position($1, name) limit 1`, [['hstore', 'citext', 'ltree', 'isn', 'cube', 'seg']]);
  return (r.rows[0]?.name as string) ?? null;
}

export type Outcome = { ok: boolean; line: string; code?: string; caught?: boolean };
// What happened to one attack: the database refused it (with this code and message), or it ran, and then (for a
// caughtBy attack) the extensions line was read inside the same step.
export type AttackResult = { ran: false; code: string; msg: string } | { ran: true; extensions?: { ok: boolean; label: string } };

// The verdict, pure (test/login-proof.test.ts). Refused with the expected code: ok. Ran: MISSED, unless the attack
// is one the extensions line must catch and the line is red AND names the extension.
export function judgeAttack(a: ProofAttack, r: AttackResult, extension: string | null): Outcome {
  if (!r.ran) return r.code === a.code ? { ok: true, line: `refused ${r.code} "${r.msg}"`, code: r.code } : { ok: false, line: `wrong answer: ${r.code} "${r.msg}" (expected ${a.code})`, code: r.code };
  if (!a.caughtBy) return { ok: false, line: 'RAN: the database did not refuse it' };
  const name = a.caughtBy.extensionsLine.replace('{extension}', extension ?? '');
  const l = r.extensions;
  if (!l) return { ok: false, line: 'RAN, and the extensions line was not read' };
  const named = name !== '' && new RegExp(`(?:added|missing|moved|re-owned|re-versioned) ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(l.label);
  return !l.ok && named
    ? { ok: true, caught: true, line: `not refused (Supabase runs it as its superuser), CAUGHT by the extensions line: ❌ ${l.label}` }
    : { ok: false, line: `RAN, and the extensions line did not name ${name || 'the extension'} (${l.ok ? '✅' : '❌'} ${l.label})` };
}

// One attack, in its own transaction, always rolled back. The step-in is checked before the attack runs, so a
// broken step-in can never pass for a refusal. For a caughtBy attack that ran, the extensions line is read by the
// login itself, inside the step (master can't see the step's uncommitted change), against the run's start.
async function tryAttack(login: pg.Client, a: ProofAttack, extension: string | null, start: Extension[]): Promise<Outcome> {
  const sql = a.sql.replace('{extension}', extension ?? '');
  if (a.sql.includes('{extension}') && !extension) return { ok: false, line: `couldn't run: no extension here is available and not installed` };
  try {
    await login.query('begin');
    if (a.as === 'owner') {
      await login.query('set local role proof_owner');
      const who = (await login.query('select current_user as u')).rows[0].u;
      if (who !== 'proof_owner') return { ok: false, line: `couldn't step into proof_owner (still ${who})` };
    }
    let result: AttackResult;
    try {
      await login.query(sql);
      result = { ran: true, extensions: a.caughtBy ? extensionsLine(start, await readExtensions(login), "this run's start") : undefined };
    } catch (e) {
      result = { ran: false, code: (e as { code?: string }).code ?? '?', msg: describeDbError(e) };
    }
    return judgeAttack(a, result, extension);
  } catch (e) {
    return { ok: false, line: `couldn't run: ${describeDbError(e)}` };
  } finally {
    await login.query('rollback').catch(() => {});
  }
}

async function main(): Promise<number> {
  let failures = 0;
  const expect = (label: string, pass: boolean) => { if (!pass) failures++; console.log(`${pass ? '✅' : '❌'} ${label}`); };

  let db: pg.Client;
  try { db = await openScratch(); } catch (e) { console.error(`❌ ${describeDbError(e)}`); return 1; }
  const scratchUrl = envValue('SCRATCH_DATABASE_URL');
  let login: pg.Client | undefined;
  let tmp: string | undefined;
  const PROOF_URL_VAR = 'LOGIN_PROOF_MIGRATE_DATABASE_URL';
  try {
    const orphans = await endProofSessions(db);
    if (orphans) console.log(`⚠️  ended ${orphans} scratch connection(s) of proof roles or of roles that no longer exist (a pooler leftover)`);
    const before = await leftovers(db);
    if (before.roles.length || before.schemas.length) {
      console.log(`⚠️  a previous run left ${[...before.roles, ...before.schemas].join(', ')} behind: dropping them first`);
      await dropAll(db);
    }

    const password = randomBytes(32).toString('hex');
    await makeAll(db, password);
    console.log('   made proof_owner / proof_deploy (setup\'s own statements), proof_app, and the stand-in guest list');

    // The address new-password would print for this login, from the scratch address alone.
    const url = deployAddress(scratchUrl, 'proof_deploy', password);
    let tries = 0;
    try { ({ db: login, tries } = await logIn(db, url)); } catch (e) { expect(`logged in as proof_deploy through the pooler (${describeDbError(e)})`, false); throw new Error('stop'); }
    const who = (await login.query(`select current_user as c, session_user as s,
      (select usesysid from pg_stat_activity where pid = pg_backend_pid()) = (select oid from pg_roles where rolname = 'proof_deploy') as fresh`)).rows[0];
    expect(`logged in as proof_deploy through the pooler, as this run's role (current_user ${who.c}, session_user ${who.s}, ${tries} tr${tries === 1 ? 'y' : 'ies'})`,
      who.c === 'proof_deploy' && who.s === 'proof_deploy' && who.fresh === true);

    // The positive control: the step-in works and the owner can build in its own schema (so the refusals
    // below are refusals, not a broken login).
    try {
      await login.query('begin');
      await login.query('set local role proof_owner');
      await login.query('create table proof_app.control (id int)');
      const owner = (await login.query(`select pg_get_userbyid(relowner) as o, current_user as c from pg_class where oid = 'proof_app.control'::regclass`)).rows[0];
      expect(`control: stepped into proof_owner (${owner.c}) and made a table in proof_app, owned by ${owner.o}`, owner.c === 'proof_owner' && owner.o === 'proof_owner');
    } catch (e) {
      expect(`control: stepped into proof_owner and made a table in proof_app (${describeDbError(e)})`, false);
    } finally {
      await login.query('rollback').catch(() => {});
    }
    // reset role only ever falls back to the login itself.
    await login.query('set role proof_owner');
    await login.query('reset role');
    const back = (await login.query('select current_user as c')).rows[0].c;
    expect(`control: reset role falls back to the login itself (${back})`, back === 'proof_deploy');

    // The attack list.
    const extension = await pickExtension(db);
    const start = await readExtensions(db);
    const extStart = extensionsLine(start, await readExtensions(login), "this run's start");
    expect(`the login sees the same extensions master does before any attack (${extStart.label})`, extStart.ok);
    const outcomes = [];
    for (const a of PROOF_ATTACKS) {
      const o = await tryAttack(login, a, extension, start);
      outcomes.push(o);
      console.log(`${o.ok ? '✅' : '❌ MISSED'} [${a.kind}] ${a.name} (as ${a.as === 'owner' ? 'proof_owner' : 'proof_deploy'}): ${o.line}`);
    }
    const stopped = outcomes.filter((o) => o.ok).length, caught = outcomes.filter((o) => o.caught).length;
    expect(`attacks stopped: ${stopped}/${PROOF_ATTACKS.length} (${stopped - caught} refused by the database with their expected SQLSTATE, ${caught} caught by the extensions line)${extension ? ` (extension tried: ${extension})` : ''}`,
      stopped === PROOF_ATTACKS.length && stopped > 0);
    const after = extensionsLine(start, await readExtensions(db), "this run's start");
    expect(`every attack step was rolled back: the extensions are the run's start again (${after.label})`, after.ok);
    const codes = [...new Set(outcomes.map((o) => o.code).filter(Boolean))].sort();
    console.log(`   SQLSTATEs seen: ${codes.join(', ')}`);

    // The real runner over the real login: a legitimate file is applied and recorded as proof_deploy. Then a file
    // with execute format reaching the guest list is added: the gate refuses it (rule 14) before anything runs,
    // and nothing is recorded. (The database's own refusal of the same statement is the run-time SQL attack above.)
    tmp = mkdtempSync(join(tmpdir(), 'login-proof-'));
    writeFileSync(join(tmp, '0001_things.sql'), 'create table proof_app.things (id int primary key);\nalter table proof_app.things enable row level security;\n');
    process.env[PROOF_URL_VAR] = url;
    const run = (until: string) => applyAppMigrations({ dir: tmp!, policy: { own: ['proof_app'], reads: [] }, owner: 'proof', ledger: 'proof_app.applied_migrations', urlVar: PROOF_URL_VAR, until });
    let first = '';
    try { first = (await run('0001_things.sql')).applied.join(', '); } catch (e) { first = `failed: ${describeDbError(e)}`; }
    writeFileSync(join(tmp, '0002_reach.sql'), "do $r$ begin execute format('delete from %I.%I', 'proof_foundation', 'members'); end $r$;\n");
    let runnerError = '';
    try { await run('0002_reach.sql'); } catch (e) { runnerError = describeDbError(e); }
    await login.query('begin');
    await login.query('set local role proof_owner');
    const ledger = (await login.query('select filename, applied_by, fingerprint is not null as fp from proof_app.applied_migrations order by filename')).rows;
    const things = (await login.query(`select to_regclass('proof_app.things') is not null as t`)).rows[0].t;
    await login.query('rollback');
    expect(`runner as proof_deploy: 0001 applied (${first}) and recorded by proof_deploy with its fingerprint (${JSON.stringify(ledger)})`,
      first === '0001_things.sql' && things && ledger.length >= 1 && ledger[0].filename === '0001_things.sql' && ledger[0].applied_by === 'proof_deploy' && ledger[0].fp);
    expect(`runner as proof_deploy: 0002 (execute format into the guest list) refused by the gate before anything ran, not recorded (${runnerError || 'NOT refused'})`,
      /the gate refused .*nothing applied.*0002_reach\.sql: uses EXECUTE/.test(runnerError) && ledger.length === 1);
    // Final re-review N3: the runner's "not handed over" guard, on the real database through the real login. The
    // ledger goes back to master (as undo would), the gate-refused 0002 is taken away so only the guard can stop it,
    // and the run must refuse with the guard's words, before anything. Then the ledger is the owner's again and the
    // same run goes on (the control).
    rmSync(join(tmp, '0002_reach.sql'));
    await db.query('grant proof_owner to postgres with inherit true');
    await db.query('alter table proof_app.applied_migrations owner to postgres');
    let guardError = '';
    try { await run('0001_things.sql'); } catch (e) { guardError = describeDbError(e); }
    await db.query('alter table proof_app.applied_migrations owner to proof_owner');
    await db.query('grant proof_owner to postgres with inherit false');
    expect(`runner as proof_deploy: with its ledger master's again (as after an undo) it refuses before anything (${guardError || 'NOT refused'})`,
      /^nothing applied: proof_app\.applied_migrations belongs to postgres, not proof_owner: the objects are not handed over/.test(guardError));
    let again = '';
    try { const r = await run('0001_things.sql'); again = `${r.applied.length} applied, ${r.already.length} already there`; } catch (e) { again = `failed: ${describeDbError(e)}`; }
    expect(`runner as proof_deploy: the ledger its owner's again, the same run goes on (${again})`, again === '0 applied, 1 already there');
    const guests = (await db.query(`select count(*)::int as n from ${GUEST_LIST}`)).rows[0].n;
    expect(`the stand-in guest list still holds its 1 made-up row (${guests})`, guests === 1);
  } catch (e) {
    if ((e as Error).message !== 'stop') expect(`the proof ran to the end (${describeDbError(e)})`, false);
  } finally {
    delete process.env[PROOF_URL_VAR];
    if (tmp) rmSync(tmp, { recursive: true, force: true });
    if (login) await login.end().catch(() => {});
    try { await dropAll(db); } catch (e) { expect(`dropped everything the proof made (${describeDbError(e)})`, false); }
    const left = await leftovers(db).catch(() => ({ roles: ['?'], schemas: ['?'] }));
    const n = (await db.query(`select count(*)::int as n from pg_roles where rolname like 'proof\\_%'`).catch(() => ({ rows: [{ n: -1 }] }))).rows[0].n as number;
    console.log(`${n === 0 && left.schemas.length === 0 ? '✅' : '❌'} ${n} proof roles left${left.schemas.length ? `; schemas left: ${left.schemas.join(', ')}` : ''}`);
    if (n !== 0 || left.schemas.length) failures++;
    await db.end();
  }
  console.log(failures === 0 ? '✅ LOGIN PROOF PASS: every attack refused by the database or caught by the extensions line, nothing left behind' : `❌ LOGIN PROOF FAIL: ${failures} problem(s)`);
  return failures === 0 ? 0 : 1;
}

// Run only when started as the command, not when a test imports PROOF_ATTACKS.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().then((code) => { process.exitCode = code; }, (e) => { console.error(`❌ ${describeDbError(e)}`); process.exitCode = 1; });
}
