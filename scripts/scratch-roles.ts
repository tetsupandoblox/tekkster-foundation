// db:roles on scratch (migration-safety Task 4, Step 5): setup, handover and undo over the WHOLE ownership map,
// then what the handover must leave true. Called by scripts/test-scratch.ts after the foundation is installed (all of
// 0001-0011, since 0.8.1; from Ostiarch Task 4 on, the app list is read from foundation.apps, which exists from 0007) and setup has
// run once (0006 needs it), inside its one rolled-back transaction, with the Supabase-style default privileges in force.
// Everything here is in a savepoint that is rolled back at the end, so the tests after it still see the database as
// master owns it.
//
// Stand-ins: neither app exists on an empty database, so every map entry they own is made here first, as master
// (who owns them today, live). Each is a stand-in, not the app's real object:
//   - schemas palimpath (a table with a serial id, a view, a function, an enum, a domain), palimpath_ops (its
//     ledger, made by setup), ops (its ledger, made by setup, plus one table);
//   - VehicleComparo's 12 tables in public (each with an identity primary key: an index and a sequence that must
//     move with their table; one with a serial instead);
//   - VehicleComparo's 8 functions and the 6 adopted guest-list functions, by their real signatures (all take no
//     arguments except transfer_ownership(new_owner text); the trigger ones return trigger). The rule functions
//     are security definer with execute for signed-in visitors only, as VehicleComparo's are.
// The foundation's own entries (schema foundation, the public wrappers) are the real ones, from its migrations.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { CLOSING_SQL, describeDbError, handoverSql, OWNERS, OWNERSHIP, ownersOf, setupSql, undoSql, type Owner, type OwnershipMap } from '../src/db/index';
import { checkMigrationSafety } from '../src/checks/migration-safety';
import { recordInstalledVersion } from '../src/db/migrate';
import { FOUNDATION_LEDGER } from '../src/db/foundation-run';
import { afterFileProblem, fileStepSql, fingerprintProblemsIn, snapshotOf } from '../src/db/run';

type Expect = (label: string, pass: boolean) => void;

const ROLES = OWNERS.flatMap((o) => [`${o}_owner`, `${o}_deploy`]);
// The schemas Step 5 says nothing in may be master's (foundation_signin is master's by design: checked apart).
const HANDED_SCHEMAS = ['foundation', 'palimpath', 'palimpath_ops', 'ops'];
const ALL_PUBLIC = (map: OwnershipMap) => ownersOf(map).flatMap((o) => map.publicObjects[o]);
const TRIGGER_FUNCS = new Set(['log_value_change', 'stamp_author', 'guard_human_edits', 'check_one_owner', 'guard_members']);

export async function standIns(db: pg.Client) {
  await db.query(`create schema if not exists palimpath`);
  await db.query(`create type palimpath.kind as enum ('ruin', 'city')`);
  await db.query(`create domain palimpath.year as int check (value between -10000 and 3000)`);
  await db.query(`create table palimpath.places (id serial primary key, name text not null, kind palimpath.kind, founded palimpath.year)`);
  await db.query(`create view palimpath.place_names as select id, name from palimpath.places`);
  await db.query(`create function palimpath.place_count() returns bigint language sql stable as $f$ select count(*) from palimpath.places $f$`);
  await db.query(`create table ops.keepalive_receipts (id bigint generated always as identity primary key, at timestamptz not null default now())`);
  const vc = OWNERSHIP.publicObjects.vehiclecomparo;
  for (const t of vc.filter((n) => !/^(can_|log_|stamp_|guard_|spend_|month_|keepalive)/.test(n))) {
    await db.query(t === 'settings'
      ? `create table public.${t} (id serial primary key, value text)`
      : `create table public.${t} (id bigint generated always as identity primary key, value text)`);
  }
  for (const f of [...vc.filter((n) => /^(can_|log_|stamp_|guard_|spend_|month_|keepalive)/.test(n)), ...OWNERSHIP.publicObjects.foundation]) {
    if (f === 'transfer_ownership') {
      await db.query(`create function public.transfer_ownership(new_owner text) returns void language plpgsql security definer set search_path = '' as $f$ begin null; end $f$`);
    } else if (TRIGGER_FUNCS.has(f)) {
      await db.query(`create function public.${f}() returns trigger language plpgsql as $f$ begin return new; end $f$`);
    } else if (['is_member', 'can_administer', 'can_manage_admins', 'can_edit_values', 'can_set_cap'].includes(f)) {
      await db.query(`create function public.${f}() returns boolean language sql stable security definer set search_path = '' as $f$ select false $f$`);
      // SUNSET(leaving-supabase): anon and authenticated are Supabase's API roles, which the rehearsed functions' grants name (register entry 6).
      // As VehicleComparo's: execute taken from everyone, given back to signed-in visitors only.
      await db.query(`revoke execute on function public.${f}() from public, anon`);
      await db.query(`grant execute on function public.${f}() to authenticated`);
    } else if (['spend_this_month', 'month_resets_at', 'keepalive'].includes(f)) {
      await db.query(`create function public.${f}() returns text language sql stable as $f$ select 'x' $f$`);
    }
    // Anything else in the foundation's list is a real wrapper from its migrations: not made here.
  }
}

// Everything setup, handover and undo may touch, as one string: roles and their powers, memberships, every
// schema's owner and rights, owners and rights of every object in the handed schemas, foundation_signin and the
// mapped public names (with their tables' indexes and sequences), default privileges, the ledgers' columns.
// Rights are compared as sets (their order in the list carries no meaning).
// A rights list in a fixed order: re-granting the same right may put it elsewhere in the list.
const ACL = (col: string) => `(select string_agg(x::text, ',' order by x::text) from unnest(${col}) x)`;

