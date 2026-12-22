// The migration-safety check (design §5.1, §5.2, §7): the owners, the roles, the bridges, the defaults and the
// hook's grant are what the design says; from 0012 on, so is who may create in public or make temporary objects; so are the extensions, the app list and its overlaps, the master's unmapped
// objects in public, the sign-in chokepoints and the ledgers' columns. (The printed name lists only the first five.) Catalog SELECTS only: nothing is written, so it can run against live.
// Positive counts: a line that looked at nothing is red. Never prints anything but names of roles and objects.
import type pg from 'pg';
import { type CheckResult, lineCollector } from './types';
import { appOwners, BRIDGES_0006_FILE, BRIDGES_0007_FILE, BRIDGES_0008_FILE, bridgeStages, CLOSED_FROM_FILE, TAKEN_BACK, type Bridge } from '../db/bridges';
import { DOORWAYS_0007, DOORWAYS_0008, DOORWAYS_0009, DOORWAYS_0011, type MigrationPolicy } from '../db/fence';
import { appsTableState, loadOwnership, seedDrift } from '../db/ownership-source';
import { ownersOf, type OwnershipMap } from '../db/roles';
import { extensionsLine, readExtensions, recordedExtensionsFor, type RecordedExtensions } from './extensions';

// SUNSET(leaving-supabase): anon, authenticated and service_role are Supabase's API roles (register entry 6).
const PUBLIC_ROLES = ['anon', 'authenticated', 'service_role'];
const NOT_EXT = (cls: string, oid: string) => `not exists (select 1 from pg_depend d where d.classid = '${cls}'::regclass and d.objid = ${oid} and d.deptype = 'e')`;
const key = (b: Bridge) => `${b.grantee} ${b.privilege.toLowerCase()} on ${b.kind} ${b.object}`;

// Where the database is in the live order (spec §8), judged from three counts read off the catalog. Every live step
// leaves both apps fully working, so the check must be green between the steps too:
//   not-set-up  no owner or deploy role exists yet (before L1): nothing to judge.
//   set-up      the roles exist and every mapped object is still master's (after L1, after L2): judge the roles, the
//               logins, the defaults, the chokepoints, the ledgers and the bridges of THIS stage; ownership is "not handed over yet".
//   partial     some objects belong to an owner role, others are still master's (or a bridge is half there): red.
//   handed-over every mapped object belongs to its owner role (after L3): the whole strict check.
export type HandoverStage = 'not-set-up' | 'set-up' | 'partial' | 'handed-over';
export function handoverStage(f: { roles: number; owned: number; notOwned: number }): HandoverStage {
  if (f.roles === 0) return 'not-set-up';
  if (f.owned === 0 && f.notOwned > 0) return 'set-up';
  if (f.owned > 0 && f.notOwned > 0) return 'partial';
  return 'handed-over'; // (0, 0) lands here too: the strict check is red on its own ("positive counts")
}

const CHECK_NAME = 'migration safety (owners, roles, bridges, defaults, hook grant)';

// The migrations after 0006 add public doorways (the code map lists them all). Which of them a database has is read
// off the ledger, and the code map is cut to match when it stands in for the table.
const DOORWAY_FILES: [string, string[]][] = [[BRIDGES_0007_FILE, DOORWAYS_0007], [BRIDGES_0008_FILE, DOORWAYS_0008], ['0009_ostiarch_reads.sql', DOORWAYS_0009],
  ['0011_leave_and_requests.sql', DOORWAYS_0011]];
const withoutDoorways = (map: OwnershipMap, gone: string[]): OwnershipMap =>
  ({ ...map, publicObjects: { ...map.publicObjects, foundation: map.publicObjects.foundation.filter((n) => !gone.includes(n)) } });

