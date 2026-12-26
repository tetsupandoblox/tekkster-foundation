// db:roles (migration-safety design §5.1, §5.2, §5.7, §8): the SQL it runs, built here and tested in
// test/roles.test.ts. No database here except onSupabaseProblem's one read: roles-cli.ts carries these out,
// as master, in one transaction.
//
//   setupSql()       L1: two roles per app (six for the three seed apps; no passwords), the sign-in chokepoints, the ledgers and their new columns,
//                    each owner's "start locked" default, create on public for the two owners that live there (VehicleComparo's
//                    only until the handover), and no temporary objects for everyone.
//   CLOSING_SQL      two rights taken back for good, once every app migration that makes something in public has run.
//   handoverSql(map) L3: every entry of the ownership map handed to its <owner>_owner.
//   undoSql(map)     L3's undo: the same entries, back to postgres.
//   passwordSql()    a deploy login's password, stored as a SCRAM verifier (the password itself never reaches the
//                    database, or its logs).
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { OWNERSHIP } from '../../db/roles/ownership';
import { snapshotOf } from './run';

// The three apps the foundation was built with: the CODE SEED list. Since foundation 0007 the app list is data
// (foundation.apps); src/db/ownership-source.ts reads it, and every online reader takes the loaded map and walks
// ownersOf(map), so a fourth app needs no change here. These three are what the offline readers keep (the file gate,
// GATE_CONTEXT) and what the table's seed rows must equal (seedDrift).
export const OWNERS = ['foundation', 'palimpath', 'vehiclecomparo'] as const;
export type Owner = string;
export interface OwnershipMap { schemas: Record<Owner, string[]>; publicObjects: Record<Owner, string[]>; ledgers: Record<Owner, string> }
// The apps a map names, in its order (the foundation first, as both sources give it).
export const ownersOf = (map: OwnershipMap): Owner[] => Object.keys(map.ledgers);

// The chokepoints' SQL (design §5.7): part of setup, never a migration.
export const CHOKEPOINTS_FILE = fileURLToPath(new URL('../../db/signin/chokepoints.sql', import.meta.url));

// Only these owners live in public (VehicleComparo's tables, the foundation's wrappers): design §5.2's bridges
// onto what no owner role owns, granted by master. The foundation's stays: its wrappers live there. VehicleComparo's is for
// a first install: setup gives it until the handover has moved its objects, and CLOSING_SQL takes it back after.
const VC_OWNER = 'vehiclecomparo_owner';

// Nobody needs a temporary object here, so everyone's right to make one (Postgres gives it to PUBLIC in every new
// database) is taken back. The database's owner (master) keeps its own.
const NO_TEMPORARY = `do $closing$
begin
  execute pg_catalog.format('revoke temporary on database %I from public', pg_catalog.current_database());
end $closing$`;

// The closing (0.8.2): run by master, after the handover and before foundation 0012; safe to run twice. Step C2 of
// "Foundation 0.8.2: going live" (docs/database.md) holds the same two in plain SQL, and the scratch suite proves they
// do the same. Each app's rehearsal runs this list at the same place.
export const CLOSING_SQL: readonly string[] = [
  NO_TEMPORARY,
  `do $closing$
begin
  if pg_catalog.to_regrole('${VC_OWNER}') is not null then
    revoke create on schema public from ${VC_OWNER};
  end if;
end $closing$`,
];

// Setup never gives back what the closing took: VehicleComparo's owner gets create on public only while it owns nothing
// there. That is a first install, or the time after an undo: "alter ... owner to" needs the new owner to hold the right.
const CREATE_UNTIL_HANDOVER = `do $create$
begin
  if not exists (select 1 from pg_catalog.pg_class where relnamespace = 'public'::pg_catalog.regnamespace and relowner = pg_catalog.to_regrole('${VC_OWNER}'))
     and not exists (select 1 from pg_catalog.pg_proc where pronamespace = 'public'::pg_catalog.regnamespace and proowner = pg_catalog.to_regrole('${VC_OWNER}'))
     and not exists (select 1 from pg_catalog.pg_type where typnamespace = 'public'::pg_catalog.regnamespace and typowner = pg_catalog.to_regrole('${VC_OWNER}')) then
    grant create on schema public to ${VC_OWNER};
  end if;
end $create$`;

// Splits a SQL file into its statements: on top-level semicolons only (not inside 'strings', "names" or
// $tag$ bodies $tag$), with -- comments dropped. Enough for the files db:roles runs (no /* */ comments).
export function splitSql(text: string): string[] {
  const out: string[] = [];
  let cur = '', i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '-' && text[i + 1] === '-') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < text.length && !(text[j] === ch && text[j + 1] !== ch)) j += text[j] === ch ? 2 : 1;
      cur += text.slice(i, j + 1); i = j + 1; continue;
    }
    const tag = ch === '$' ? text.slice(i).match(/^\$[A-Za-z_]*\$/)?.[0] : undefined;
    if (tag) {
      const end = text.indexOf(tag, i + tag.length);
      const stop = end === -1 ? text.length : end + tag.length;
      cur += text.slice(i, stop); i = stop; continue;
    }
    if (ch === '/' && text[i + 1] === '*') throw new Error('splitSql: /* */ comments are not supported here: use --');
    if (ch === ';') { if (cur.trim()) out.push(cur.trim()); cur = ''; i++; continue; }
    cur += ch; i++;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.map((s) => s.replace(/[ \t]+$/gm, ''));
}