export async function stateOf(db: pg.Client, map: OwnershipMap): Promise<string> {
  const q = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows;
  const schemas = [...HANDED_SCHEMAS, 'foundation_signin'];
  return JSON.stringify({
    roles: await q(`select rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication, rolbypassrls, rolconnlimit
      from pg_roles where rolname = any ($1) order by 1`, [ROLES]),
    members: await q(`select r.rolname as role, m.rolname as member, g.rolname as grantor, a.admin_option, a.inherit_option, a.set_option
      from pg_auth_members a join pg_roles r on r.oid = a.roleid join pg_roles m on m.oid = a.member join pg_roles g on g.oid = a.grantor
      where r.rolname = any ($1) or m.rolname = any ($1) order by 1, 2, 3`, [ROLES]),
    schemas: await q(`select nspname, pg_get_userbyid(nspowner) as owner, ${ACL('nspacl')} as acl from pg_namespace
      where nspname !~ '^pg_' and nspname <> 'information_schema' order by 1`),
    objects: await q(`
      select 'rel' as k, format('%I.%I', n.nspname, c.relname) as name, pg_get_userbyid(c.relowner) as owner, ${ACL('c.relacl')} as acl
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = any ($1)
           or (n.nspname = 'public' and (c.relname = any ($2)
               or c.oid in (select i.indexrelid from pg_index i join pg_class t on t.oid = i.indrelid where t.relnamespace = 'public'::regnamespace and t.relname = any ($2))
               or c.oid in (select d.objid from pg_depend d join pg_class t on t.oid = d.refobjid
                            where d.classid = 'pg_class'::regclass and d.refclassid = 'pg_class'::regclass and t.relnamespace = 'public'::regnamespace and t.relname = any ($2))))
      union all
      select 'proc', p.oid::regprocedure::text, pg_get_userbyid(p.proowner), ${ACL('p.proacl')} from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = any ($1) or (n.nspname = 'public' and p.proname = any ($2))
      union all
      select 'type', t.oid::regtype::text, pg_get_userbyid(t.typowner), ${ACL('t.typacl')} from pg_type t join pg_namespace n on n.oid = t.typnamespace
        where n.nspname = any ($1)
      order by 1, 2`, [schemas, ALL_PUBLIC(map)]),
    defaults: await q(`select pg_get_userbyid(defaclrole) as role, defaclnamespace::regnamespace::text as ns, defaclobjtype, ${ACL('defaclacl')} as acl
      from pg_default_acl order by 1, 2, 3`),
    ledgerColumns: await q(`select n.nspname, c.relname, a.attname from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
      where c.relname = 'applied_migrations' and a.attnum > 0 and not a.attisdropped order by 1, 2, 3`),
  });
}

// Every entry of the map against the owner it should have now. A schema entry: the schema and everything in it
// (relations, functions, types; extension members aside). A public entry: exactly one object by that name, plus
// a table's indexes and own sequences.
async function ownerProblems(db: pg.Client, map: OwnershipMap, ownerOf: (o: Owner) => string) {
  const wrong: string[] = [];
  let entries = 0, objects = 0;
  for (const o of ownersOf(map)) {
    const want = ownerOf(o);
    for (const s of map.schemas[o]) {
      entries++;
      const rows = (await db.query(`
        select 'schema ' || nspname as name, pg_get_userbyid(nspowner) as owner from pg_namespace where nspname = $1
        union all select format('%I.%I', n.nspname, c.relname), pg_get_userbyid(c.relowner) from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = $1 and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
        union all select p.oid::regprocedure::text, pg_get_userbyid(p.proowner) from pg_proc p where p.pronamespace = to_regnamespace($1)
          and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
        union all select t.oid::regtype::text, pg_get_userbyid(t.typowner) from pg_type t where t.typnamespace = to_regnamespace($1)
          and not exists (select 1 from pg_depend d where d.classid = 'pg_type'::regclass and d.objid = t.oid and d.deptype = 'e')`, [s])).rows;
      if (!rows.length) wrong.push(`schema ${s} is missing`);
      objects += rows.length;
      for (const r of rows) if (r.owner !== want) wrong.push(`${r.name}: ${r.owner}, not ${want}`);
    }
    for (const name of map.publicObjects[o]) {
      entries++;
      const main = (await db.query(`
        select c.oid, 'rel' as k, 'public.' || c.relname as name, pg_get_userbyid(c.relowner) as owner from pg_class c
          where c.relnamespace = 'public'::regnamespace and c.relname = $1 and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
        union all select p.oid, 'proc', p.oid::regprocedure::text, pg_get_userbyid(p.proowner) from pg_proc p
          where p.pronamespace = 'public'::regnamespace and p.proname = $1
        union all select t.oid, 'type', t.oid::regtype::text, pg_get_userbyid(t.typowner) from pg_type t
          where t.typnamespace = 'public'::regnamespace and t.typname = $1 and t.typtype in ('e', 'd', 'r')`, [name])).rows;
      if (main.length !== 1) { wrong.push(`public.${name} matches ${main.length} objects`); continue; }
      const deps = main[0].k !== 'rel' ? [] : (await db.query(`
        select c.relname as name, pg_get_userbyid(c.relowner) as owner from pg_index i join pg_class c on c.oid = i.indexrelid where i.indrelid = $1
        union all select c.relname, pg_get_userbyid(c.relowner) from pg_depend d join pg_class c on c.oid = d.objid
          where d.classid = 'pg_class'::regclass and d.refclassid = 'pg_class'::regclass and d.refobjid = $1 and c.relkind = 'S'`, [main[0].oid])).rows;
      for (const r of [...main, ...deps]) {
        objects++;
        if (r.owner !== want) wrong.push(`${r.name}: ${r.owner}, not ${want}`);
      }
    }
  }
  return { entries, objects, wrong };
}