// map: the CODE map (db/roles/ownership.ts). The check reads the app list from foundation.apps when that table
// exists, and holds its three seed rows to this map; on a database without the table (live, until 0007 is applied)
// this map stands in for it, cut to the migrations that are applied. Either way the line says which one it used.
// opts.extensions: the list the extensions line judges against (default: recordedExtensionsFor(db), see
// ./extensions.ts: the committed db/extensions.json, or a scratch database's own list when the run opened it).
// opts.policies: each app's own migration policy (its POLICY), compared with the schemas the app list gives that app.
export async function checkMigrationSafety(db: pg.Client, map: OwnershipMap, opts: { extensions?: RecordedExtensions; policies?: Record<string, MigrationPolicy> } = {}): Promise<CheckResult> {
  const c = lineCollector();
  const rows = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as Record<string, any>[];

  // 0. The extensions are the recorded ones. First, and at every stage (before L1 too): a stolen deploy password
  // can change them on Supabase, and the database does not refuse (design §4; register entry 9).
  const recorded = opts.extensions ?? recordedExtensionsFor(db);
  const ext = extensionsLine(recorded.list, await readExtensions(db), recorded.source);
  c.expect(ext.label, ext.ok);

  // Where the app list comes from is read first (one catalog query, and the table itself when readable), so that "not set up
  // yet" is judged against the loaded app list: a fourth app's roles count too. Nothing else is read before that line.
  const tableState = await appsTableState(db);
  const codeMap = map;
  let tableMap: OwnershipMap | undefined;
  if (tableState === 'readable') tableMap = (await loadOwnership(db)).map;
  const roles = Number((await rows(`select count(*) as n from pg_roles where rolname = any($1)`, [ownersOf(tableMap ?? codeMap).flatMap((o) => [`${o}_owner`, `${o}_deploy`])]))[0].n);
  if (roles === 0) {
    c.expect('not set up yet: db:roles setup has not run on this database (live step L1), so there is nothing to judge', true);
    return c.result(CHECK_NAME);
  }

  // 0b. Where the app list comes from. The table when it is there and readable; else the code map, cut to what is applied.
  // The foundation's ledger says which migrations ran; it is read here and again for the bridges below.
  const led = map.ledgers.foundation;
  if (!/^[a-z_]+\.[a-z_]+$/.test(led)) throw new Error('migration-safety: the foundation ledger name is not a plain schema.table');
  // The ledger is read at every stage, and after the handover it belongs to foundation_owner: a login with no right
  // to read it must get a red line, never a thrown error that stops the check (a failed query would also poison the
  // surrounding transaction). So the right is asked about first, from the catalog.
  // (looked up by name in the catalog, not by to_regclass, which answers "none" for a schema the login can't enter)
  const ledgerReadable = (await rows(`select coalesce(bool_or(pg_catalog.has_schema_privilege(n.oid, 'usage') and pg_catalog.has_table_privilege(c.oid, 'select')), true) as ok
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = split_part($1, '.', 1) and c.relname = split_part($1, '.', 2)`, [led]))[0].ok === true;
  const ledgerHas = async (file: string) => ledgerReadable && (await rows(`select to_regclass($1) is not null as there`, [led]))[0].there === true
    && (await rows(`select 1 from ${led} where filename = $1`, [file])).length > 0;
  // Which doorway migrations are applied, for the code stand-in and for the seed comparison (unknown when the ledger can't be read).
  const appliedFiles = new Set<string>();
  if (ledgerReadable) for (const [file] of DOORWAY_FILES) if (await ledgerHas(file)) appliedFiles.add(file);
  const gone = DOORWAY_FILES.filter(([file]) => !appliedFiles.has(file)).flatMap(([, names]) => names);
  // Not yet at 0007 (no table): the code map without doorways that no applied migration has made.
  if (tableState === 'absent') map = withoutDoorways(codeMap, gone);
  if (tableMap) map = tableMap;
  const owners = ownersOf(map);
  if (tableState === 'absent') {
    c.expect(`the app list comes from the code map (${owners.length} apps), because foundation.apps does not exist yet: 0007 is not applied`, owners.length > 0);
  } else if (tableState === 'unreadable') {
    c.expect(`the app list can't be read by this login (foundation.apps exists but is not readable), so the code map stands in for it (${owners.length} apps: run this check as master before the handover, or as the foundation's owner after)`, false);
  } else {
    // The three seed rows against the code, with the code cut to the doorway migrations the ledger says ran.
    const drift = ledgerReadable ? seedDrift(map, withoutDoorways(codeMap, gone)) : [];
    c.expect(`the app list comes from foundation.apps (${owners.length} apps), and its seed rows match the code map${ledgerReadable ? '' : ' (not compared with the code: the ledger below is unreadable)'}${drift.length ? `; wrong: ${drift.join('; ')}` : ''}`,
      owners.length > 0 && drift.length === 0);
  }
  // No two apps own the same schema (an overlap would let one app's migrations change another's).
  const schemaOwners = new Map<string, string[]>();
  for (const o of owners) for (const sc of map.schemas[o] ?? []) schemaOwners.set(sc, [...(schemaOwners.get(sc) ?? []), o]);
  const overlaps = [...schemaOwners].filter(([, who]) => who.length > 1).map(([sc, who]) => `${sc}: ${who.join(' and ')}`);
  c.expect(`no app's schemas overlap another's (${schemaOwners.size} schemas of ${owners.length} apps${overlaps.length ? `; wrong: ${overlaps.join('; ')}` : ''})`, schemaOwners.size > 0 && overlaps.length === 0);
  if (opts.policies) {
    // Each app's policy (what its migration gate lets it change) must own exactly the schemas the app list gives it.
    const off: string[] = [];
    for (const [app, policy] of Object.entries(opts.policies)) {
      const own = [...policy.own].map((x) => x.toLowerCase()).sort().join(','), listed = [...(map.schemas[app] ?? [])].sort().join(',');
      if (!(app in map.schemas)) off.push(`${app}: not in the app list`);
      else if (own !== listed) off.push(`${app}: its policy owns [${own}], the app list gives it [${listed}]`);
    }
    c.expect(`each app's migration policy owns exactly the schemas the app list gives it (${Object.keys(opts.policies).length} policies${off.length ? `; wrong: ${off.join('; ')}` : ''})`, Object.keys(opts.policies).length > 0 && off.length === 0);
  }

  // 1. Owners as mapped: every object of every entry is owned by that entry's <owner>_owner.
  let entries = 0, objects = 0, owned = 0, notOwned = 0;
  const wrong: string[] = [], setUpWrong: string[] = [];
  for (const o of owners) {
    const want = `${o}_owner`;
    const lookups: [string, string, unknown[]][] = [
      ...(map.schemas[o] ?? []).map((s) => [`schema ${s}`, `
        select pg_get_userbyid(nspowner) as owner from pg_namespace where nspname = $1
        union all select pg_get_userbyid(c.relowner) from pg_class c where c.relnamespace = to_regnamespace($1)
          and c.relkind in ('r','p','v','m','f','S') and ${NOT_EXT('pg_class', 'c.oid')}
        union all select pg_get_userbyid(p.proowner) from pg_proc p where p.pronamespace = to_regnamespace($1) and ${NOT_EXT('pg_proc', 'p.oid')}`, [s]] as [string, string, unknown[]]),
      ...(map.publicObjects[o] ?? []).map((n) => [`public.${n}`, `
        select pg_get_userbyid(c.relowner) as owner from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname = $1 and c.relkind in ('r','p','v','m','f','S')
        union all select pg_get_userbyid(p.proowner) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = $1`, [n]] as [string, string, unknown[]]),
    ];
    for (const [name, sql, params] of lookups) {
      entries++;
      const found = await rows(sql, params);
      if (!found.length) { wrong.push(`${name}: nothing found`); setUpWrong.push(`${name}: nothing found`); }
      objects += found.length;
      for (const r of found) {
        if (r.owner === want) owned++; else notOwned++;
        if (r.owner !== want) wrong.push(`${name}: ${r.owner}, not ${want}`);
        // SUNSET(leaving-supabase): before the handover the objects are master's, the role Supabase names postgres (register entry 4).
        if (r.owner !== 'postgres') setUpWrong.push(`${name}: ${r.owner}, not postgres`);
      }
    }
  }
  const stage = handoverStage({ roles, owned, notOwned });
  const more = (l: string[]) => `${l.slice(0, 3).join('; ')}${l.length > 3 ? ` (+${l.length - 3})` : ''}`;
  if (stage === 'set-up') {
    c.expect(`ownership is not handed over yet (live step L3): all ${objects} objects of the ${entries} map entries are still master's${setUpWrong.length ? `; wrong: ${more(setUpWrong)}` : ''}`,
      entries > 0 && objects > entries && setUpWrong.length === 0);
  } else {
    c.expect(`every map entry is owned by its owner role (${entries} entries, ${objects} objects${wrong.length ? `; wrong: ${more(wrong)}` : ''}${stage === 'partial' ? `; the handover is half done: ${owned} objects belong to an owner role, ${notOwned} do not` : ''})`,
      entries > 0 && objects > entries && wrong.length === 0);
  }

  // 1b. Nothing in public outside the map is master's (final review M7). A schema entry sweeps its whole schema (1),
  // but public is shared, so its entries are named one by one: an object made in public by hand as master (or by the
  // dashboard) would stay master's and unseen, and an undo would not move it. Read from live 10 Dec 2026: every
  // object in public is on the map (no Supabase object lives there), so any other master-owned one is new. An
  // unmapped object owned by an owner role is an app migration's own new object: fine.
  const inPublic = await rows(PUBLIC_OBJECTS_SQL);
  const strays = unmappedMasterObjects(inPublic as PublicObject[], map);
  c.expect(`nothing in public outside the map is master's (${inPublic.length} objects in public seen${strays.length ? `; not on the map and master's: ${more(strays)}` : ''})`,
    inPublic.length > 0 && strays.length === 0);

  // 2. The owner roles: no login, no row-rule skipping, no superuser, no role creation (and none of the other powers).
  const ownerRoles = await rows(`select rolname, rolcanlogin, rolbypassrls, rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolinherit from pg_roles where rolname = any($1)`, [owners.map((o) => `${o}_owner`)]);
  const badOwners = ownerRoles.filter((r) => r.rolcanlogin || r.rolbypassrls || r.rolsuper || r.rolcreaterole || r.rolcreatedb || r.rolreplication || r.rolinherit)
    .map((r) => `${r.rolname}: ${['rolcanlogin', 'rolbypassrls', 'rolsuper', 'rolcreaterole', 'rolcreatedb', 'rolreplication', 'rolinherit'].filter((k) => r[k]).join(', ')}`);
  c.expect(`each owner role: no login, no row-rule skipping, no superuser, no role creation (${ownerRoles.length}/${owners.length} found${badOwners.length ? `; wrong: ${badOwners.join('; ')}` : ''})`,
    ownerRoles.length === owners.length && badOwners.length === 0);

  // 3. The deploy logins: login, no rights of their own, a member of exactly their owner.
  const deployProblems: string[] = [];
  const deployRoles = await rows(`select rolname, rolcanlogin, rolbypassrls, rolsuper, rolcreaterole, rolcreatedb, rolreplication from pg_roles where rolname = any($1)`, [owners.map((o) => `${o}_deploy`)]);
  for (const r of deployRoles) {
    const own = r.rolname.replace(/_deploy$/, '_owner');
    if (!r.rolcanlogin) deployProblems.push(`${r.rolname}: no login`);
    if (r.rolbypassrls || r.rolsuper || r.rolcreaterole || r.rolcreatedb || r.rolreplication) deployProblems.push(`${r.rolname}: has powers`);
    const member = (await rows(`select pg_get_userbyid(roleid) as role from pg_auth_members where member = (select oid from pg_roles where rolname = $1)`, [r.rolname])).map((m) => m.role as string);
    if (member.length !== 1 || member[0] !== own) deployProblems.push(`${r.rolname}: member of ${member.join(', ') || 'nothing'}, not just ${own}`);
    // The step into its owner must be a step only (design §5.1): set true, inherit false, so the deploy login holds none of the owner's rights until it steps in.
    const flags = (await rows(`select m.set_option, m.inherit_option from pg_auth_members m where m.member = (select oid from pg_roles where rolname = $1) and m.roleid = (select oid from pg_roles where rolname = $2)`, [r.rolname, own]))[0];
    if (flags && flags.set_option !== true) deployProblems.push(`${r.rolname}: cannot step into ${own}`);
    if (flags && flags.inherit_option !== false) deployProblems.push(`${r.rolname}: inherits ${own}'s rights`);
    const owned = Number((await rows(`select (select count(*) from pg_class where relowner = u.oid) + (select count(*) from pg_proc where proowner = u.oid)
      + (select count(*) from pg_namespace where nspowner = u.oid) as n from pg_roles u where u.rolname = $1`, [r.rolname]))[0].n);
    if (owned) deployProblems.push(`${r.rolname}: owns ${owned} object(s)`);
  }
  const deployGrants = await rows(`${ACL_ROWS} where r.rolname = any($1)`, [owners.map((o) => `${o}_deploy`)]);
  if (deployGrants.length) deployProblems.push(`${deployGrants.length} grant(s) to a deploy login (${deployGrants.slice(0, 2).map((g) => `${g.grantee} ${g.priv} on ${g.obj}`).join('; ')})`);
  c.expect(`each deploy login: login, no rights of its own, a member of exactly its owner (${deployRoles.length}/${owners.length} found${deployProblems.length ? `; wrong: ${deployProblems.join('; ')}` : ''})`,
    deployRoles.length === owners.length && deployProblems.length === 0);

  // 4. The bridges are exactly the listed ones. Missing: the listed right isn't held. Extra: an app owner (or, in
  // the foundation's schema, master) holds a right on something it doesn't own that isn't listed.
  // Between L1 and L3 only the bridges that steps have granted so far are listed: setup's after L1, plus 0006's once the
  // foundation's ledger says 0006 ran (after L2). A bridge held early or half-held is an extra or a missing one.
  // 0007's bridges are listed once the ledger says 0007 ran, at any stage: live, it runs after the handover (L3). 0008's
  // likewise, once the ledger says 0008 ran.
  if (!ledgerReadable) c.expect(`the foundation's ledger can't be read by this login, so the applied migrations are unknown (${led}: run this check as master before the handover, or as the foundation's owner after)`, false);
  const applied0006 = stage === 'set-up' ? await ledgerHas(BRIDGES_0006_FILE) : true;
  const applied0007 = await ledgerHas(BRIDGES_0007_FILE);
  const applied0008 = await ledgerHas(BRIDGES_0008_FILE);
  const st = bridgeStages(map);
  // From 0012 on, create on public has a line of its own (4b), so VehicleComparo's is no bridge any more. Until the handover it
  // still is, 0012 or not: the handover needs it, and setup gives it for that. That is why the stage counts too.
  // Half done counts as handed over: a right that is open is always said, and the line says to finish the handover first.
  const closed = (await ledgerHas(CLOSED_FROM_FILE)) && stage !== 'set-up';
  const judgedHere = (k: string) => !(closed && k === key(TAKEN_BACK));
  const listed = [...(stage === 'set-up' ? [...st.setup, ...(applied0006 ? st.b0006 : [])] : [...st.setup, ...st.b0006, ...st.handover]),
    ...(applied0007 ? st.b0007 : []), ...(applied0008 ? st.b0008 : [])].filter((b) => judgedHere(key(b)));
  const want = new Set(listed.map(key));
  // Missing means no EXPLICIT entry for the named grantee (or it owns the thing): has_*_privilege would be
  // satisfied through PUBLIC or another membership and hide a missing grant.
  const explicit = new Set((await rows(`${ACL_ROWS} where r.rolname = any($1)`, [[...new Set(Object.values(st).flat().map((b) => b.grantee))]]))
    .map((g) => `${g.grantee} ${String(g.priv).toLowerCase()} on ${g.kind} ${g.obj}`));
  const missing: string[] = [];
  for (const b of listed) {
    if (explicit.has(key(b))) continue;
    const ownerSql = { schema: `select pg_get_userbyid(nspowner) as o from pg_namespace where oid = to_regnamespace($1)`,
      table: `select pg_get_userbyid(relowner) as o from pg_class where oid = to_regclass($1)`,
      // Found by the same spelling ACL_ROWS gives a function (its argument names included, as 0007's are), not by
      // to_regprocedure, which refuses argument names and would stop the check instead of reporting the bridge missing.
      function: `select pg_get_userbyid(p.proowner) as o from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' = $1` }[b.kind];
    const owner = (await rows(ownerSql, [b.object]))[0]?.o;
    if (owner !== b.grantee) missing.push(key(b));
  }
  // SUNSET(leaving-supabase): the check names the master role postgres, which Supabase calls its master (register entry 4).
  const held = await rows(`${ACL_ROWS} where r.rolname = any($1) and a.owner <> x.grantee and a.schema not in ('pg_catalog', 'information_schema')
    and (r.rolname <> 'postgres' or a.schema = 'foundation')`, [[...appOwners(map), 'postgres']]);
  const extra = held.map((g) => `${g.grantee} ${String(g.priv).toLowerCase()} on ${g.kind} ${g.obj}`).filter((k) => !want.has(k) && judgedHere(k));
  c.expect(`the bridges are exactly the ${listed.length} listed${stage === 'set-up' ? ` for now (setup's${applied0006 ? ' and 0006\'s' : ', 0006\'s not applied yet'}; the handover adds the rest)` : ''}${applied0007 ? ', 0007\'s included' : ', 0007\'s not applied yet'}${applied0008 ? ', 0008\'s included' : ', 0008\'s not applied yet'} (${held.length} grants to app owners seen; ${missing.length} missing${missing.length ? `: ${missing.slice(0, 3).join('; ')}` : ''}; ${extra.length} extra${extra.length ? `: ${extra.slice(0, 3).join('; ')}` : ''})`,
    listed.length > 0 && held.length > 0 && missing.length === 0 && extra.length === 0);

  // 4b. From 0012 on: who may create in public, and who may make temporary objects. Asked of PUBLIC (everyone) and of every
  // role of ours or the API's, by what the role can do, so a right that came by another road (PUBLIC, a membership) counts too.
  if (await ledgerHas(CLOSED_FROM_FILE)) {
    const asked = [...owners.flatMap((o) => [`${o}_owner`, `${o}_deploy`]), ...PUBLIC_ROLES, 'authenticator'];
    // ('public' in the role's place is Postgres's word for everyone.)
    const holders = async (may: (role: string) => string) => {
      const r = (await rows(`select ${may(`'public'`)} as everyone, array(select r.rolname::text from pg_roles r where r.rolname = any($1) and ${may('r.oid')} order by 1) as roles`, [asked]))[0];
      return r.everyone === true ? ['everyone (PUBLIC)'] : (r.roles as string[]);
    };
    const mayCreate = (await holders((role) => `pg_catalog.has_schema_privilege(${role}, 'public', 'CREATE')`)).filter((r) => r !== 'foundation_owner' && (closed || r !== TAKEN_BACK.grantee));
    c.expect(`only the foundation and the master account may create in public${closed ? '' : ` (and ${TAKEN_BACK.grantee}, until the handover)`}${mayCreate.length ? `; wrong: ${mayCreate.join(', ')} may too. To do: ${stage === 'partial' ? 'finish the handover first, then ' : ''}take that right back, as step C2 of "Foundation 0.8.2: going live" does (docs/database.md)` : ''}`, mayCreate.length === 0);
    const temporary = await holders((role) => `pg_catalog.has_database_privilege(${role}, (select d.oid from pg_database d where d.datname = current_database()), 'TEMPORARY')`);
    c.expect(`no app role or visitor may make temporary objects${temporary.length ? `; wrong: ${temporary.join(', ')} may. To do: take that right back, as step C2 of "Foundation 0.8.2: going live" does (docs/database.md)` : ''}`, temporary.length === 0);
  }

  // 5. "New functions start locked" holds for each owner: its default function rights give nothing to everyone
  // (PUBLIC) or to the API roles. Read from the catalog: the default is what makes a function it creates locked.
  const defaultsBad: string[] = [];
  for (const o of owners) {
    const d = await rows(`select d.defaclnamespace = 0 as global, coalesce(n.nspname, '') as schema,
        (select pg_catalog.string_agg(coalesce(g.rolname, 'PUBLIC'), ', ') from aclexplode(d.defaclacl) x left join pg_roles g on g.oid = x.grantee
          where x.grantee <> d.defaclrole and (x.grantee = 0 or g.rolname = any($2))) as open_to
      from pg_default_acl d left join pg_namespace n on n.oid = d.defaclnamespace
      where d.defaclrole = (select oid from pg_roles where rolname = $1) and d.defaclobjtype = 'f'`, [`${o}_owner`, PUBLIC_ROLES]);
    // The owner-wide default must exist; schema-specific defaults add to it, so any of them open to everyone is red too.
    if (!d.some((r) => r.global)) defaultsBad.push(`${o}_owner: no default set`);
    for (const r of d) if (r.open_to) defaultsBad.push(`${o}_owner: new functions${r.global ? '' : ` in ${r.schema}`} open to ${r.open_to}`);
  }
  c.expect(`new functions start locked for each owner role (${owners.length - defaultsBad.length}/${owners.length}${defaultsBad.length ? `; wrong: ${defaultsBad.join('; ')}` : ''})`, defaultsBad.length === 0);

  // SUNSET(leaving-supabase): probes supabase_auth_admin, Supabase's sign-in service account (register entry 7).
  // 6. The sign-up hook's grant to Supabase's sign-in service survived the handover (Postgres keeps grants through
  // an owner change; this confirms it). Same three rights the identity check reads, plus the public hook if it exists.
  const hook = (await rows(`select pg_catalog.has_schema_privilege('supabase_auth_admin', 'foundation', 'usage') as u,
      pg_catalog.has_table_privilege('supabase_auth_admin', 'foundation.members', 'select') as s,
      pg_catalog.has_function_privilege('supabase_auth_admin', to_regprocedure('foundation.hook_before_user_created(jsonb)'), 'execute') as x,
      case when to_regprocedure('public.hook_before_user_created(jsonb)') is null then true
           else pg_catalog.has_function_privilege('supabase_auth_admin', to_regprocedure('public.hook_before_user_created(jsonb)'), 'execute') end as p`))[0];
  c.expect(`the sign-up hook may still run for Supabase's sign-in service (schema ${hook.u === true ? 'yes' : 'NO'}, guest list ${hook.s === true ? 'yes' : 'NO'}, hook ${hook.x === true ? 'yes' : 'NO'}, public hook ${hook.p === true ? 'yes' : 'NO'})`,
    hook.u === true && hook.s === true && hook.x === true && hook.p === true);

  // 7. foundation_signin: master's, and its two functions run only by foundation_owner.
  const sch = await rows(`select pg_get_userbyid(nspowner) as owner from pg_namespace where nspname = 'foundation_signin'`);
  const fns = await rows(`select p.proname, pg_get_userbyid(p.proowner) as owner, p.proacl is not null as has_acl,
      (select coalesce(pg_catalog.string_agg(coalesce(g.rolname, 'PUBLIC'), ', '), '') from aclexplode(coalesce(p.proacl, '{}')) x left join pg_roles g on g.oid = x.grantee
        where x.grantee <> p.proowner and g.rolname is distinct from 'foundation_owner') as others,
      pg_catalog.has_function_privilege('foundation_owner', p.oid, 'execute') as foundation_runs
    from pg_proc p where p.pronamespace = to_regnamespace('foundation_signin')`);
  const chokeBad = [
    ...(sch[0]?.owner === 'postgres' ? [] : [`schema owned by ${sch[0]?.owner ?? 'nobody'}`]),
    ...fns.flatMap((f) => [
      ...(f.owner === 'postgres' ? [] : [`${f.proname} owned by ${f.owner}`]),
      ...(f.has_acl ? [] : [`${f.proname} has the open default rights`]),
      ...(f.others ? [`${f.proname} also runnable by ${f.others}`] : []),
      ...(f.foundation_runs === true ? [] : [`${f.proname} not runnable by foundation_owner`]),
    ]),
  ];
  c.expect(`foundation_signin is master's and its ${fns.length} functions run only for foundation_owner${chokeBad.length ? ` (wrong: ${chokeBad.join('; ')})` : ''}`,
    sch.length === 1 && fns.length === 2 && chokeBad.length === 0);

  // 8. Each ledger has its fingerprint and who-applied-it columns.
  const noCols: string[] = [];
  let ledgers = 0;
  for (const o of owners) {
    const [schema, table] = map.ledgers[o].split('.');
    const cols = (await rows(`select attname from pg_attribute where attrelid = to_regclass($1) and attname = any('{fingerprint,applied_by}') and not attisdropped`, [`${schema}.${table}`])).map((r) => r.attname);
    ledgers++;
    for (const col of ['fingerprint', 'applied_by']) if (!cols.includes(col)) noCols.push(`${map.ledgers[o]} lacks ${col}`);
  }
  c.expect(`each of the ${ledgers} ledgers has fingerprint and applied_by${noCols.length ? ` (wrong: ${noCols.join('; ')})` : ''}`, ledgers === owners.length && noCols.length === 0);

  return c.result(CHECK_NAME);
}