// A role is created only if missing. If it exists with powers it must never have (login on an owner, any
// superuser-like power, row-rule skipping, inheriting), setup stops rather than keep it.
function roleSql(role: string, login: boolean): string {
  const wrong = `rolsuper or rolcreaterole or rolcreatedb or rolreplication or rolbypassrls or rolinherit${login ? '' : ' or rolcanlogin'}`;
  return `do $roles$
begin
  if not exists (select 1 from pg_roles where rolname = '${role}') then
    create role ${role} ${login ? 'login' : 'nologin'} noinherit nobypassrls;
  elsif exists (select 1 from pg_roles where rolname = '${role}' and (${wrong})) then
    raise exception 'db:roles: role ${role} already exists with powers it must not have: fix it by hand (phrasebook), then run again';
  end if;
end $roles$`;
}

// An owner's ledger, found through the catalog (see ledgerSql).
function ledgerOid(ledger: string): string {
  const [schema, table] = ledger.split('.');
  return `(select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = '${schema}' and c.relname = '${table}')`;
}

// The ledger and its new columns, made only if missing, so a second run (or one after the handover, when
// master no longer owns them) changes nothing.
function ledgerSql(owner: Owner, ledger: string): string[] {
  const [schema, table] = ledger.split('.');
  // SUNSET(leaving-supabase): Supabase's pg_read_all_data membership of master is deliberately not relied on: each bridge is explicit (register entry 5).
  // Found through the catalog, never by naming schema.table: after the handover master has no rights on the app
  // schemas (only Supabase's pg_read_all_data, which db:roles must not lean on), and naming needs usage. The
  // alter and grant below name it only when something is missing, i.e. before the handover, while master owns it.
  const oid = ledgerOid(ledger);
  const col = (c: string) => `do $ledger$
begin
  if not exists (select 1 from pg_attribute where attrelid = ${oid} and attname = '${c}' and not attisdropped) then
    alter table ${ledger} add column ${c} text;
  end if;
end $ledger$`;
  return [
    `create schema if not exists ${schema}`,
    // The same shape every runner has always made (filename, applied_at), when no runner has made it yet.
    `do $ledger$
begin
  if not exists (select 1 from pg_tables where schemaname = '${schema}' and tablename = '${table}') then
    create table ${ledger} (
      filename   text primary key,
      applied_at timestamptz not null default now());
    revoke all on ${ledger} from public, anon, authenticated, service_role;
  end if;
end $ledger$`,
    col('fingerprint'),
    col('applied_by'),
    ledgerGrantSql(owner, ledger),
  ];
}

// The runner reads its ledger and records each file stepped into the owner (src/db/run.ts fileStepSql). Granted
// only where missing: after the handover the owner holds them as owner, and a second run changes nothing.
function ledgerGrantSql(owner: Owner, ledger: string): string {
  const [schema] = ledger.split('.');
  const oid = ledgerOid(ledger);
  return `do $ledger$
begin
  if not has_schema_privilege('${owner}_owner', (select oid from pg_namespace where nspname = '${schema}'), 'usage') then
    grant usage on schema ${schema} to ${owner}_owner;
  end if;
  if not (has_table_privilege('${owner}_owner', ${oid}, 'select') and has_table_privilege('${owner}_owner', ${oid}, 'insert')) then
    grant select, insert on ${ledger} to ${owner}_owner;
  end if;
end $ledger$`;
}

// One owner/deploy pair, exactly as setup makes one for every app (design §5.1): the owner and the login,
// the login's step-in (never inheriting), master's step-in, and the owner's "new functions start locked" default.
// Kept apart so the login proof (scripts/login-proof.ts) makes its throwaway pair with the same statements.
export function pairSql(name: string): { roles: string[]; grants: string[]; defaults: string[] } {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error(`pairSql: ${JSON.stringify(name)} must be a plain lower-case name`);
  return {
    roles: [roleSql(`${name}_owner`, false), roleSql(`${name}_deploy`, true)],
    // SUNSET(leaving-supabase): master is the role named postgres: it may step into every owner (register entry 4).
    grants: [`grant ${name}_owner to ${name}_deploy with inherit false, set true`, `grant ${name}_owner to postgres with set true, inherit false`],
    // Set as the owner itself: master can't change another role's defaults without inheriting it.
    defaults: [`set role ${name}_owner`, `alter default privileges for role ${name}_owner revoke execute on functions from public`, 'reset role'],
  };
}

// design §6.1: what every app owner holds on the foundation, by the migration that adds each part. `plain` is the
// signature Postgres looks up; `named` is the spelling the migration-safety check reads back (argument names included).
// bridges.ts builds standardBridges() from this list, and setupSql grants it to a new app, so the two cannot differ.
export const STANDARD_FUNCTIONS: { file: '0006' | '0007' | '0008'; plain: string; named: string }[] = [
  ...['is_member', 'my_member', 'current_email', 'directory'].map((f) => ({ file: '0006' as const, plain: `foundation.${f}()`, named: `foundation.${f}()` })),
  { file: '0007', plain: 'foundation.can(text,text)', named: 'foundation.can(app text, capability text)' },
  { file: '0007', plain: 'foundation.can_use(text)', named: 'foundation.can_use(app text)' },
  { file: '0008', plain: 'foundation.declare(text,jsonb)', named: 'foundation.declare(app text, declaration jsonb)' },
];