// What differs between two states, by line (for the label): empty when they are the same.
function changes(was: string, now: string): string {
  if (was === now) return '';
  const a = JSON.parse(was) as Record<string, unknown[]>, b = JSON.parse(now) as Record<string, unknown[]>;
  const out: string[] = [];
  for (const k of Object.keys(a)) {
    const sa = new Set(a[k].map((r) => JSON.stringify(r))), sb = new Set(b[k].map((r) => JSON.stringify(r)));
    for (const r of sa) if (!sb.has(r)) out.push(`${k} was ${r}`);
    for (const r of sb) if (!sa.has(r)) out.push(`${k} now ${r}`);
  }
  return out.slice(0, 40).join('; ') + (out.length > 40 ? ` (+${out.length - 40})` : '');
}

// Each owner's own rights on its ledger (usage on the schema, select and insert on the table): what the runner
// needs, stepped into the owner. Setup grants them; after the handover the owner holds them as owner.
async function ledgerRights(db: pg.Client): Promise<string[]> {
  const missing: string[] = [];
  for (const o of OWNERS) {
    const [schema, table] = OWNERSHIP.ledgers[o].split('.');
    const r = (await db.query(`select has_schema_privilege($1, n.oid, 'usage') as u, has_table_privilege($1, c.oid, 'select') as s, has_table_privilege($1, c.oid, 'insert') as i
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $2 and c.relname = $3`, [`${o}_owner`, schema, table])).rows[0];
    if (!r) missing.push(`${o}: no ledger`);
    else for (const [k, what] of [['u', 'usage'], ['s', 'select'], ['i', 'insert']] as const) if (r[k] !== true) missing.push(`${o}_owner ${what}`);
  }
  return missing;
}

const MAP_ENTRIES = (map: OwnershipMap) => ownersOf(map).reduce((n, o) => n + map.schemas[o].length + map.publicObjects[o].length, 0);
const run = async (db: pg.Client, sqls: string[]) => { for (const s of sqls) await db.query(s); };