// Every object in public that the handover could move: tables, views, sequences (not a table's own), functions,
// stand-alone types; never an extension's. Its kind, name and owner.
export type PublicObject = { kind: string; name: string; owner: string };
export const PUBLIC_OBJECTS_SQL = `
  select case c.relkind when 'v' then 'view' when 'm' then 'materialized view' when 'S' then 'sequence' when 'f' then 'foreign table' else 'table' end as kind,
         c.relname as name, pg_get_userbyid(c.relowner) as owner
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p','v','m','f','S') and ${NOT_EXT('pg_class', 'c.oid')}
      and not (c.relkind = 'S' and exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid
                                             and d.refclassid = 'pg_class'::regclass and d.deptype in ('a', 'i')))
  union all select 'function', p.proname, pg_get_userbyid(p.proowner) from pg_proc p where p.pronamespace = 'public'::regnamespace and ${NOT_EXT('pg_proc', 'p.oid')}
  union all select 'type', t.typname, pg_get_userbyid(t.typowner) from pg_type t where t.typnamespace = 'public'::regnamespace
      and (t.typtype in ('e', 'd', 'r') or (t.typtype = 'c' and (select relkind from pg_class where oid = t.typrelid) = 'c')) and ${NOT_EXT('pg_type', 't.oid')}`;
// SUNSET(leaving-supabase): master is the role named postgres (register entry 4).
export function unmappedMasterObjects(objects: PublicObject[], map: OwnershipMap): string[] {
  const mapped = new Set(ownersOf(map).flatMap((o) => map.publicObjects[o]));
  return objects.filter((x) => x.owner === 'postgres' && !mapped.has(x.name)).map((x) => `${x.kind} public.${x.name}`).sort();
}

// Every explicit grant on a schema, table-like thing or function, one row per right: kind, object name, who holds it
// (by role name), the right, the object's owner and its schema. Join the role with `r`, the row with `a` and `x`.
const ACL_ROWS = `select a.kind, a.obj, r.rolname as grantee, x.privilege_type as priv
  from (select 'schema' as kind, n.nspname as obj, n.nspname as schema, n.nspowner as owner, n.nspacl as acl from pg_namespace n
        union all select 'table', n.nspname || '.' || c.relname, n.nspname, c.relowner, c.relacl from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where c.relkind in ('r','p','v','m','f','S')
        union all select 'function', n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', n.nspname, p.proowner, p.proacl
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace) a
  cross join lateral aclexplode(a.acl) x
  join pg_roles r on r.oid = x.grantee`;