// A new app's standard bridges (usage on foundation, execute on the foundation's functions), granted only where the
// function exists and the owner doesn't hold it yet, so a second run or a database not yet at 0008 changes nothing.
// Who grants matters: before the handover master owns the schema and the functions and grants them itself. AFTER the
// handover foundation_owner owns them and master holds no grant option, so a grant made as master would fail and abort
// the whole setup of a brand-new app. So each grant is made as the object's owner when that is foundation_owner:
// master steps into it (setup's step 2 lets master do that) and steps back to the role it was before.
function standardBridgesSql(owner: Owner): string {
  const fns = STANDARD_FUNCTIONS.map((f) => `'${f.plain}'`).join(', ');
  return `do $std$
declare
  f text;
  p regprocedure;
  me text := current_user;
  fo oid := to_regrole('foundation_owner');
  stepped boolean;
begin
  if to_regnamespace('foundation') is not null and not has_schema_privilege('${owner}_owner', to_regnamespace('foundation'), 'usage') then
    stepped := fo is not null and (select nspowner from pg_namespace where nspname = 'foundation') = fo;
    if stepped then execute 'set local role foundation_owner'; end if;
    grant usage on schema foundation to ${owner}_owner;
    if stepped then execute format('set local role %I', me); end if;
  end if;
  foreach f in array array[${fns}] loop
    p := to_regprocedure(f);
    if p is not null and not has_function_privilege('${owner}_owner', p, 'execute') then
      stepped := fo is not null and (select proowner from pg_proc where oid = p) = fo;
      if stepped then execute 'set local role foundation_owner'; end if;
      execute format('grant execute on function %s to ${owner}_owner', p);
      if stepped then execute format('set local role %I', me); end if;
    end if;
  end loop;
end $std$`;
}

// opts.standardBridges: the foundation's apps table exists (0007 is applied), so the apps in the map beyond the
// foundation get their standard bridges here. The seed apps' were granted by the migrations; for them this changes nothing.
export function setupSql(map: OwnershipMap = OWNERSHIP, opts: { standardBridges?: boolean } = {}): string[] {
  const sql: string[] = [];
  const owners = ownersOf(map);
  const pairs = owners.map((o) => pairSql(o));
  // 1. The roles, with no passwords (new-password sets each deploy login's, shown once).
  for (const p of pairs) sql.push(...p.roles);
  // 2. Each deploy login may only step into its own owner. Master may step into every owner (handover,
  // break-glass), never inheriting its rights by default.
  for (const p of pairs) sql.push(...p.grants);
  // 3. The sign-in chokepoints (design §5.7), master-owned.
  sql.push(...splitSql(readFileSync(CHOKEPOINTS_FILE, 'utf8')));
  // 4. The ledgers.
  for (const o of owners) sql.push(...ledgerSql(o, map.ledgers[o]));
  // 5. "New functions start locked", for what each owner will create (defaults apply only to objects made by the
  // role that set them).
  for (const p of pairs) sql.push(...p.defaults);
  // 6. The bridges onto what no owner role owns (design §5.2): create on public, VehicleComparo's only until the handover.
  // And nobody makes temporary objects.
  sql.push('grant create on schema public to foundation_owner', CREATE_UNTIL_HANDOVER, NO_TEMPORARY);
  // 7. The standard bridges of every app but the foundation (design §6.1).
  if (opts.standardBridges) for (const o of owners) if (o !== 'foundation') sql.push(standardBridgesSql(o));
  return sql;
}

// ---- handover and undo ----

const PLAIN = /^[a-z_][a-z0-9_]*$/;
// Never handed to an owner: master's, Supabase's and Postgres's own schemas.
const NOT_HANDED_OVER = new Set(['public', 'foundation_signin', 'auth', 'storage', 'realtime', 'extensions', 'graphql', 'graphql_public',
  'vault', 'pgbouncer', 'supabase_functions', 'supabase_migrations', 'net', 'cron', 'information_schema']);

function mapProblems(map: OwnershipMap): void {
  const seen = new Map<string, Owner>();
  for (const o of ownersOf(map)) {
    if (!PLAIN.test(o)) throw new Error(`ownership map: the app id ${JSON.stringify(o)} must be a plain lower-case name`);
    for (const [kind, names] of [['schema', map.schemas[o] ?? []], ['public', map.publicObjects[o] ?? []]] as const) {
      for (const n of names) {
        if (!PLAIN.test(n)) throw new Error(`ownership map: ${JSON.stringify(n)} (${o}) must be a plain lower-case name`);
        if (kind === 'schema' && (NOT_HANDED_OVER.has(n) || n.startsWith('pg_')))
          throw new Error(`ownership map: schema ${n} (${o}) can't be handed over: it is master's, Supabase's or Postgres's own`);
        const key = `${kind} ${n}`;
        if (seen.has(key)) throw new Error(`ownership map: ${key} is listed for two owners (${seen.get(key)} and ${o})`);
        seen.set(key, o);
      }
    }
  }
}

// What moves with a schema, and how each kind is named in "alter … owner to". Extension members stay with their
// extension; a table's own sequences, indexes and row types move with the table.
const NOT_EXTENSION = (cls: string, oid: string) =>
  `not exists (select 1 from pg_depend d where d.classid = '${cls}'::regclass and d.objid = ${oid} and d.deptype = 'e')`;