// Task 5: after setup and handover the migration-safety check is green; then each sabotage, one at a time in a
// savepoint, turns exactly its own line red (the other lines stay green).
// After the closing (CLOSING_SQL), as live's order has it; block closing (scratch-closing.ts) tests the closing itself.
async function safetyCheckRehearsal(db: pg.Client, map: OwnershipMap, expect: Expect): Promise<void> {
  await run(db, [...CLOSING_SQL]);
  const green = await checkMigrationSafety(db, map);
  expect(`the migration-safety check is green after setup, the handover and the closing (${green.lines.length} lines${green.ok ? '' : `: ${green.lines.filter((l) => l.startsWith('❌')).join(' | ')}`})`, green.ok && green.lines.length === 14);
  const sabotages: [string, string[], RegExp][] = [
    ['palimpath_owner given bypassrls', ['alter role palimpath_owner bypassrls'], /each owner role/],
    ['select on foundation.members granted to vehiclecomparo_owner', ['set role foundation_owner', 'grant select on foundation.members to vehiclecomparo_owner', 'reset role'], /the bridges are exactly/],
    ['a bridge taken away (palimpath_owner loses execute on foundation.is_member)', ['set role foundation_owner', 'revoke execute on function foundation.is_member() from palimpath_owner', 'reset role'], /the bridges are exactly/],
    ['a grant to a deploy login', ['set role foundation_owner', 'grant usage on schema foundation to palimpath_deploy', 'reset role'], /each deploy login/],
    ['palimpath_deploy re-granted its owner with inherit true', ['grant palimpath_owner to palimpath_deploy with inherit true'], /each deploy login/],
    ['palimpath_deploy re-granted its owner with set false', ['grant palimpath_owner to palimpath_deploy with set false'], /each deploy login/],
    ['a bridge revoked from palimpath_owner while PUBLIC gets the same right', ['set role foundation_owner', 'revoke execute on function foundation.is_member() from palimpath_owner', 'grant execute on function foundation.is_member() to public', 'reset role'], /the bridges are exactly/],
    ['a schema-level default makes palimpath_owner functions in palimpath open to PUBLIC', ['set role palimpath_owner', 'alter default privileges for role palimpath_owner in schema palimpath grant execute on functions to public', 'reset role'], /new functions start locked/],
    ['palimpath_deploy also a member of vehiclecomparo_owner', ['grant vehiclecomparo_owner to palimpath_deploy'], /each deploy login/],
    ['a VehicleComparo function handed back to postgres', ['grant vehiclecomparo_owner to postgres with inherit true', 'alter function public.keepalive() owner to postgres'], /every map entry is owned/],
    // SUNSET(leaving-supabase): these sabotages name Supabase's authenticated role (entry 6) and its sign-in service account supabase_auth_admin (entry 7).
    ['execute on my_verified_email granted to authenticated', ['grant execute on function foundation_signin.my_verified_email() to authenticated'], /foundation_signin is master's/],
    ['foundation_signin function handed to foundation_owner', ['grant create on schema foundation_signin to foundation_owner', 'alter function foundation_signin.my_verified_email() owner to foundation_owner'], /foundation_signin is master's/],
    ['new functions made by vehiclecomparo_owner open to everyone again', ['set role vehiclecomparo_owner', 'alter default privileges for role vehiclecomparo_owner grant execute on functions to public', 'reset role'], /new functions start locked/],
    ["the hook's grant to the sign-in service revoked", ['set role foundation_owner', 'revoke execute on function foundation.hook_before_user_created(jsonb) from supabase_auth_admin', 'reset role'], /sign-up hook/],
    ['a ledger loses its fingerprint column', ['set role vehiclecomparo_owner', 'alter table ops.applied_migrations drop column fingerprint', 'reset role'], /of the .* ledgers/],
    // Task 11 fix round 1: the extensions line (Supabase lets any login do this; design §4, register entry 9).
    ['an extension created (hstore, in schema palimpath)', ['create extension hstore schema palimpath'], /extensions are the recorded ones.*added hstore \(schema palimpath/],
    // Final review M7: an object made in public by hand, as master, not on the map.
    ['a table made in public by hand as master', ['create table public.made_by_hand (id int)'], /nothing in public outside the map is master's.*table public\.made_by_hand/],
  ];
  for (const [what, sqls, line] of sabotages) {
    await db.query('savepoint sabotage');
    try {
      for (const q of sqls) await db.query(q);
      const r = await checkMigrationSafety(db, map);
      const red = r.lines.filter((l) => l.startsWith('❌'));
      expect(`migration-safety check: ${what} turns exactly its own line red (${red.length} red: ${red.map((l) => l.slice(2, 40)).join(' | ') || 'none'})`,
        !r.ok && red.length === 1 && line.test(red[0]));
    } catch (e) {
      expect(`migration-safety check: ${what} (${(e as Error).message})`, false);
    } finally { await db.query('rollback to savepoint sabotage'); }
  }
}

// map: the whole ownership map as loadOwnership reads it from foundation.apps (this rehearsal runs on 0001-0011, the
// table's own content: 0007's, 0008's, 0009's and 0011's doorways are in it).
export async function rolesRehearsal(db: pg.Client, expect: Expect, map: OwnershipMap): Promise<void> {
  const total = MAP_ENTRIES(map);
  await db.query('savepoint fullmap');
  try {
    // As the CLI runs it: an empty search path (rolled back with the savepoint).
    await db.query("set local search_path = ''");
    await standIns(db);
    const describe = (r: { entries: number; objects: number; wrong: string[] }) =>
      `${r.entries}/${total} entries, ${r.objects} objects${r.wrong.length ? `; wrong: ${r.wrong.slice(0, 4).join('; ')}${r.wrong.length > 4 ? ` (+${r.wrong.length - 4})` : ''}` : ''}`;

    // Setup ran once already (0006 needed it). The second run changes nothing.
    const once = await stateOf(db, map);
    await run(db, setupSql(map, { standardBridges: true }));
    expect('db:roles setup run a second time changes nothing (roles, memberships, schema owners and rights, objects, defaults, ledgers)', once === await stateOf(db, map));

    const before = await ownerProblems(db, map, () => 'postgres');
    expect(`before the handover every map entry is master's (${describe(before)})`, before.entries === total && before.objects > total && before.wrong.length === 0);
    // Undo before any handover, and twice, changes nothing.
    await run(db, undoSql(map));
    const afterUndo = await stateOf(db, map);
    await run(db, undoSql(map));
    expect('undo before any handover changes nothing, and neither does a second undo', once === afterUndo && once === await stateOf(db, map));

    const rightsBefore = await ledgerRights(db);
    expect(`before the handover each owner holds its ledger rights by setup's grant (${rightsBefore.length ? `missing: ${rightsBefore.join(', ')}` : `${OWNERS.length}/${OWNERS.length} owners`})`, rightsBefore.length === 0);

    // The stage between the live steps (spec §8): roles set up, 0006 applied, nothing handed over yet. The check is green
    // (ownership says "not handed over yet"), and each of these turns exactly its own line red.
    const pre = await checkMigrationSafety(db, map);
    // (Since Ostiarch Task 4 this runs after 0007, today on 0001-0012, so the app-list and overlap lines and 0012's two about public and temporary objects make it 14 lines, and the bridges line says 0007's and 0008's are included.)
    expect(`between L2 and L3 (set up, 0006 applied, not handed over) the migration-safety check is green with 14 lines (${pre.lines.length} lines${pre.ok ? '' : `: ${pre.lines.filter((l) => l.startsWith('❌')).join(' | ')}`})`,
      pre.ok && pre.lines.length === 14 && /extensions are the recorded ones/.test(pre.lines[0]) && /app list comes from foundation\.apps \(3 apps\)/.test(pre.lines[1]) && pre.lines.some((l) => /not handed over yet/.test(l)) && /for now \(setup's and 0006's/.test(pre.lines.find((l) => /the bridges/.test(l)) ?? ''));
    const preSabotages: [string, string[], RegExp, boolean?][] = [
      // A half handover is red on the ownership line, naming that it is half done (two more are red too: the rest of the handover's bridges are missing, and vehiclecomparo_owner may still create in public, which 4b says with what to do first).
      ['a half handover (one function handed to its owner role, the rest still master\'s)', ['alter function public.keepalive() owner to vehiclecomparo_owner'], /every map entry is owned.*half done/, false],
      ['an object owned by neither master nor its owner role', ['alter table public.settings owner to foundation_owner'], /ownership is not handed over yet.*wrong: public\.settings: foundation_owner, not postgres/, true],
      ['a setup bridge missing (vehiclecomparo_owner loses insert on its ledger)', ['revoke insert on ops.applied_migrations from vehiclecomparo_owner'], /the bridges are exactly/],
      ['a 0006 bridge missing (palimpath_owner loses execute on foundation.is_member)', ['revoke execute on function foundation.is_member() from palimpath_owner'], /the bridges are exactly/],
      ['a handover-only bridge held early (vehiclecomparo_owner reads the guest list)', ['grant select on foundation.members to vehiclecomparo_owner'], /the bridges are exactly/],
      ['palimpath_owner given bypassrls', ['alter role palimpath_owner bypassrls'], /each owner role/],
    ];
    for (const [what, sqls, line, only = true] of preSabotages) {
      await db.query('savepoint presab');
      try {
        for (const q of sqls) await db.query(q);
        const r = await checkMigrationSafety(db, map);
        const red = r.lines.filter((l) => l.startsWith('❌'));
        expect(`between the steps: ${what} turns ${only ? 'exactly its own line' : 'its line (and the bridges and create lines)'} red (${red.length} red: ${red.map((l) => l.slice(2, 40)).join(' | ') || 'none'})`,
          !r.ok && (only ? red.length === 1 && line.test(red[0]) : red.length === 3 && line.test(red[0]) && /the bridges are exactly/.test(red[1]) && /may create in public \(the foundation may\); wrong: vehiclecomparo_owner may\. To do: finish the handover first, then take/.test(red[2])));
      } catch (e) {
        expect(`between the steps: ${what} (${(e as Error).message})`, false);
      } finally { await db.query('rollback to savepoint presab'); }
    }
    // handover → undo → handover.
    await run(db, handoverSql(map));
    const first = await ownerProblems(db, map, (o) => `${o}_owner`);
    expect(`the handover gives every map entry to its owner (${describe(first)})`, first.entries === total && first.objects > total && first.wrong.length === 0);
    const handed = await stateOf(db, map);
    await run(db, undoSql(map));
    const undone = await ownerProblems(db, map, () => 'postgres');
    const undoneState = await stateOf(db, map);
    expect(`undo gives every map entry back to master, and the database is exactly as before the handover (${describe(undone)}${undoneState === once ? '' : `; changed: ${changes(once, undoneState)}`})`,
      undone.entries === total && undone.objects > total && undone.wrong.length === 0 && undoneState === once);
    const rightsUndone = await ledgerRights(db);
    expect(`after undo each owner still holds its ledger rights, so its runner still works (${rightsUndone.length ? `missing: ${rightsUndone.join(', ')}` : `${OWNERS.length}/${OWNERS.length} owners`})`, rightsUndone.length === 0);
    await run(db, undoSql(map));
    expect('a second undo after a handover changes nothing', undoneState === await stateOf(db, map));
    // A handover that stopped halfway (review focus 5), then run in full: the same end state as one clean run.
    const h = handoverSql(map), half = Math.floor(h.length / 2);
    await run(db, h.slice(0, half));
    const halfway = await ownerProblems(db, map, (o) => `${o}_owner`);
    await run(db, h);
    const again = await stateOf(db, map);
    const second = await ownerProblems(db, map, (o) => `${o}_owner`);
    expect(`a handover stopped halfway (${halfway.wrong.length} objects not yet moved), then run in full after undo: every map entry with its owner again, the same as the first time (${describe(second)}${again === handed ? '' : `; changed: ${changes(handed, again)}`})`,
      halfway.wrong.length > 0 && second.entries === total && second.objects > total && second.wrong.length === 0 && again === handed);
    await run(db, handoverSql(map));
    expect('a second handover changes nothing', again === await stateOf(db, map));
    await run(db, setupSql(map, { standardBridges: true }));
    expect('setup after the handover changes nothing (roles, memberships, schema owners and rights, objects, defaults, ledgers)', again === await stateOf(db, map));
    // Task 5: the migration-safety check, on the state just rehearsed (setup + handover, stand-ins in place).
    await db.query('savepoint safety');
    try { await safetyCheckRehearsal(db, map, expect); } finally { await db.query('rollback to savepoint safety'); }
    // A handover that fails part-way (a map entry that names nothing, found after every other entry has moved) stops
    // with the entry named. The CLI runs it in one transaction, so nothing stays half-done: rehearsed with a savepoint.
    await db.query('savepoint failing');
    let failed = '';
    try {
      await run(db, undoSql(map));
      await run(db, handoverSql({ ...map, publicObjects: { ...map.publicObjects, vehiclecomparo: [...map.publicObjects.vehiclecomparo, 'no_such_object'] } }));
    } catch (e) { failed = (e as Error).message; }
    await db.query('rollback to savepoint failing');
    expect(`a handover that fails part-way names what failed (${failed.slice(0, 70) || 'NOT refused'}), and its transaction leaves nothing half-done`,
      /public\.no_such_object .*matches no object/.test(failed) && again === await stateOf(db, map));

    // Nothing in the handed schemas is master's. Every kind of owned object in a schema is looked at (a kind the
    // handover doesn't move, e.g. an operator, would show here). foundation_signin is master's by design.
    const kinds = (await db.query(`
      with owned(kind, ns, owner) as (
        select 'schema', oid, nspowner from pg_namespace
        union all select 'relation', relnamespace, relowner from pg_class
        union all select 'function', pronamespace, proowner from pg_proc
        union all select 'type', typnamespace, typowner from pg_type
        union all select 'operator', oprnamespace, oprowner from pg_operator
        union all select 'operator class', opcnamespace, opcowner from pg_opclass
        union all select 'operator family', opfnamespace, opfowner from pg_opfamily
        union all select 'collation', collnamespace, collowner from pg_collation
        union all select 'conversion', connamespace, conowner from pg_conversion
        union all select 'text search configuration', cfgnamespace, cfgowner from pg_ts_config
        union all select 'text search dictionary', dictnamespace, dictowner from pg_ts_dict
        union all select 'statistics', stxnamespace, stxowner from pg_statistic_ext)
      select n.nspname, count(*) as n, count(*) filter (where o.owner = 'postgres'::regrole) as master,
             string_agg(o.kind, ', ') filter (where o.owner = 'postgres'::regrole) as master_kinds
        from owned o join pg_namespace n on n.oid = o.ns
        where n.nspname = any ($1) group by 1 order by 1`, [[...HANDED_SCHEMAS, 'foundation_signin']])).rows;
    const by = new Map(kinds.map((r) => [r.nspname as string, { n: Number(r.n), master: Number(r.master), what: r.master_kinds as string | null }]));
    const looked = HANDED_SCHEMAS.reduce((n, s) => n + (by.get(s)?.n ?? 0), 0);
    const masters = HANDED_SCHEMAS.filter((s) => (by.get(s)?.master ?? 0) > 0).map((s) => `${s}: ${by.get(s)!.master} (${by.get(s)!.what})`);
    const signin = by.get('foundation_signin');
    expect(`nothing in ${HANDED_SCHEMAS.join(', ')} is master's (${looked} objects looked at${masters.length ? `; master's: ${masters.join('; ')}` : ''}); foundation_signin stays master's (${signin?.master}/${signin?.n})`,
      HANDED_SCHEMAS.every((s) => (by.get(s)?.n ?? 0) > 0) && masters.length === 0 && !!signin && signin.n >= 3 && signin.master === signin.n);

    // Stepped into palimpath_owner through its deploy login. Master can't step into a deploy login (on Supabase it
    // holds them with admin, not set), so it grants itself that here, in this rolled-back transaction only.
    // Note: Postgres checks "set role" against the SESSION user (master here), so these two lines show where the
    // step lands, not that palimpath_deploy itself may take it: that is the catalog line below, and the login proof
    // (scripts/login-proof.ts), which logs in for real as a throwaway deploy login and steps into its owner.
    const may = (await db.query(`select pg_has_role('palimpath_deploy', 'palimpath_owner', 'set') as own,
        pg_has_role('palimpath_deploy', 'palimpath_owner', 'usage') as inherits,
        pg_has_role('palimpath_deploy', 'foundation_owner', 'set') or pg_has_role('palimpath_deploy', 'vehiclecomparo_owner', 'set') as others`)).rows[0];
    expect(`palimpath_deploy may step into palimpath_owner, inherits nothing from it, and may step into no other owner (${JSON.stringify(may)})`,
      may.own === true && may.inherits === false && may.others === false);
    await db.query('savepoint stepped');
    try {
      await db.query('grant palimpath_deploy to postgres with set true, inherit false');
      await db.query('set local role palimpath_deploy');
      await db.query('set local role palimpath_owner');
      const who = (await db.query('select current_user as u')).rows[0].u;
      const tryIt = async (sql: string) => {
        await db.query('savepoint t');
        try { await db.query(sql); return ''; } catch (e) { return (e as { code?: string }).code ?? '?'; } finally { await db.query('rollback to savepoint t'); }
      };
      const count = await tryIt('select count(*) from foundation.members');
      expect(`as ${who}, counting the guest list is refused (SQLSTATE ${count || 'NOT refused'})`, who === 'palimpath_owner' && count === '42501');
      await db.query('create table palimpath.t (a int)');
      const t = (await db.query(`select pg_get_userbyid(relowner) as o from pg_class where oid = 'palimpath.t'::regclass`)).rows[0].o;
      expect(`as ${who}, create table palimpath.t works (owned by ${t})`, t === 'palimpath_owner');
      await db.query(`create function palimpath.throwaway() returns int language sql as $f$ select 1 $f$`);
      // Give anon the schema too, so only the function's own rights stand between anon and running it.
      // SUNSET(leaving-supabase): the throwaway-function check runs as anon and authenticated, Supabase's API roles (register entry 6).
      await db.query('grant usage on schema palimpath to anon');
      const own = (await db.query('select palimpath.throwaway() as v')).rows[0].v;
      const acl = (await db.query(`select proacl::text as a, has_function_privilege('anon', oid, 'execute') as anon,
          has_function_privilege('authenticated', oid, 'execute') as authd from pg_proc where oid = 'palimpath.throwaway()'::regprocedure`)).rows[0];
      await db.query('savepoint anon');
      let ran = '';
      try { await db.query('set local role anon'); await db.query('select palimpath.throwaway()'); ran = 'RAN'; }
      catch (e) { ran = (e as Error).message; } finally { await db.query('rollback to savepoint anon'); }
      expect(`a function palimpath_owner makes starts locked: anon can't run it (${ran.slice(0, 50)}; rights ${acl.a}); its owner can (${own})`,
        own === 1 && acl.anon === false && acl.authd === false && /permission denied for function throwaway/.test(ran));
    } catch (e) {
      expect(`stepped into palimpath_owner (${(e as Error).message})`, false);
    } finally { await db.query('rollback to savepoint stepped'); }

    await runnerOnScratch(db, expect);
    await foundationRunnerOnScratch(db, expect);
    await oldRunnerWindowProbe(db, expect);
  } catch (e) {
    expect(`db:roles over the whole ownership map (${(e as Error).message})`, false);
  } finally { await db.query('rollback to savepoint fullmap'); }
}

// Task 2's runner, on its database path. applyAppMigrations logs in as <owner>_deploy and runs each file in a
// transaction it begins and commits: here that commit would end this test's rolled-back transaction, and no
// deploy login exists. So the exact statements it builds (fileStepSql) run here, in order, on this connection,
// as palimpath_deploy, with its begin/commit as a savepoint and its release. The bytes and fingerprints are the
// runner's own (snapshotOf). The real login, running the real runner, is the login proof (scripts/login-proof.ts).
async function runnerOnScratch(db: pg.Client, expect: Expect) {
  const step = fileStepSql('palimpath', 'palimpath_ops.applied_migrations');
  const dir = mkdtempSync(join(tmpdir(), 'scratch-runner-'));
  await db.query('savepoint runner');
  try {
    writeFileSync(join(dir, '0001_t.sql'), 'create table palimpath.t (a int primary key);\ninsert into palimpath.t values (1);\n');
    // The gate refuses this file (rule 14, execute): this step runs the runner's statements past the gate on
    // purpose, to show the database refuses the same SQL as well.
    writeFileSync(join(dir, '0002_reach.sql'), "do $x$ begin execute format('delete from %I.%I', 'foundation', 'members'); end $x$;\n");
    const snap = snapshotOf(dir);
    const path = (await db.query('show search_path')).rows[0].search_path as string;
    await db.query('grant palimpath_deploy to postgres with set true, inherit false');
    await db.query('set local role palimpath_deploy');
    // The runner's begin/commit, as a savepoint. After its "commit" the step's "set local"s are put back, as a
    // real commit would.
    const tx = async (sql: string) => {
      if (sql === 'begin') return db.query('savepoint step');
      if (sql === 'commit') {
        await db.query('release savepoint step');
        await db.query('set local role palimpath_deploy');
        return db.query(`select set_config('search_path', $1, true)`, [path]);
      }
      return db.query(sql);
    };
    const readLedger = async () => {
      let rows: { filename: string; fingerprint: string | null; applied_by?: string }[] = [];
      for (const sql of step.readLedger) { const r = await tx(sql); if (/^select/.test(sql)) rows = r.rows; }
      return rows;
    };
    // The deploy login alone holds no right on its ledger: the runner must step in to read it.
    await db.query('savepoint alone');
    let alone = '';
    try { await db.query('select * from palimpath_ops.applied_migrations'); alone = 'READ'; }
    catch (e) { alone = (e as Error).message; } finally { await db.query('rollback to savepoint alone'); }
    const empty = await readLedger();
    expect(`the runner reads its ledger stepped into the owner (${empty.length} rows); palimpath_deploy alone can't (${alone.slice(0, 50)})`,
      empty.length === 0 && /permission denied/.test(alone));
    let lastCode = '';
    const applyFile = async (file: string) => {
      const f = snap.find((s) => s.file === file)!;
      try {
        for (const sql of step.enter) await tx(sql);
        const before = (await db.query(step.check)).rows[0];
        await db.query(f.bytes.toString('utf8'));
        const after = (await db.query(step.check)).rows[0];
        const problem = afterFileProblem(before, after, step.expectedRole);
        if (problem) throw new Error(problem);
        await db.query(step.record, [file, f.sha256, step.appliedBy]);
        await tx('commit');
        return '';
      } catch (e) {
        lastCode = (e as { code?: string }).code ?? '';
        await db.query('rollback to savepoint step');
        await db.query('release savepoint step');
        return (e as Error).message;
      }
    };
    const one = await applyFile('0001_t.sql');
    const rows = (await readLedger()).map((r) => r.filename);
    await db.query('savepoint look');
    await db.query('set local role palimpath_owner');
    const row = (await db.query(`select filename, fingerprint, applied_by from palimpath_ops.applied_migrations`)).rows;
    const t = (await db.query(`select pg_get_userbyid(relowner) as o, (select count(*) from palimpath.t) as n from pg_class where oid = 'palimpath.t'::regclass`)).rows[0];
    await db.query('rollback to savepoint look');
    const fp = fingerprintProblemsIn(snap.filter((s) => s.file === '0001_t.sql'), dir, row);
    expect(`a file creating palimpath.t runs (${one || 'ok'}; table owned by ${t.o}, ${t.n} row) and its ledger row lands with fingerprint and applied_by (${row.map((r) => `${r.filename} ${String(r.fingerprint).slice(0, 8)}… ${r.applied_by}`).join(', ')}; the runner's own check: ${fp.length ? fp.join('; ') : 'matches'})`,
      one === '' && t.o === 'palimpath_owner' && Number(t.n) === 1 && rows.join() === '0001_t.sql' && row.length === 1 &&
      row[0].fingerprint === snap[0].sha256 && row[0].applied_by === 'palimpath_deploy' && fp.length === 0);
    const two = await applyFile('0002_reach.sql');
    const after = (await readLedger()).map((r) => r.filename);
    expect(`a file reaching foundation.members is refused by the database itself (SQLSTATE ${lastCode || 'NOT refused'}: ${two.slice(0, 60)}), and nothing is recorded (${after.join(', ')})`,
      lastCode === '42501' && after.join() === '0001_t.sql');
  } catch (e) {
    expect(`the runner's database path on scratch (${(e as Error).message})`, false);
  } finally {
    await db.query('rollback to savepoint runner');
    rmSync(dir, { recursive: true, force: true });
  }
}

// Task 8: db:foundation's deploy path on scratch. After the handover the foundation's files run as
// foundation_deploy, stepped into foundation_owner, through the same statements applyAppMigrations builds
// (fileStepSql with owner 'foundation', its policy FOUNDATION_POLICY on the gate side), and foundation.installed is
// then written by recordInstalledVersion (the very function applyFoundationAsDeploy calls) stepped in the same way.
// Same stand-ins as runnerOnScratch: its begin/commit are a savepoint and its release, and the real login is
// the login proof's (scripts/login-proof.ts).
async function foundationRunnerOnScratch(db: pg.Client, expect: Expect) {
  const step = fileStepSql('foundation', FOUNDATION_LEDGER);
  const dir = mkdtempSync(join(tmpdir(), 'scratch-foundation-runner-'));
  await db.query('savepoint foundation_runner');
  try {
    writeFileSync(join(dir, '0001_t.sql'), 'create table foundation.scratch_runner_t (a int primary key);\ninsert into foundation.scratch_runner_t values (1);\n');
    const f = snapshotOf(dir)[0];
    const path = (await db.query('show search_path')).rows[0].search_path as string;
    await db.query('grant foundation_deploy to postgres with set true, inherit false');
    await db.query('set local role foundation_deploy');
    const tx = async (sql: string) => {
      if (sql === 'begin') return db.query('savepoint fstep');
      if (sql === 'commit') {
        await db.query('release savepoint fstep');
        await db.query('set local role foundation_deploy');
        return db.query(`select set_config('search_path', $1, true)`, [path]);
      }
      return db.query(sql);
    };
    for (const sql of step.enter) await tx(sql);
    const before = (await db.query(step.check)).rows[0];
    await db.query(f.bytes.toString('utf8'));
    const after = (await db.query(step.check)).rows[0];
    const problem = afterFileProblem(before, after, step.expectedRole);
    await db.query(step.record, [f.file, f.sha256, step.appliedBy]);
    // foundation.installed, as the deploy path writes it: its own transaction, stepped in, empty search path.
    await tx('commit');
    for (const sql of ['begin', 'set local role foundation_owner', "set local search_path = ''"]) await tx(sql);
    const who = (await db.query('select current_user as u')).rows[0].u as string;
    await recordInstalledVersion(db, '99.0.0');
    await tx('commit');
    await db.query('set local role postgres');
    const row = (await db.query(`select pg_get_userbyid(c.relowner) as o, (select count(*) from foundation.scratch_runner_t) as n,
        (select version from foundation.installed) as v,
        (select applied_by || ' ' || left(fingerprint, 8) from foundation.applied_migrations where filename = $1) as led
      from pg_class c where c.oid = 'foundation.scratch_runner_t'::regclass`, [f.file])).rows[0];
    expect(`db:foundation's deploy path runs stepped in: the file ran as ${before.role} (${problem ?? 'no problem'}), its table is owned by ${row.o}, the ledger row says ${row.led}, and foundation.installed was written as ${who} (now ${row.v})`,
      before.role === 'foundation_owner' && problem === null && row.o === 'foundation_owner' && Number(row.n) === 1 &&
      row.led === `foundation_deploy ${f.sha256.slice(0, 8)}` && who === 'foundation_owner' && row.v === '99.0.0');
  } catch (e) {
    expect(`the foundation's deploy path on scratch (${(e as Error).message})`, false);
  } finally {
    await db.query('rollback to savepoint foundation_runner');
    rmSync(dir, { recursive: true, force: true });
  }
}

// Task 8, fix round 1: what the 0.5.1 release's foundation runner (the last one before the handover tooling) does in the window between live steps
// L3 (the handover) and L4 (the fingerprints). The old code is read-only from git (git show v0.5.1:...), written to a
// temporary folder with small stand-ins for the three modules it imports (its fence is not under test here: the
// dummy migration is harmless), and run exactly as it runs live: as master, 'caller' mode (each file in a savepoint,
// as the commit-mode transactions it really uses), against one pending dummy migration. Called with the database in
// its handed-over state. Rolled back to a savepoint; the temporary folder is removed.
async function oldRunnerWindowProbe(db: pg.Client, expect: Expect) {
  const root = mkdtempSync(join(tmpdir(), 'scratch-old-runner-'));
  await db.query('savepoint old_runner');
  try {
    const show = (path: string) => execFileSync('git', ['show', `v0.5.1:${path}`], { encoding: 'utf8' });
    mkdirSync(join(root, 'src', 'db'), { recursive: true });
    mkdirSync(join(root, 'migrations'));
    writeFileSync(join(root, 'src', 'db', 'migrate.ts'), show('src/db/migrate.ts'));
    writeFileSync(join(root, 'src', 'version.ts'), show('src/version.ts'));
    writeFileSync(join(root, 'src', 'db', 'connect.ts'), "export const FOUNDATION_DIR = '';\n");
    writeFileSync(join(root, 'src', 'db', 'fence.ts'), 'export const foundationFence = () => ({ failures: [] as string[] });\n');
    writeFileSync(join(root, 'migrations', '0099_window_probe.sql'), 'create table foundation.window_probe (a int primary key);\n');
    const old = await import(join(root, 'src', 'db', 'migrate.ts')) as typeof import('../src/db/migrate');
    const who = (await db.query('select current_user as u')).rows[0].u as string;
    let outcome = '', code = '';
    try { await old.applyFoundationMigrations(db, { version: '0.5.1', dir: join(root, 'migrations'), mode: 'caller' }); outcome = 'RAN'; }
    catch (e) { outcome = describeDbError(e); code = (e as { code?: string }).code ?? ''; }
    // Whatever happened: is anything left? (read as foundation_owner, which master may step into; the old runner's own
    // savepoints have been rolled back by it on failure.)
    await db.query('savepoint old_look');
    await db.query('set local role foundation_owner');
    const left = (await db.query(`select to_regclass('foundation.window_probe') is not null as tbl,
        (select count(*) from foundation.applied_migrations where filename = '0099_window_probe.sql')::int as ledger`)).rows[0];
    await db.query('rollback to savepoint old_look');
    console.log(`   (the 0.5.1 runner, as ${who} after the handover: ${outcome.slice(0, 160)}${code ? ` [SQLSTATE ${code}]` : ''}; probe table left: ${left.tbl}; ledger row left: ${left.ledger})`);
    expect(`a 0.5.1 foundation run as master after the handover is refused (${outcome.slice(0, 80)}), and leaves nothing: no table, no ledger row`,
      outcome !== 'RAN' && code === '42501' && left.tbl === false && left.ledger === 0);
  } catch (e) {
    expect(`the 0.5.1 runner probe (${describeDbError(e)})`, false);
  } finally {
    await db.query('rollback to savepoint old_runner');
    rmSync(root, { recursive: true, force: true });
  }
}