const REL_KIND = `case r.relkind when 'v' then 'view' when 'm' then 'materialized view' when 'f' then 'foreign table' when 'S' then 'sequence' else 'table' end`;
const PROC_KIND = `case r.prokind when 'p' then 'procedure' when 'a' then 'aggregate' else 'function' end`;
const TYPE_KIND = `case r.typtype when 'd' then 'domain' else 'type' end`;
const RELATIONS = (where: string) => `select c.relkind, format('%I.%I', n.nspname, c.relname) as name
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where ${where} and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
      and not (c.relkind = 'S' and exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid
                                             and d.refclassid = 'pg_class'::regclass and d.deptype in ('a', 'i')))
      and ${NOT_EXTENSION('pg_class', 'c.oid')}`;
// Functions by their full signature (regprocedure), so an overload can never be mistaken for another.
const PROCS = (where: string) => `select p.prokind, p.oid::regprocedure::text as name from pg_proc p
    where ${where} and ${NOT_EXTENSION('pg_proc', 'p.oid')}`;
// Stand-alone types only: enums, domains, ranges and composite types made by "create type" (not a table's row type).
const TYPES = (where: string) => `select t.typtype, t.oid::regtype::text as name from pg_type t
    where ${where} and (t.typtype in ('e', 'd', 'r')
                        or (t.typtype = 'c' and (select c.relkind from pg_class c where c.oid = t.typrelid) = 'c'))
      and ${NOT_EXTENSION('pg_type', 't.oid')}`;

function schemaEntrySql(schema: string, target: string): string {
  return `do $handover$
declare
  entry constant text := '${schema}';
  target constant text := '${target}';
  r record;
begin
  if to_regrole(target) is null then
    raise exception 'db:roles: role % does not exist: run db:roles setup first', target;
  end if;
  if to_regnamespace(entry) is null then
    raise exception 'db:roles: schema % (in the ownership map) does not exist', entry;
  end if;
  -- Only what isn't the target's yet: "alter … owner" checks ownership even when nothing would change, so a
  -- second run (or an undo after a partial one) must skip what has already moved.
  if (select nspowner from pg_namespace where nspname = entry) <> to_regrole(target) then
    execute format('alter schema %I owner to %I', entry, target);
  end if;
  for r in ${RELATIONS('n.nspname = entry and c.relowner <> to_regrole(target)')} loop
    execute format('alter %s %s owner to %I', ${REL_KIND}, r.name, target);
  end loop;
  for r in ${PROCS('p.pronamespace = to_regnamespace(entry) and p.proowner <> to_regrole(target)')} loop
    execute format('alter %s %s owner to %I', ${PROC_KIND}, r.name, target);
  end loop;
  for r in ${TYPES('t.typnamespace = to_regnamespace(entry) and t.typowner <> to_regrole(target)')} loop
    execute format('alter %s %s owner to %I', ${TYPE_KIND}, r.name, target);
  end loop;
end $handover$`;
}

function publicEntrySql(name: string, target: string): string {
  const pub = `'public'::regnamespace`;
  return `do $handover$
declare
  entry constant text := '${name}';
  target constant text := '${target}';
  matches int;
  r record;
begin
  select (select count(*) from (${RELATIONS(`c.relnamespace = ${pub} and c.relname = entry`)}) a)
       + (select count(*) from (${PROCS(`p.pronamespace = ${pub} and p.proname = entry`)}) b)
       + (select count(*) from (${TYPES(`t.typnamespace = ${pub} and t.typname = entry`)}) c)
    into matches;
  if to_regrole(target) is null then
    raise exception 'db:roles: role % does not exist: run db:roles setup first', target;
  end if;
  if matches = 0 then
    raise exception 'db:roles: public.% (in the ownership map) matches no object', entry;
  elsif matches > 1 then
    raise exception 'db:roles: public.% (in the ownership map) matches % objects: an overload? Name each one', entry, matches;
  end if;
  for r in ${RELATIONS(`c.relnamespace = ${pub} and c.relname = entry and c.relowner <> to_regrole(target)`)} loop
    execute format('alter %s %s owner to %I', ${REL_KIND}, r.name, target);
  end loop;
  for r in ${PROCS(`p.pronamespace = ${pub} and p.proname = entry and p.proowner <> to_regrole(target)`)} loop
    execute format('alter %s %s owner to %I', ${PROC_KIND}, r.name, target);
  end loop;
  for r in ${TYPES(`t.typnamespace = ${pub} and t.typname = entry and t.typowner <> to_regrole(target)`)} loop
    execute format('alter %s %s owner to %I', ${TYPE_KIND}, r.name, target);
  end loop;
end $handover$`;
}

// One statement per entry, in the map's order: each owner's schemas, then its public objects.
function entriesSql(map: OwnershipMap, targetOf: (o: Owner) => string): string[] {
  mapProblems(map);
  return ownersOf(map).flatMap((o) => [
    ...(map.schemas[o] ?? []).map((s) => schemaEntrySql(s, targetOf(o))),
    ...(map.publicObjects[o] ?? []).map((n) => publicEntrySql(n, targetOf(o))),
  ]);
}

// The chokepoints' bridge (design §5.7). forget_sign_in_records is master's and re-checks the guest list itself;
// once the handover gives the guest list to foundation_owner, master has no right left on it (Postgres moves the
// old owner's rights to the new one). So its new owner grants master exactly that read, as itself, after it
// owns it. Named, not left to Supabase's pg_read_all_data membership of master.
// SUNSET(leaving-supabase): the re-check still relies on master skipping the guest list's row rules (Supabase
// makes postgres bypassrls); on a database we control, the chokepoints fold back into foundation functions.
const CHOKEPOINT_BRIDGE = [
  'set role foundation_owner',
  'grant usage on schema foundation to postgres',
  'grant select on foundation.members to postgres',
  'reset role',
];
// Undo takes back only that grant, before ownership goes back (after it, master owns the list again anyway), and
// only while foundation_owner owns the guest list (found through the catalog): so undo before any handover, or
// twice, changes nothing. It runs after master may act as foundation_owner (undo's inherit grants): a revoke by a
// role holding the owner's rights is made as the owner, so it takes back exactly what foundation_owner granted.
const CHOKEPOINT_UNBRIDGE = `do $unbridge$
begin
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'foundation' and c.relname = 'members' and c.relowner = to_regrole('foundation_owner')) then
    revoke select on foundation.members from postgres;
    revoke usage on schema foundation from postgres;
  end if;
end $unbridge$`;

// The adopted guest-list functions the apps call (design §5.2, §5.3), by their full signature. VehicleComparo
// wrote them and revoked execute from everyone but signed-in visitors, so once each app's own functions belong to
// its owner role, those that call these need the bridge. No foundation migration can grant it: on an empty
// database they don't exist. So their new owner grants it here, right after adopting them, as itself.
// Each is skipped where it doesn't exist (scratch, a future app's own database) or isn't foundation_owner's (yet),
// and where both app owners already hold it: a second run changes nothing.
// (These two are the seed apps' own history, VehicleComparo's functions: a later app gets only the standard bridges.)
export const ADOPTED_CALLED = ['public.is_member()', 'public.can_administer()'];
const ADOPTED_LOOP = (body: string) => `declare
  f text;
  p regprocedure;
begin
  foreach f in array array[${ADOPTED_CALLED.map((f) => `'${f}'`).join(', ')}] loop
    if to_regprocedure(f) is not null then
      p := to_regprocedure(f);
      if exists (select 1 from pg_proc where oid = p and proowner = to_regrole('foundation_owner'))${body}
      end if;
    end if;
  end loop;
end`;
const ADOPTED_BRIDGE = [
  'set role foundation_owner',
  `do $adopted$
${ADOPTED_LOOP(`
         and not (has_function_privilege('palimpath_owner', p, 'execute') and has_function_privilege('vehiclecomparo_owner', p, 'execute')) then
        execute format('grant execute on function %s to palimpath_owner, vehiclecomparo_owner', p);`)} $adopted$`,
  'reset role',
];
// Undo takes back exactly that grant, while foundation_owner still owns each one (so undo before any handover, or
// twice, changes nothing), as master holding foundation_owner's rights (so it is revoked as the grantor).
const ADOPTED_UNBRIDGE = `do $unadopted$
${ADOPTED_LOOP(` then
        execute format('revoke execute on function %s from palimpath_owner, vehiclecomparo_owner', p);`)} $unadopted$`;

// The handover's first statement (final review I1): a precondition, not an ordering. After the handover
// foundation.current_email() and foundation.forget_sign_in() belong to foundation_owner, which has no right on the
// sign-in records: only 0006's bodies (which ask the master-owned chokepoints) keep working. Run before 0006 (L3
// before L2), every guest of both apps would be locked out of sign-in. So it refuses unless what 0006 makes is
// really there: both chokepoints, foundation_owner's right to run them, and the two bodies that call them. It reads
// the function bodies, not the ledger: a ledger row says a file ran, the body says what the database does now.
export const HANDOVER_PRECONDITION = `do $precondition$
declare
  who text := (select p.prosrc from pg_proc p where p.oid = to_regprocedure('foundation.current_email()'));
  leaving text := (select p.prosrc from pg_proc p where p.oid = to_regprocedure('foundation.forget_sign_in()'));
begin
  if to_regprocedure('foundation_signin.my_verified_email()') is null
     or to_regprocedure('foundation_signin.forget_sign_in_records(uuid, text)') is null
     or to_regrole('foundation_owner') is null then
    raise exception 'db:roles handover refused, nothing written: the sign-in chokepoints or the owner roles do not exist yet. Run L1 first (npm run db:roles -- setup)';
  end if;
  if not has_function_privilege('foundation_owner', 'foundation_signin.my_verified_email()', 'execute')
     or not has_function_privilege('foundation_owner', 'foundation_signin.forget_sign_in_records(uuid, text)', 'execute') then
    raise exception 'db:roles handover refused, nothing written: foundation_owner may not run the sign-in chokepoints. Run L1 again (npm run db:roles -- setup)';
  end if;
  if who is null or position('foundation_signin.my_verified_email' in who) = 0
     or leaving is null or position('foundation_signin.forget_sign_in_records' in leaving) = 0 then
    raise exception 'db:roles handover refused, nothing written: foundation migration 0006 has not run here (current_email and forget_sign_in still read the sign-in records themselves, which they could not do after the handover). Run L2 first (npm run db:foundation)';
  end if;
end $precondition$`;

export function handoverSql(map: OwnershipMap): string[] {
  return [HANDOVER_PRECONDITION, ...entriesSql(map, (o) => `${o}_owner`), ...CHOKEPOINT_BRIDGE, ...ADOPTED_BRIDGE];
}

// Master may step into each owner but doesn't inherit its rights, and changing an owned object's owner needs
// them: so the undo inherits each owner for its own transaction only, and puts it back after.
// SUNSET(leaving-supabase): undo hands everything back to the role named postgres (register entry 4).
export function undoSql(map: OwnershipMap): string[] {
  const entries = entriesSql(map, () => 'postgres');
  return [
    ...ownersOf(map).map((o) => `grant ${o}_owner to postgres with inherit true`),
    CHOKEPOINT_UNBRIDGE,
    ADOPTED_UNBRIDGE,
    ...entries,
    // At the handover each owner's own rights on its ledger (setup's grant) fold into its rights as owner, and
    // those go back to master with ownership: give them back, exactly as setup does, or no runner could read or
    // record its ledger after an undo. (Found on scratch, Task 4 Step 5.) Guarded, so undo twice changes nothing.
    ...ownersOf(map).map((o) => ledgerGrantSql(o, map.ledgers[o])),
    ...ownersOf(map).map((o) => `grant ${o}_owner to postgres with inherit false`),
  ];
}

// ---- passwords ----

// SCRAM-SHA-256 (RFC 5802/7677), as Postgres stores it. Sent as a verifier, the password itself never reaches the
// database, its statement log, or its error messages. Passwords here are hex, so SASLprep changes nothing.
function scramVerifier(password: string): string {
  const salt = randomBytes(16), iterations = 4096;
  const salted = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  const clientKey = createHmac('sha256', salted).update('Client Key').digest();
  const storedKey = createHash('sha256').update(clientKey).digest();
  const serverKey = createHmac('sha256', salted).update('Server Key').digest();
  return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`;
}

export function passwordSql(role: string, password: string, apps: readonly string[] = OWNERS): string {
  if (!apps.some((o) => role === `${o}_deploy`)) throw new Error(`new-password: ${JSON.stringify(role)} is not a deploy login (${apps.map((o) => `${o}_deploy`).join(', ')})`);
  return loginPasswordSql(role, password);
}

// The statement itself, for any *_deploy login: passwordSql for every app's real deploy login, and the login proof's
// throwaway proof_deploy.
export function loginPasswordSql(role: string, password: string): string {
  if (!/^[a-z][a-z0-9_]*_deploy$/.test(role)) throw new Error(`new-password: ${JSON.stringify(role)} is not a deploy login`);
  if (!/^[0-9a-f]{64}$/.test(password)) throw new Error('new-password: a password must be 32 random bytes, written as 64 lower-case hex characters');
  return `alter role ${role} with login password '${scramVerifier(password)}'`;
}

// The master address with its user and password swapped for a deploy login's: db:roles new-password's paste
// line, and the login proof's throwaway login. The pooler's user is <role>.<project>; a direct address's is the
// bare role.
// SUNSET(leaving-supabase): the pooler's user is <role>.<project-ref>; a direct address uses the bare role (register entry 3).
export function deployAddress(masterUrl: string, role: string, password: string): string {
  const u = new URL(masterUrl);
  const suffix = decodeURIComponent(u.username).split('.').slice(1).join('.');
  u.username = suffix ? `${role}.${suffix}` : role;
  u.password = password;
  return u.toString();
}

// Every live command asks the owner to type go. The answer must come from a terminal: with no terminal on standard
// input the question can't be answered (the shell an agent runs commands in has none, so a ! line in Claude Code
// would wait forever, tried 10 Dec 2026), and "echo go |" would answer it with nothing asked. This is an accident
// guard, not a lock: a program that fakes a terminal (script, expect) could still answer it.
export function confirmLiveProblem(o: { stdinIsTTY: boolean | undefined }): string | null {
  if (o.stdinIsTTY === true) return null;
  return 'nothing written: a live db:roles command asks you to type go, so it runs only in a terminal you are typing in: run it in your own terminal';
}

// new-password shows the password once. On live it runs only when a person is reading the terminal: run by an
// agent, or piped to a file or log, the password (and the address line around it) would land where it must not,
// or be set and lost. A scratch rehearsal is rolled back and prints nothing secret.
export function newPasswordProblem(o: { scratch: boolean; isTTY: boolean | undefined }): string | null {
  if (o.scratch || o.isTTY === true) return null;
  return "nothing written: new-password shows the password once, so it runs only in a terminal a person is reading: run it in your own terminal";
}

// ---- one transaction ----

// Every db:roles command is exactly one begin...commit (or begin...rollback, on scratch or on any error): it
// applies completely or not at all (design §8). Kept apart from the command line so a test can watch the
// statements go by. `plan` runs inside the transaction (fingerprint reads the ledger there); `describe` names a
// failed statement for the error (never repeat a password statement: its text holds the verifier).
// opts.lockTimeout (live commands, final review M1): the handover's "alter … owner" waits for every table it moves.
// Behind a long query it would wait, and every visitor's query would queue behind IT. With a lock timeout it gives
// up instead (the whole command rolls back, nothing written) and the owner simply runs it again.
export const LIVE_LOCK_TIMEOUT = '5s';
// opts.isolation (final re-review N2): db:roles runs as REPEATABLE READ. Under Postgres's default (READ COMMITTED)
// every statement sees what others committed before it started, so a visitor's write landing between the handover
// check's "before" and "after" would look like a difference and refuse the handover for nothing. Under REPEATABLE
// READ every statement sees the one picture taken at the transaction's first query, plus this transaction's own
// changes (its made-up world, its trial handover): exactly what before and after must compare. SERIALIZABLE was
// not chosen: it adds commit-time aborts for read/write patterns this command doesn't need to guard, so the real
// handover could fail for nothing. The price of REPEATABLE READ: if a write probe or the step-down touches a row
// someone else changed after that picture, Postgres refuses it (40001), the check sees a difference and the whole
// command rolls back. Safe, and running it again is the answer.
export const ROLES_ISOLATION = 'repeatable read';
export async function runAsOneTransaction(
  db: Pick<pg.Client, 'query'>,
  plan: () => Promise<{ sql: string[]; params?: unknown[][]; secret?: string }>,
  opts: { rollbackAtEnd: boolean; describe: (index: number, sql: string) => string; failed: (what: string, e: unknown) => Error; lockTimeout?: string; isolation?: typeof ROLES_ISOLATION },
): Promise<{ done: number; secret?: string }> {
  if (opts.isolation !== undefined && opts.isolation !== ROLES_ISOLATION) throw new Error(`runAsOneTransaction: isolation ${JSON.stringify(opts.isolation)} must be ${ROLES_ISOLATION}`);
  await db.query(opts.isolation ? `begin isolation level ${opts.isolation}` : 'begin');
  let done = 0;
  try {
    await db.query("set local search_path = ''");
    if (opts.lockTimeout !== undefined) {
      if (!/^\d+(ms|s)$/.test(opts.lockTimeout)) throw new Error(`runAsOneTransaction: lockTimeout ${JSON.stringify(opts.lockTimeout)} must look like 5s or 500ms`);
      await db.query(`set local lock_timeout = '${opts.lockTimeout}'`);
    }
    const p = await plan();
    for (const [i, sql] of p.sql.entries()) {
      try {
        await db.query(sql, p.params?.[i]);
      } catch (e) {
        throw opts.failed(opts.describe(i, sql), e);
      }
      done++;
    }
    await db.query(opts.rollbackAtEnd ? 'rollback' : 'commit');
    return { done, secret: p.secret };
  } catch (e) {
    await db.query('rollback').catch(() => {});
    throw e;
  }
}

// ---- Supabase only ----

// SUNSET(leaving-supabase): the installer stops on anything but Supabase (design §5.8, layer 4), so a move to a
// new database can't skip the register. Null when this database is Supabase: the auth schema, its identities
// table and Supabase's sign-in service account all exist.
export async function onSupabaseProblem(db: pg.Client): Promise<string | null> {
  const r = (await db.query(`select
      to_regnamespace('auth') is not null as auth_schema,
      to_regclass('auth.identities') is not null as identities,
      exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') as auth_admin`)).rows[0] as Record<string, boolean>;
  if (r.auth_schema && r.identities && r.auth_admin) return null;
  return "This database isn't Supabase. Before going on, read docs/sunset-register.md, condition leaving-supabase: every entry there was built for Supabase and must be re-addressed.";
}

// ---- fingerprint (L4) ----

// The ledger rows still without a fingerprint, fingerprinted from the files on disk. Refuses if an applied file
// is missing, or a row already fingerprinted no longer matches its file.
export function fingerprintRows(dir: string, ledger: { filename: string; fingerprint: string | null }[]):
  { rows: { filename: string; sha256: string }[] } | { refuse: string } {
  const shaOf = new Map(snapshotOf(dir).map((f) => [f.file, f.sha256]));
  const rows: { filename: string; sha256: string }[] = [];
  for (const { filename, fingerprint } of [...ledger].sort((a, b) => (a.filename < b.filename ? -1 : 1))) {
    const sha = shaOf.get(filename);
    if (!sha) return { refuse: `${filename} was applied but is missing from ${dir}: nothing fingerprinted` };
    if (fingerprint === null) rows.push({ filename, sha256: sha });
    else if (fingerprint.toLowerCase() !== sha) return { refuse: `${filename} has changed since it was fingerprinted: nothing fingerprinted` };
  }
  return { rows };
}

// fingerprint: who owns a ledger, read from the catalog by schema and table name ($1, $2): no rights needed, so it
// works after the handover too, before stepping into the owner.
export const LEDGER_OWNER_SQL = `select pg_get_userbyid(c.relowner) as o from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = $1 and c.relname = $2`;

// ---- the command line ----

export type RolesArgs =
  | { command: 'setup'; scratch: boolean; changeSignInRule?: true }
  | { command: 'undo'; scratch: boolean }
  | { command: 'handover'; scratch: boolean; apps: string[] }
  | { command: 'fingerprint'; owner: Owner; scratch: boolean }
  | { command: 'new-password'; role: string; scratch: boolean };

// setup only: without it, setup stops when it would change a live sign-in function (src/db/sign-in-functions.ts).
const CHANGE_SIGN_IN_RULE = '--change-sign-in-rule';

export const ROLES_USAGE = 'db:roles <setup [--change-sign-in-rule] | handover APP-FOLDER... | undo | fingerprint OWNER | new-password ROLE> [--scratch]';

// anyApp (the command line): offline, any plain app name passes, because the apps beyond the three seeds are known only
// from the database. runRolesCommand then checks the name against the loaded app list (foundation.apps, or the code seed).
export function parseRolesArgs(argv: string[], opts: { anyApp?: boolean } = {}): RolesArgs | { problem: string } {
  const known = (name: string) => (opts.anyApp ? PLAIN.test(name) : (OWNERS as readonly string[]).includes(name));
  const scratch = argv.includes('--scratch');
  const forSetup = argv.find((a) => !a.startsWith('--')) === 'setup';
  const changeSignInRule = forSetup && argv.includes(CHANGE_SIGN_IN_RULE);
  const rest = argv.filter((a) => a !== '--scratch' && !(forSetup && a === CHANGE_SIGN_IN_RULE));
  const flags = rest.filter((a) => a.startsWith('--'));
  if (flags.length) return { problem: `unexpected ${flags.join(' ')}: ${ROLES_USAGE}` };
  const [command, arg, ...extra] = rest;
  // handover names the app folders whose probes it asks before and after (src/db/verified-handover.ts).
  if (command === 'handover') return { command, scratch, apps: rest.slice(1) };
  if (extra.length) return { problem: `unexpected ${extra.join(' ')}: ${ROLES_USAGE}` };
  if (command === 'setup' || command === 'undo') {
    if (arg !== undefined) return { problem: `${command} takes no name: ${ROLES_USAGE}` };
    return command === 'setup' && changeSignInRule ? { command, scratch, changeSignInRule } : { command, scratch };
  }
  if (command === 'fingerprint')
    return known(arg ?? '') ? { command, owner: arg!, scratch } : { problem: `fingerprint needs an app id (${opts.anyApp ? 'one of the apps in the app list' : OWNERS.join(', ')}): ${ROLES_USAGE}` };
  if (command === 'new-password')
    return /_deploy$/.test(arg ?? '') && known(arg!.replace(/_deploy$/, '')) ? { command, role: arg!, scratch } : { problem: `new-password needs a deploy login (${opts.anyApp ? '<app id>_deploy, for an app in the app list' : OWNERS.map((o) => `${o}_deploy`).join(', ')}): ${ROLES_USAGE}` };
  return { problem: ROLES_USAGE };
}

// Setup's stop: the names of the live sign-in functions that differ, and the version whose file they differ from.
export function signInRuleStop(names: string[], version: string): string {
  return `setup stopped, nothing written: it would change who is recognised at sign-in, in every app.
   These live functions differ from this folder's foundation (${version}): ${names.join(', ')}
   If you didn't mean to change the sign-in rule, stop here and tell Boswell. This folder may hold another version than the live database.
   Only if changing it is today's step: npm run db:roles -- setup ${CHANGE_SIGN_IN_RULE}`;
}

// ---- which folder (final review I5) ----

// Each app owner's package name, and the folder its checkout lives in under ~/tetsuapps.
export const APP_HOMES: Record<Owner, { pkg: string; folder: string }> = {
  palimpath: { pkg: 'palimpath', folder: 'MapsInteractiveFun' },
  vehiclecomparo: { pkg: 'vehiclecomparo', folder: 'VehicleComparo' },
};
// The owner whose app this folder is, from its package name (null: not one of the apps).
export function appOwnerOfPackage(pkgName: string | undefined): Owner | null {
  for (const [o, h] of Object.entries(APP_HOMES)) if (h.pkg === pkgName) return o as Owner;
  return null;
}

// fingerprint <owner> reads that owner's migration files from the folder it is run in (the foundation's come with
// the installed package, so from either app). Run from the other app's folder it would read the wrong files.
export function fingerprintFolderProblem(owner: Owner, pkgName: string | undefined): string | null {
  if (owner === 'foundation') return null;
  if (appOwnerOfPackage(pkgName) === owner) return null;
  return `nothing fingerprinted: fingerprint ${owner} reads ${owner}'s migration files, so it runs from its own folder: ${APP_HOMES[owner] ? `cd ~/tetsuapps/${APP_HOMES[owner].folder}` : `run it from the folder whose package.json names the app ${JSON.stringify(owner)}`} (this folder is ${pkgName ? `the package ${JSON.stringify(pkgName)}` : 'not an app'})`;
}

// ---- the files match git (final review M6) ----

// fingerprint records the files as they are on disk. Where those files are a git checkout's, they must be exactly
// what git holds at this commit: nothing edited, nothing staged, nothing new and untracked. Where they are not
// tracked by any git checkout (the foundation's files inside an installed package), they are what npm installed
// from the pinned release tag, and there is no checkout to compare: null, and the caller says so.
export function gitDriftProblem(dir: string, git: (args: string[]) => string): string | null {
  let tracked: string;
  try { tracked = git(['-C', dir, 'ls-files', '--', '.']).trim(); } catch { return null; }
  if (!tracked) return null;
  // Porcelain lines are "XY path", the path from the checkout's top: show only the file name.
  const files = git(['-C', dir, 'status', '--porcelain', '--untracked-files=all', '--', '.']).split('\n').filter((l) => l.trim())
    .map((l) => l.slice(3).trim().split('/').pop()!);
  if (!files.length) return null;
  return `nothing fingerprinted: the migration files differ from git (${files.slice(0, 4).join(', ')}${files.length > 4 ? ` and ${files.length - 4} more` : ''}). Fingerprints must describe the committed files: commit or undo the change first`;
}
