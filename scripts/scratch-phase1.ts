// Block phase1Rehearsal of the scratch suite (Ostiarch phase 1, Task 13): the whole of phase 1, end to end, in live's order.
//   1. Live as it was before phase 1: foundation 0001-0006 (already applied by the suite), then the handover, as live step L3 did it: its
//      own before-and-after check first (every owner's HANDOVER_SUITE), then the real statements, then the ledgers fingerprinted (L4).
//   2. P2: foundation 0007-0009, through the real deploy runner (applyFoundationAsDeploy), as foundation_deploy, with --until naming
//      0009 (without it the runner refuses three waiting files at once; asserted).
//   2b. Since 0.7.1: P2 stops at 0009 (a partial run, no version recorded); after P3, foundation 0010 as foundation_deploy
//      (--until 0010). Since 0.8.1 that is a partial run too, recording no version; then foundation 0011 as foundation_deploy
//      (--until 0011), since 0.8.2 a partial run as well; then foundation 0012 as foundation_deploy, which records the version.
//      Right before 0012 comes step C2 of "Foundation 0.8.2: going live", as docs/database.md has it: two rights are taken back.
//      Everything after it runs without them, as on live.
//   3. P3: VehicleComparo's 0020 and its declaration, through the real app runner (applyAppMigrations with access), as
//      vehiclecomparo_deploy; then Palimpath's declaration the same way, as palimpath_deploy.
// Then the checks: the handover check run again on the result (it refuses before writing anything: see that line); every made-up person's access identical before and after phase 1; the owner's acceptance test (design §5.1);
// whitelist, transfer_app_owner('foundation') and leaving through the change path with VehicleComparo's live guest-list trigger in
// place; and checkAccessIntegrity green. Each step's time is printed.
//
// The foundation's repository is public and self-contained, so nothing here reads an app's files. Neither app exists on an empty
// database, so stand-ins are made for what live has (Task 13 ruling R13a; the same pattern as scratch-guestlist11b.ts):
//   - every object of both apps on the ownership map (standIns, scripts/scratch-roles.ts);
//   - what VehicleComparo left on the guest list: its three write rules, Supabase's rights for signed-in people and its old guard
//     (legacySideDoorSql, scripts/scratch-guestlist11b.ts), and its exactly-one-owner check: the unique index members_one_owner and
//     the constraint trigger members_exactly_one_owner, which waits for the save (its 0008_owner_role.sql:13-34, same body);
//   - VehicleComparo's door as it is today: is_member(), can_edit_values() and can_set_cap() with live's bodies (0002, 0019), and
//     two of its read rules (settings_read, fields_read) asking is_member(). The stand-in 0020 moves them as the real one does.
// The proof with VehicleComparo's REAL migrations is VehicleComparo's own rehearsal (its npm run rehearse).
// Runs from scripts/test-scratch.ts on 0001-0006, inside the suite's one transaction; everything here is rolled back in its own
// savepoint before it returns. The runners commit for real, which would end that transaction, so their connection is the suite's,
// with begin / commit / rollback played as a savepoint (as scratch-declaration.ts does); commit runs the checks that wait for the save
// first, as a real commit would. Made-up people only, with .invalid addresses built at run time.
// SUNSET(leaving-supabase): visitors are Supabase's authenticated role, signed in through request.jwt.claims (register entry 6).
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import type { AppAccess } from '../src/access';
import {
  addMadeUpSignIn, applyAppMigrations, applyFoundationAsDeploy, CLOSING_SQL, describeDbError, DOORWAYS_0007, DOORWAYS_0008, DOORWAYS_0009, DOORWAYS_0011, FOUNDATION_DIR,
  FOUNDATION_SUITE, fingerprintRows, handoverSql, loadOwnership, OWNERSHIP, verifyHandover, type HandoverSuite, type OwnershipMap, type SuiteTiming,
} from '../src/db/index';
import { addSnapshotWorld, checkAccessIntegrity, type Probe } from '../src/checks/index';
import { standIns } from './scratch-roles';
import { legacySideDoorSql } from './scratch-guestlist11b';
import { doorsOpen, GIVE_TEMPORARY, rightsNow } from './scratch-closing';

type Expect = (label: string, pass: boolean) => void;
type Who = { label: string; sub: string; email: string };

// VehicleComparo's exactly-one-owner check as live has it (its 0008_owner_role.sql:13-34), moved onto foundation.members with the
// table. The body counts owners through public.members, as VehicleComparo's does.
export const ONE_OWNER_SQL = [
  'create unique index members_one_owner on foundation.members ((true)) where role = \'owner\'',
  `create or replace function public.check_one_owner() returns trigger language plpgsql security definer set search_path = '' as $f$
   declare n int;
   begin
     select count(*) into n from public.members where role = 'owner';
     if n <> 1 then raise exception 'There must be exactly one owner (this change would leave %).', n; end if;
     return null;
   end $f$`,
  'revoke execute on function public.check_one_owner() from public, anon, authenticated, service_role',
  `create constraint trigger members_exactly_one_owner after insert or update or delete on foundation.members
     deferrable initially deferred for each row execute function public.check_one_owner()`,
];

// VehicleComparo's door today: live's bodies (is_member asks the foundation; can_edit_values is "any guest", 0002; can_set_cap is
// "the owner", 0019), and two read rules on is_member() over stand-in tables that each hold one row.
export const VC_DOOR_TODAY_SQL = [
  `create or replace function public.is_member() returns boolean language sql stable security definer set search_path = '' as $f$ select foundation.is_member() $f$`,
  `create or replace function public.can_edit_values() returns boolean language sql stable security definer set search_path = '' as $f$ select public.is_member() $f$`,
  `create or replace function public.can_set_cap() returns boolean language sql stable security definer set search_path = '' as $f$
     select exists (select 1 from foundation.my_member() m where m.role = 'owner') $f$`,
  ...['is_member', 'can_edit_values', 'can_set_cap'].flatMap((f) => [`revoke execute on function public.${f}() from public, anon, service_role`, `grant execute on function public.${f}() to authenticated`]),
  ...['settings', 'fields'].flatMap((t) => [
    `alter table public.${t} enable row level security`,
    `grant select on public.${t} to authenticated`,
    `create policy ${t}_read on public.${t} for select to authenticated using (public.is_member())`,
    `insert into public.${t} (value) values ('canary')`,
  ]),
  // The AI cap's write rule, cut down to its one question (live's also asks can_administer() and names the key).
  'grant update on public.settings to authenticated',
  'create policy settings_cap on public.settings for update to authenticated using (public.can_set_cap()) with check (public.can_set_cap())',
];

// The stand-in of VehicleComparo's 0020, shaped as the real one (its read rules move to can_use; values and the cap ask can()).
export const STAND_IN_0020 = `-- stand-in for VehicleComparo's 0020_access_per_app.sql (Task 13 rehearsal)
alter policy settings_read on public.settings using (public.can_use('vehiclecomparo'));
alter policy fields_read on public.fields using (public.can_use('vehiclecomparo'));
create or replace function public.can_edit_values()
returns boolean language sql stable security definer set search_path = '' as $$
  select foundation.can('vehiclecomparo', 'edit_values')
$$;
create or replace function public.can_set_cap()
returns boolean language sql stable security definer set search_path = '' as $$
  select foundation.can('vehiclecomparo', 'set_ai_cap')
$$;
`;
// VehicleComparo's access.ts and Palimpath's, as they are (Palimpath adds no names).
export const VC_ACCESS: AppAccess = {
  app: 'vehiclecomparo',
  capabilities: [{ name: 'edit_values', label: 'Edit values', defaultRoles: ['member', 'admin'] }, { name: 'set_ai_cap', label: 'Set the monthly AI cap' }],
};
export const PP_ACCESS: AppAccess = { app: 'palimpath', capabilities: [] };

// The apps' handover suites, as stand-ins (each app's real one lives in its own folder, scripts/snapshot-probes.ts).
const VISITORS = ['owner', 'admin', 'member', 'stranger', 'anon', 'server'] as const;
const at = (local: string) => [local, 'example.invalid'].join('@'); // built at run time: no address in this file
const suitePeople = (app: string) => ({ owner: at(`p1-${app}-owner`), admin: at(`p1-${app}-admin`), member: at(`p1-${app}-member`), stranger: at(`p1-${app}-stranger`) });
export function standInSuites(phase: 'today' | 'phase1'): HandoverSuite[] {
  const vc: Probe[] = VISITORS.flatMap((v) => [
    { name: `vehiclecomparo stand-in: can_edit_values() as ${v}`, visitor: v, sql: 'select public.can_edit_values() as r' },
    { name: `vehiclecomparo stand-in: can_set_cap() as ${v}`, visitor: v, sql: 'select public.can_set_cap() as r' },
    { name: `vehiclecomparo stand-in: settings read as ${v}`, visitor: v, sql: 'select count(*) as n from public.settings' },
  ]);
  const pp: Probe[] = VISITORS.flatMap((v) => [
    { name: `palimpath stand-in: may use palimpath as ${v}`, visitor: v, sql: phase === 'today' ? 'select public.is_member() as r' : "select public.can_use('palimpath') as r" },
  ]);
  return [
    { owner: 'vehiclecomparo', people: suitePeople('vc'), world: addSnapshotWorld, probes: vc },
    { owner: 'palimpath', people: suitePeople('pp'), world: addSnapshotWorld, probes: pp },
  ];
}

export async function phase1Rehearsal(db: pg.Client, expect: Expect, ctx: { ownerSub: string; ownerEmail: string; version: string }): Promise<void> {
  const E = (label: string, pass: unknown) => expect(`phase1Rehearsal: ${label}`, Boolean(pass));
  const timings: [string, number][] = [];
  const timed = async <T>(label: string, fn: () => Promise<T>): Promise<T> => {
    const t0 = Date.now();
    try { return await fn(); } finally {
      const ms = Date.now() - t0;
      timings.push([label, ms]);
      console.log(`   ⏱ ${label}: ${(ms / 1000).toFixed(1)} s`);
    }
  };
  const dir = mkdtempSync(join(tmpdir(), 'scratch-phase1-'));
  await db.query('savepoint phase1');
  try {
    const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0] as Record<string, unknown>;
    // As an owner role, for what master may no longer read after the handover (the ledgers).
    const oneAs = async (role: string, sql: string) => {
      await db.query(`set local role ${role}`);
      try { return await one(sql); } finally { await db.query('reset role'); }
    };
    const path = (await one('show search_path')).search_path as string;
    const owner: Who = { label: 'the owner', sub: ctx.ownerSub, email: ctx.ownerEmail };
    const JANE = at('jane.doe'), JOHN = at('john.smith'), JOAN = at('joan.anderson'), STRANGER = at('not.invited'), YURI = at('yuri.yellow');
    let jane!: Who, john!: Who, joan!: Who, stranger!: Who;

    // ── 1. Live today: the stand-ins, the made-up people, the handover (L3) and the fingerprints (L4) ──────────────────────
    await timed('live today: the stand-ins and the made-up people', async () => {
      // Live was set up before 0.8.2, when setup left everyone the right to make temporary objects (Postgres's own default).
      await db.query(GIVE_TEMPORARY);
      await standIns(db);
      for (const s of [...legacySideDoorSql, ...ONE_OWNER_SQL, ...VC_DOOR_TODAY_SQL]) await db.query(s);
      jane = { label: 'Jane Doe (member)', sub: await addMadeUpSignIn(db, JANE), email: JANE };
      john = { label: 'John Smith (member)', sub: await addMadeUpSignIn(db, JOHN), email: JOHN };
      joan = { label: 'Joan Anderson (member)', sub: await addMadeUpSignIn(db, JOAN), email: JOAN };
      stranger = { label: 'a signed-in stranger', sub: await addMadeUpSignIn(db, STRANGER), email: STRANGER };
      // As live's were added: as master, with the old role column. Live has one owner and no Admins, so the made-up guests are Members.
      // (An old-style Admin is not modelled: 0007 maps them to Admin of both apps but leaves their role copy saying "admin", which the
      // access-integrity check reports. Live has none; noted in the Task 13 report.)
      for (const [email, name, role] of [[JANE, 'Jane Doe', 'member'], [JOHN, 'John Smith', 'member'], [JOAN, 'Joan Anderson', 'member']])
        await db.query('insert into public.members (email, name, role) values ($1, $2, $3)', [email, name, role]);
      await db.query('select foundation.add_former_guest()');
    });
    const guards = (await one(`select string_agg(tgname, ',' order by tgname) as t from pg_trigger where tgrelid = 'foundation.members'::regclass and not tgisinternal
      and tgname in ('members_guard', 'members_exactly_one_owner')`)).t;
    E(`live today's guest-list triggers are in place before phase 1 (${guards})`, guards === 'members_exactly_one_owner,members_guard');

    // The map L3 handed over: the ownership map without the doorways 0007-0011 add (they don't exist yet).
    const later = new Set([...DOORWAYS_0007, ...DOORWAYS_0008, ...DOORWAYS_0009, ...DOORWAYS_0011]);
    const mapToday: OwnershipMap = {
      schemas: OWNERSHIP.schemas,
      publicObjects: { ...OWNERSHIP.publicObjects, foundation: OWNERSHIP.publicObjects.foundation.filter((n) => !later.has(n)) },
      ledgers: OWNERSHIP.ledgers,
    };
    const handoverTimings: SuiteTiming[] = [];
    const checkToday = await timed("L3: the handover's own before-and-after check (every owner's suite)", async () => {
      await db.query("set local search_path = ''");
      try { return await verifyHandover(db, { map: mapToday, suites: [FOUNDATION_SUITE, ...standInSuites('today')], showValues: true, timings: handoverTimings }); }
      catch (e) { return [describeDbError(e)]; }
      finally { await db.query("select set_config('search_path', $1, true)", [path]).catch(() => {}); }
    });
    E(`L3 as live did it: each owner's suite answers identically before and after the handover (${checkToday.join('; ')})`, checkToday.length === 3 && checkToday.every((l) => /identical before and after/.test(l)));
    await timed('L3: the handover itself, and L4: the ledgers fingerprinted', async () => {
      // The checks that wait for the save run first, as between live's transactions: Postgres won't change a table's owner while
      // any are queued (the made-up people's inserts queued VehicleComparo's exactly-one-owner check).
      await db.query('set constraints all immediate');
      await db.query('set constraints all deferred');
      await db.query("set local search_path = ''");
      try { for (const s of handoverSql(mapToday)) await db.query(s); }
      finally { await db.query("select set_config('search_path', $1, true)", [path]).catch(() => {}); }
      await db.query('set local role foundation_owner');
      const rows = (await db.query('select filename, fingerprint from foundation.applied_migrations')).rows as { filename: string; fingerprint: string | null }[];
      const plan = fingerprintRows(FOUNDATION_DIR, rows);
      if ('refuse' in plan) throw new Error(plan.refuse);
      for (const r of plan.rows) await db.query('update foundation.applied_migrations set fingerprint = $2 where filename = $1 and fingerprint is null', [r.filename, r.sha256]);
      await db.query('reset role');
    });
    const handed = await one(`select pg_get_userbyid((select relowner from pg_class where oid = 'foundation.members'::regclass)) as fm,
        pg_get_userbyid((select relowner from pg_class where oid = 'public.settings'::regclass)) as vc,
        pg_get_userbyid((select nspowner from pg_namespace where nspname = 'palimpath')) as pp`);
    E(`live today: the guest list is foundation_owner's (${handed.fm}), VehicleComparo's tables vehiclecomparo_owner's (${handed.vc}), Palimpath's schema palimpath_owner's (${handed.pp})`,
      handed.fm === 'foundation_owner' && handed.vc === 'vehiclecomparo_owner' && handed.pp === 'palimpath_owner');

    // ── Each person's access, asked the same way before and after ───────────────────────────────────────────────────
    // "May use": today the guest list's door (is_member(): on the list = every app); after phase 1 each app's can_use. Plus what
    // VehicleComparo answers (its read rule, values, the cap) and the guest list's role column, read as master.
    const ask = async (who: Who | null, sql: string): Promise<string> => {
      await db.query('savepoint ask');
      try {
        await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(who ? { sub: who.sub, email: who.email, role: 'authenticated' } : { role: 'anon' })]);
        await db.query(`set local role ${who ? 'authenticated' : 'anon'}`);
        return String(Object.values((await db.query(sql)).rows[0] ?? {})[0]);
      } catch (e) { return `err ${(e as { code?: string }).code ?? '?'}`; }
      finally { await db.query('rollback to savepoint ask'); await db.query('reset role'); }
    };
    const accessOf = async (phase: 'today' | 'phase1') => {
      const out: string[] = [];
      for (const who of [owner, jane, john, joan, stranger, null]) {
        const use = (app: string) => ask(who, phase === 'today' ? 'select public.is_member()' : `select public.can_use('${app}')`);
        const role = who ? (await one('select role from foundation.members where email = $1 and left_at is null', [who.email]))?.role ?? 'not on the list' : '-';
        out.push(`${who?.label ?? 'signed out'}: vehiclecomparo ${await use('vehiclecomparo')}, palimpath ${await use('palimpath')}, reads ${await ask(who, 'select count(*) from public.settings')}, `
          + `edits ${await ask(who, 'select public.can_edit_values()')}, cap ${await ask(who, 'select public.can_set_cap()')}, role ${role}`);
      }
      return out;
    };
    const accessToday = await accessOf('today');

    // ── 2. P2: foundation 0007-0009 through the real deploy runner, as foundation_deploy ─────────────────────────────
    // The runner's connection: the suite's own, as the given login, its transaction control played as a savepoint.
    const viaLogin = (login: string) => {
      let open = false;
      return async () => ({
        query: async (sql: string, params?: unknown[]) => {
          if (sql === 'begin') { open = true; return db.query('savepoint runner_tx'); }
          if (sql === 'commit' || sql === 'rollback') {
            if (!open) return { rows: [] };
            open = false;
            if (sql === 'commit') { await db.query('set constraints all immediate'); await db.query('set constraints all deferred'); await db.query('release savepoint runner_tx'); }
            else { await db.query('rollback to savepoint runner_tx'); await db.query('release savepoint runner_tx'); }
            await db.query(`set local role ${login}`);
            return db.query('select set_config($1, $2, true)', ['search_path', path]);
          }
          return db.query(sql, params);
        },
        end: async () => {},
      }) as unknown as pg.Client;
    };
    const URL_VAR = 'SCRATCH_PHASE1_DEPLOY_URL';
    const asLogin = async <T>(login: string, fn: () => Promise<T>): Promise<T> => {
      await db.query(`grant ${login} to postgres with set true, inherit false`);
      process.env[URL_VAR] = [`postgresql://${login}.scratch`, 'pw@db.example.invalid:5432/postgres'].join(':');
      await db.query(`set local role ${login}`);
      try { return await fn(); } finally {
        delete process.env[URL_VAR];
        await db.query('reset role');
        await db.query('select set_config($1, $2, true)', ['search_path', path]);
        await db.query(`revoke ${login} from postgres`);
      }
    };
    const without = await asLogin('foundation_deploy', async () => {
      await db.query('savepoint p2_without_until');
      try { await applyFoundationAsDeploy({ version: ctx.version, urlVar: URL_VAR, connect: viaLogin('foundation_deploy') }); return 'NOT refused'; }
      catch (e) { return describeDbError(e); }
      finally { await db.query('rollback to savepoint p2_without_until'); }
    });
    // Six since foundation 0.8.2 (0007-0012 wait on a database at 0006); live had three at P2 (0.7.0).
    E(`P2 without --until is refused, nothing applied (so the phrasebook names the last file): ${without.slice(0, 160)}`, /6 migrations are waiting/.test(without) && /nothing applied/.test(without));
    const p2 = await timed('P2: foundation 0007-0009 as foundation_deploy (npm run db:foundation -- --until 0009_ostiarch_reads.sql)', () => asLogin('foundation_deploy', async () => {
      try { return await applyFoundationAsDeploy({ version: ctx.version, until: '0009_ostiarch_reads.sql', urlVar: URL_VAR, connect: viaLogin('foundation_deploy') }); }
      catch (e) { return { error: describeDbError(e) }; }
    }));
    const p2Ledger = (await oneAs('foundation_owner', `select string_agg(filename || ':' || applied_by, ',' order by filename) as l from foundation.applied_migrations where filename >= '0007'`)).l;
    // Since foundation 0.7.1 the folder holds 0010 (and since 0.8.1, 0011; since 0.8.2, 0012) too, so P2 (--until 0009, as live ran
    // it with 0.7.0) is a partial run and records no version; the 0.8.2 step below applies 0012 and records it.
    E(`P2: the deploy runner applies 0007-0009 as foundation_deploy, a partial run that records no version (${'error' in p2 ? p2.error : `applied ${p2.applied.join(', ')}; version recorded: ${p2.recorded}`}; ledger ${p2Ledger})`,
      !('error' in p2) && p2.applied.join() === '0007_apps_roles_capabilities.sql,0008_change_path_and_log.sql,0009_ostiarch_reads.sql' && !p2.recorded
      && p2Ledger === '0007_apps_roles_capabilities.sql:foundation_deploy,0008_change_path_and_log.sql:foundation_deploy,0009_ostiarch_reads.sql:foundation_deploy');
    const afterP2 = await one(`select (select count(*) from pg_trigger where tgrelid = 'foundation.members'::regclass and tgname = 'members_guard')::int as guard,
        (select count(*) from pg_trigger where tgrelid = 'foundation.members'::regclass and tgname = 'members_exactly_one_owner')::int as one_owner`);
    E(`P2 retires VehicleComparo's old guard (${afterP2.guard} left) and keeps its exactly-one-owner check (${afterP2.one_owner})`, afterP2.guard === 0 && afterP2.one_owner === 1);
    // Ruling J: between P2 and P8, VehicleComparo's old /admin still writes members.role directly. That is refused now.
    const oldAdmin = await ask(owner, `update public.members set role = 'admin' where email = '${JANE}'`);
    E(`between P2 and P8: VehicleComparo's old /admin role edit (members.role, signed in as the owner) is refused (${oldAdmin})`, oldAdmin === 'err 42501');

    // ── 3. P3: VehicleComparo's 0020 and access.ts, then Palimpath's access.ts, through the real app runner ────────────
    const p3 = async (app: string, access: AppAccess, files: Record<string, string>, policy: { own: string[]; ownsPublic?: boolean; reads: string[] }) => {
      const appDir = join(dir, app);
      rmSync(appDir, { recursive: true, force: true });
      mkdirSync(appDir);
      for (const [f, body] of Object.entries(files)) writeFileSync(join(appDir, f), body);
      return asLogin(`${app}_deploy`, async () => {
        try { return await applyAppMigrations({ dir: appDir, policy, owner: app, ledger: OWNERSHIP.ledgers[app as 'palimpath' | 'vehiclecomparo'], urlVar: URL_VAR, connect: viaLogin(`${app}_deploy`), access }); }
        catch (e) { return { error: describeDbError(e) }; }
      });
    };
    const vc = await timed("P3: VehicleComparo's 0020 and access.ts as vehiclecomparo_deploy (npm run db:migrate)", () =>
      p3('vehiclecomparo', VC_ACCESS, { '0020_access_per_app.sql': STAND_IN_0020 }, { own: ['ops'], ownsPublic: true, reads: ['foundation'] }));
    const vcLine = (await oneAs('vehiclecomparo_owner', `select applied_by from ops.applied_migrations where filename = '0020_access_per_app.sql'`))?.applied_by;
    E(`P3: VehicleComparo's 0020 (stand-in) and its declaration go through the runner as vehiclecomparo_deploy, in one transaction (${'error' in vc ? vc.error : `applied ${vc.applied.join()}, declared ${vc.declared} new`}; ledger: ${vcLine ?? 'none'})`,
      !('error' in vc) && vc.applied.join() === '0020_access_per_app.sql' && vc.declared === 2 && vcLine === 'vehiclecomparo_deploy');
    // Palimpath's migrations are all applied and fingerprinted on live (L4): one stand-in file, already in its ledger, stands for them.
    const PP_FILE = 'create table palimpath.stand_in_applied (id int primary key);\n';
    await db.query('set local role palimpath_owner');
    await db.query(`insert into palimpath_ops.applied_migrations (filename, fingerprint, applied_by) values ('0001_stand_in.sql', $1, 'palimpath_deploy')`, [createHash('sha256').update(PP_FILE).digest('hex')]);
    await db.query('reset role');
    const pp = await timed("P3: Palimpath's access.ts as palimpath_deploy (npm run db:migrate)", () =>
      p3('palimpath', PP_ACCESS, { '0001_stand_in.sql': PP_FILE }, { own: ['palimpath', 'palimpath_ops'], reads: ['foundation'] }));
    E(`P3: Palimpath's declaration goes through the runner as palimpath_deploy (${'error' in pp ? pp.error : `applied ${pp.applied.length}, declared ${pp.declared} new: Palimpath adds no names`})`,
      !('error' in pp) && pp.applied.length === 0 && pp.declared === 0);
    const declares = (await one(`select string_agg(coalesce(app, '-') || ':' || coalesce(actor::text, 'no actor'), ',' order by id) as d from foundation.change_log where kind = 'declare'`)).d;
    E(`...one log line for the names VehicleComparo added, none for Palimpath's empty declaration (${declares})`, declares === 'vehiclecomparo:no actor');

    // ── 0.7.1: foundation 0010 (app addresses), as live will run it after phase 1: as foundation_deploy, --until 0010 ────────
    // One address is already set (a stand-in for one given through add_app) and must be kept; the empty ones are filled.
    await db.query('set local role foundation_owner');
    await db.query(`update foundation.apps set address = $1 where id = 'palimpath'`, ['https://palimpath.example.invalid']);
    await db.query('reset role');
    const p071 = await timed('0.7.1: foundation 0010 as foundation_deploy (npm run db:foundation -- --until 0010_app_addresses.sql)', () => asLogin('foundation_deploy', async () => {
      try { return await applyFoundationAsDeploy({ version: ctx.version, until: '0010_app_addresses.sql', urlVar: URL_VAR, connect: viaLogin('foundation_deploy') }); }
      catch (e) { return { error: describeDbError(e) }; }
    }));
    const apps071 = (await oneAs('foundation_owner', `select string_agg(id || '=' || name || ' ' || coalesce(address, 'none'), '; ' order by id) as a from foundation.apps`)).a as string;
    const line010 = (await oneAs('foundation_owner', `select applied_by from foundation.applied_migrations where filename = '0010_app_addresses.sql'`))?.applied_by;
    // Since foundation 0.8.1 the folder holds 0011 too, so this step (--until 0010, as live ran it with 0.7.1) is a partial run
    // and records no version; the 0.8.2 step below applies 0012 and records it.
    E(`0.7.1: the deploy runner applies 0010 as foundation_deploy, a partial run that records no version (${'error' in p071 ? p071.error : `applied ${p071.applied.join(', ')}; version recorded: ${p071.recorded}`}; ledger ${line010}); the foundation app is Ostiarch and only empty addresses were filled (${apps071})`,
      !('error' in p071) && p071.applied.join() === '0010_app_addresses.sql' && !p071.recorded && line010 === 'foundation_deploy'
      && apps071 === 'foundation=Ostiarch https://ostiarch.tekkster.works; palimpath=Palimpath https://palimpath.example.invalid; vehiclecomparo=VehicleComparo https://vehiclecomparo.tekkster.works');

    // ── 0.8.1: foundation 0011 (requests, leaving one app), as live will run it: as foundation_deploy, --until 0011 ────────
    const p081 = await timed('0.8.1: foundation 0011 as foundation_deploy (npm run db:foundation -- --until 0011_leave_and_requests.sql)', () => asLogin('foundation_deploy', async () => {
      try { return await applyFoundationAsDeploy({ version: ctx.version, until: '0011_leave_and_requests.sql', urlVar: URL_VAR, connect: viaLogin('foundation_deploy') }); }
      catch (e) { return { error: describeDbError(e) }; }
    }));
    const line011 = (await oneAs('foundation_owner', `select applied_by from foundation.applied_migrations where filename = '0011_leave_and_requests.sql'`))?.applied_by;
    const owners011 = (await one(`select string_agg(distinct pg_get_userbyid(relowner), ',') as o from pg_class
      where oid = any(array['foundation.role_requests', 'foundation.request_abstentions']::regclass[])`)).o;
    // Since foundation 0.8.2 the folder holds 0012 too, so this step (--until 0011, as live ran it with 0.8.1) is a partial run
    // and records no version; the 0.8.2 step below applies 0012 and records it.
    E(`0.8.1: the deploy runner applies 0011 as foundation_deploy, a partial run that records no version (${'error' in p081 ? p081.error : `applied ${p081.applied.join(', ')}; version recorded: ${p081.recorded}`}; ledger ${line011}); its tables are foundation_owner's (${owners011})`,
      !('error' in p081) && p081.applied.join() === '0011_leave_and_requests.sql' && !p081.recorded && line011 === 'foundation_deploy' && owners011 === 'foundation_owner');

    // ── 0.8.2's grantor read (docs/database.md, "Foundation 0.8.2: going live", step C), run as written, as master, right before
    // 0012 as live will run it. Look-only. A broken query in the doc goes red here; what it reads is printed.
    const docText = readFileSync(new URL('../docs/database.md', import.meta.url), 'utf8');
    // A pasted query, as the page has it: from its first comment line to the end of its block. Its last statement's rows.
    const pasted = (first: string) => docText.slice(docText.indexOf(first)).split(/\n *```/)[0];
    const lastOf = async (sql: string) => ([] as pg.QueryResult[]).concat(await db.query(sql)).at(-1)!.rows as Record<string, unknown>[];
    const GRANTOR = '-- Foundation 0.8.2, the grantor read.';
    const grantorSql = docText.includes(GRANTOR) ? pasted(GRANTOR) : '';
    const grantorRead = async (setup: string[] = []) => {
      await db.query('savepoint grantor_read');
      try { for (const s of setup) await db.query(s); return JSON.parse((await lastOf(grantorSql))[0].look as string) as Record<string, unknown>; }
      catch (e) { return { error: describeDbError(e) } as Record<string, unknown>; }
      finally { await db.query('rollback to savepoint grantor_read'); }
    };
    const read082 = await grantorRead();
    console.log(`   the grantor read, before 0012: ${JSON.stringify(read082)}`);
    const listOf = (k: string) => (Array.isArray(read082[k]) ? read082[k] : []) as string[];
    E(`0.8.2's grantor read runs as written in docs/database.md, and every right on the guest list and the Log, MAINTAIN included, is given by foundation_owner (${'error' in read082 ? read082.error : `${listOf('rights_on_guest_list_and_log').length} right(s), ${listOf('maintain_on_guest_list_and_log').length} MAINTAIN`})`,
      grantorSql !== '' && !('error' in read082) && listOf('rights_on_guest_list_and_log').length > 0
      && [...listOf('rights_on_guest_list_and_log'), ...listOf('maintain_on_guest_list_and_log')].every((l) => l.endsWith(' | given by foundation_owner')));
    E(`0.8.2's grantor read finds exactly one public.request_change, the foundation's own doorway (${JSON.stringify(read082.request_change_in_public)})`,
      JSON.stringify(read082.request_change_in_public) === JSON.stringify(['text, text, jsonb | kind f | owned by foundation_owner | the owner of schema foundation']));
    E(`0.8.2's grantor read, before step C2: who may create in public (${listOf('create_on_public').join(', ')}) and in extensions (${listOf('create_on_extensions').join(', ')}), and who may make temporary objects (${listOf('temporary_objects').join(', ')})`,
      JSON.stringify(read082.create_on_public) === JSON.stringify(['foundation_owner', 'pg_database_owner', 'pg_database_owner (owner)', 'vehiclecomparo_owner'])
      && listOf('create_on_extensions').includes('postgres (owner)') && !listOf('create_on_extensions').some((w) => /^(PUBLIC|anon|authenticated|service_role)$|_(owner|deploy)$/.test(w))
      && listOf('temporary_objects').includes('PUBLIC | given by postgres') && listOf('temporary_objects').every((l) => l.endsWith(' | given by postgres')));
    const besideExtensions = await grantorRead([`create function extensions.lower(bigint) returns text language sql as $f$ select $1::text $f$`]);
    E(`0.8.2's grantor read finds no name in extensions that Postgres also uses, beside the add-ons' own (${JSON.stringify(read082.names_shared_in_extensions)}); one made there by hand is named, with its owner (${JSON.stringify(besideExtensions.names_shared_in_extensions ?? besideExtensions)})`,
      JSON.stringify(read082.names_shared_in_extensions) === '[]' && JSON.stringify(besideExtensions.names_shared_in_extensions) === JSON.stringify(['function lower(bigint) | owned by postgres']));
    // One of its keys: names in public that Postgres also uses. None here, and each kind of one is named with its owner.
    const shared = await grantorRead([`create function public.lower(bigint) returns text language sql as $f$ select $1::text $f$`,
      `create function public.scratch_same(json, json) returns boolean language sql as $f$ select true $f$`, `create operator public.= (leftarg = json, rightarg = json, function = public.scratch_same)`]);
    E(`0.8.2's grantor read finds no name in public that Postgres also uses (${JSON.stringify(read082.names_shared_with_postgres)}); one of each kind is named, with its owner (${JSON.stringify(shared.names_shared_with_postgres ?? shared)})`,
      JSON.stringify(read082.names_shared_with_postgres) === '[]' && JSON.stringify(shared.names_shared_with_postgres) === JSON.stringify(['function lower(bigint) | owned by postgres', 'operator =(json, json) | owned by postgres']));

    // The other pasted queries of the 0.8.2 steps and the repair page, as the page has them, over stand-ins made here: step H's
    // look at the five library rules, the daily job's receipt (I2, and again the next day), and the repair page's two looks.
    await db.query('savepoint pasted');
    try {
      const rules = async (asks: string) => {
        await db.query('savepoint rules');
        await db.query('set local role vehiclecomparo_owner');
        for (const [name, table, clause] of [['settings_insert', 'settings', 'for insert to authenticated with check'], ['settings_update', 'settings', 'for update to authenticated using'],
          ['settings_delete', 'settings', 'for delete to authenticated using'], ['fields_update', 'fields', 'for update to authenticated using'], ['vehicles_archive', 'vehicles', 'for update to authenticated using']])
          await db.query(`create policy ${name} on public.${table} ${clause} (${asks})`);
        await db.query('reset role');
        const got = await lastOf(pasted("-- Foundation 0.8.2, step H: VehicleComparo's five library rules."));
        await db.query('rollback to savepoint rules');
        return got.map((x) => `${x.policyname} ${x.asks_vehiclecomparo} ${x.still_asks_ostiarch}`).join(', ');
      };
      const five = (answer: string) => ['fields_update', 'settings_delete', 'settings_insert', 'settings_update', 'vehicles_archive'].map((n) => `${n} ${answer}`).join(', ');
      const [after21, before21] = [await rules(`public.can('vehiclecomparo', 'manage_library')`), await rules('public.can_administer()')];
      E(`step H's look at the five rules, as the page has it: true then false once they ask VehicleComparo (${after21}); the other way round before (${before21 === five('false true')})`, after21 === five('true false') && before21 === five('false true'));

      const RECEIPT = '-- Foundation 0.8.2: when the keep-awake job last ran.';
      const copies = docText.split(RECEIPT).slice(1).map((x) => x.split(/\n *```/)[0]);
      await db.query('set local role vehiclecomparo_owner');
      await db.query(`create table ops.keepalive_receipt (only_row boolean primary key default true, last_ping timestamptz not null, pings bigint not null)`);
      await db.query(`insert into ops.keepalive_receipt (last_ping, pings) values ('2026-12-23 15:30:00+00', 7)`);
      await db.query('reset role');
      E(`the receipt look, as the page has it, twice and the same (${copies.length} copies)`, copies.length === 2 && copies[0] === copies[1]);
      const receipt = (await lastOf(pasted(RECEIPT)))[0];
      E(`the receipt look says the job's time in Pacific time, and how many runs (${JSON.stringify(receipt)})`, receipt?.last_run_pacific === 'Wed 23 Dec 2026 07:30:00' && Number(receipt?.runs_so_far) === 7);
      await db.query('reset role');

      const doorway = await lastOf(/`(set local search_path = ''; select oidvectortypes[^`]*)`/.exec(docText)?.[1] ?? '');
      E(`the repair page's look at request_change, as the page has it: one row, the foundation's (${JSON.stringify(doorway)})`,
        JSON.stringify(doorway) === JSON.stringify([{ args: 'text, text, jsonb', prokind: 'f', owner: 'foundation_owner' }]));
      const STANDS_IN = '-- Foundation 0.8.2, the repair page: a function that stands in for json_agg.';
      const noneThere = await lastOf(pasted(STANDS_IN));
      await db.query(`create function public.json_agg(bigint) returns json language sql as $f$ select null::json $f$`);
      const oneThere = await lastOf(pasted(STANDS_IN));
      E(`the repair page's look at json_agg, as the page has it: no row, and one once it is there (${noneThere.length}, then ${JSON.stringify(oneThere)})`,
        noneThere.length === 0 && oneThere.length === 1 && oneThere[0].args === 'bigint' && oneThere[0].owner === 'postgres');
    } catch (e) { E(`the pasted queries of the 0.8.2 steps (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint pasted'); await db.query('reset role'); }

    // ── 0.8.2, step C2: the closing, from the page as it is written there, right before 0012 as live will run it ───────────────
    // Its begin and commit are left out (the suite's one transaction stands in for them). The page's SQL and CLOSING_SQL must do
    // the same, the page's undo must put back exactly what was there, and what follows runs with both rights taken back.
    const asPasted = async (first: string) => lastOf(pasted(first).split('\n').filter((l) => !/^(begin|commit);$/.test(l)).join('\n'));
    const [C2, C2_UNDO] = ['-- Foundation 0.8.2, step C2: two rights are taken back.', "-- Foundation 0.8.2, step C2's undo: the two rights are given back."];
    const effectOf = async (fn: () => Promise<unknown>) => {
      await db.query('savepoint c2');
      try { await fn(); return await rightsNow(db); } finally { await db.query('rollback to savepoint c2'); }
    };
    try {
      E(`step C2: the page holds it and its undo, each once, in one transaction`, [C2, C2_UNDO].every((x) => docText.split(x).length === 2 && /\nbegin;\n[\s\S]*\ncommit;(\n|$)/.test(pasted(x))));
      const openRights = await rightsNow(db), was = await doorsOpen(db);
      const byPage = await effectOf(() => asPasted(C2));
      const byList = await effectOf(async () => { for (const s of CLOSING_SQL) await db.query(s); });
      const undone = await effectOf(async () => { await asPasted(C2); await asPasted(C2_UNDO); });
      E(`step C2: the page's SQL does exactly what CLOSING_SQL does (${byPage === byList}), and it does something (held before: ${was})`, byPage === byList && byPage !== openRights && was === 'create and temporary');
      E(`step C2: its undo puts back exactly the rights that were there (${undone === openRights ? 'the same' : `was ${openRights}, now ${undone}`})`, undone === openRights);
      const half = await effectOf(() => db.query('revoke temporary on database postgres from public'));
      E('step C2: sabotage: only one of the two rights taken back is not the same as CLOSING_SQL', half !== byList);
      const readBack = (await asPasted(C2))[0];
      E(`step C2: its read-back says false for all three (${JSON.stringify(readBack)})`, Object.keys(readBack).length === 3 && Object.values(readBack).every((v) => v === false));
      const again = await grantorRead();
      E(`after step C2 the grantor read no longer names vehiclecomparo_owner in public (${JSON.stringify(again.create_on_public)}), nor PUBLIC for temporary objects (${JSON.stringify(again.temporary_objects)})`,
        JSON.stringify(again.create_on_public) === JSON.stringify(['foundation_owner', 'pg_database_owner', 'pg_database_owner (owner)']) && !JSON.stringify(again.temporary_objects).includes('PUBLIC'));
      // The page's second look, asked as it is written there: how many temporary types there are now, and one more table is two more
      // (its row type and that type's array). On live the page expects 0; here the count is only that this run made none before.
      const C2_LOOK = "-- Foundation 0.8.2, step C2's second look: temporary objects that are there already.";
      const temporaryTypes = async () => Number((await lastOf(pasted(C2_LOOK)))[0].temporary_types);
      const noneYet = await temporaryTypes();
      await db.query('savepoint c2_look');
      await db.query('create temporary table scratch_c2_look (id int)'); // master, who still may
      const oneMade = await temporaryTypes();
      await db.query('rollback to savepoint c2_look');
      E(`step C2: its second look counts the temporary types that are there (${noneYet}, and ${oneMade} with one temporary table made)`, docText.split(C2_LOOK).length === 2 && noneYet === 0 && oneMade === 2);
      E(`step C2: step C's query, run once more, still finds no shared name (${JSON.stringify([again.names_shared_with_postgres, again.names_shared_in_extensions])})`,
        [again.names_shared_with_postgres, again.names_shared_in_extensions].every((v) => JSON.stringify(v) === '[]'));
    } catch (e) { E(`step C2, as the page has it (${describeDbError(e)})`, false); }

    // ── 0.8.2: foundation 0012 (the server's rights on the guest list), as live will run it: as foundation_deploy, the whole folder ──
    const p082 = await timed('0.8.2: foundation 0012 as foundation_deploy (npm run db:foundation)', () => asLogin('foundation_deploy', async () => {
      try { return await applyFoundationAsDeploy({ version: ctx.version, urlVar: URL_VAR, connect: viaLogin('foundation_deploy') }); }
      catch (e) { return { error: describeDbError(e) }; }
    }));
    const line012 = (await oneAs('foundation_owner', `select applied_by from foundation.applied_migrations where filename = '0012_close_the_doors.sql'`))?.applied_by;
    const server012 = (await one(`select count(*) as n from unnest(array['foundation.members', 'public.members']) t,
        unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) p
      where has_table_privilege('service_role', t, p) or (p in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') and has_any_column_privilege('service_role', t, p))`)).n;
    E(`0.8.2: the deploy runner applies 0012 as foundation_deploy and records the version (${'error' in p082 ? p082.error : `applied ${p082.applied.join(', ')}; version recorded: ${p082.recorded}`}; ledger ${line012}); the server holds ${server012} right(s) on the guest list`,
      !('error' in p082) && p082.applied.join() === '0012_close_the_doors.sql' && p082.recorded && line012 === 'foundation_deploy' && Number(server012) === 0
      && (await oneAs('foundation_owner', 'select version from foundation.installed')).version === ctx.version);

    // ── The checks ────────────────────────────────────────────────────────────────────────────────────────────────
    const accessAfter = await accessOf('phase1');
    const differ = accessToday.filter((l, i) => l !== accessAfter[i]);
    E(`every made-up person's access is identical before and after phase 1 (${accessAfter.length} people; ${differ.length} differ${differ.length ? `: was ${differ.join(' | ')}; now ${accessAfter.filter((l) => !accessToday.includes(l)).join(' | ')}` : ''})`,
      differ.length === 0 && accessToday.length === 6);
    console.log(`   ${accessAfter.join('\n   ')}`);
    // Sabotage: the day-one mapping loses one square (Jane's in Palimpath): the comparison must go red, naming her.
    await db.query('savepoint access_sabotage');
    try {
      await db.query('set local role foundation_owner');
      await db.query(`delete from foundation.role_assignments where app = 'palimpath' and member_id = (select id from foundation.members where email = $1)`, [JANE]);
      await db.query('reset role');
      const bad = (await accessOf('phase1')).filter((l, i) => l !== accessToday[i]);
      E(`sabotage caught: a lost square (Jane's in palimpath) makes the comparison differ (${bad.join(' | ')})`, bad.length === 1 && /^Jane Doe/.test(bad[0]) && /palimpath false/.test(bad[0]));
    } finally { await db.query('rollback to savepoint access_sabotage'); await db.query('reset role'); }

    // The handover check again, on the result (as a db:roles handover re-run would run it after 0007, reading the app list from the table).
    const { map: mapNow } = await loadOwnership(db);
    const checkNow = await timed("the handover's own check again, after phase 1 (a db:roles handover re-run)", async () => {
      await db.query("set local search_path = ''");
      try { return await verifyHandover(db, { map: mapNow, suites: [FOUNDATION_SUITE, ...standInSuites('phase1')], showValues: true }); }
      catch (e) { return [describeDbError(e)]; }
      finally { await db.query("select set_config('search_path', $1, true)", [path]).catch(() => {}); }
    });
    // Found by this rehearsal (Task 13): once handed over, a re-run is refused by the check itself, before anything is written: its first
    // step takes away other App owners' foundation squares as master, and master holds no right on foundation.role_assignments after
    // the handover. Safe (nothing written), and no re-run is planned; the phrasebook says to ask Boswell first. Asserted as it is.
    E(`after phase 1, a db:roles handover re-run is refused by its own check before anything is written (${checkNow.join('; ').slice(0, 220)})`,
      checkNow.length === 1 && /handover refused, nothing written/.test(checkNow[0]) && /permission denied for table role_assignments/.test(checkNow[0]));

    // The changes, through the one path, signed in as the person (never as master).
    const change = async (who: Who, kind: string, app: string | null, detail: unknown) => {
      await db.query('savepoint chg');
      try {
        await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: who.sub, email: who.email })]);
        await db.query('set local role authenticated');
        await db.query('select public.request_change($1, $2, $3::jsonb)', [kind, app, JSON.stringify(detail)]);
        await db.query('reset role');
        await db.query('release savepoint chg');
        return '';
      } catch (e) { await db.query('rollback to savepoint chg'); await db.query('reset role'); return describeDbError(e); }
    };
    const atSave = async () => {
      await db.query('savepoint at_save');
      try { await db.query('set constraints all immediate'); return ''; } catch (e) { return describeDbError(e); }
      finally { await db.query('rollback to savepoint at_save'); await db.query('set constraints all deferred'); }
    };
    const idOf = async (email: string) => (await one('select id from foundation.members where email = $1 and left_at is null', [email]))?.id as string;
    const joanId = await idOf(JOAN);

    // The owner's acceptance test (design §5.1): Joan, Admin of palimpath and Member of vehiclecomparo.
    await db.query('savepoint acceptance');
    try {
      const made = await change(owner, 'set_role', 'palimpath', { member: joanId, role: 'admin' });
      const squares = (await one(`select string_agg(app || ':' || role, ',' order by app) as s from foundation.role_assignments where member_id = $1`, [joanId])).s;
      E(`acceptance test (design §5.1): Joan is Admin of palimpath and Member of vehiclecomparo (${made || squares})`, !made && squares === 'palimpath:admin,vehiclecomparo:member');
      const logBefore = Number((await one('select count(*) as n from foundation.change_log')).n);
      const intoPp = await change(joan, 'whitelist', 'palimpath', { email: YURI, name: 'Yuri Yellow', role: 'member' });
      const line = await one(`select l.kind, l.app, l.actor = $1 as by_joan from foundation.change_log l order by l.id desc limit 1`, [joanId]);
      E(`acceptance test: Joan whitelists a newcomer into palimpath, accepted and logged as hers (${intoPp || `${line.kind} ${line.app}, by Joan: ${line.by_joan}`}; log +${Number((await one('select count(*) as n from foundation.change_log')).n) - logBefore})`,
        !intoPp && line.kind === 'whitelist' && line.app === 'palimpath' && line.by_joan === true);
      const intoVc = await change(joan, 'whitelist', 'vehiclecomparo', { email: at('zed.zero'), name: 'Zed Zero', role: 'member' });
      E(`...and not into vehiclecomparo, where she is a Member (${intoVc.slice(0, 120) || 'ACCEPTED'})`, /Not allowed: this needs manage_people in vehiclecomparo/.test(intoVc));
      const grid = async (who: Who, app: string) => ask(who, `select count(*) from public.ostiarch_grid() where app = '${app}'`);
      const [gPp, gVc, oVc] = [await grid(joan, 'palimpath'), await grid(joan, 'vehiclecomparo'), await grid(owner, 'vehiclecomparo')];
      E(`acceptance test: in Ostiarch's grid Joan sees palimpath's column (${gPp} squares) and none of vehiclecomparo's (${gVc}); the owner sees it (${oVc}, control)`, Number(gPp) >= 3 && gVc === '0' && Number(oVc) >= 3);
      const cap = [await ask(joan, 'select public.can_set_cap()'), await ask(joan, "select public.can('vehiclecomparo', 'set_ai_cap')"),
        await ask(joan, `with u as (update public.settings set value = 'cap' returning 1) select count(*) from u`), await ask(joan, 'select count(*) from public.settings')];
      const ownerCap = await ask(owner, `with u as (update public.settings set value = 'cap' returning 1) select count(*) from u`);
      E(`acceptance test: Joan can't set the AI cap (can_set_cap ${cap[0]}, can('set_ai_cap') ${cap[1]}, writing it changed ${cap[2]}) though she reads VehicleComparo as a Member (${cap[3]} row); the owner can (${ownerCap})`,
        cap[0] === 'false' && cap[1] === 'false' && cap[2] === '0' && cap[3] === '1' && ownerCap === '1');
      // Sabotage, once: set_ai_cap ticked for Member gives Joan the cap.
      await db.query('savepoint cap_sabotage');
      try {
        await db.query('set local role foundation_owner');
        await db.query(`insert into foundation.role_capabilities (app, role, capability) values ('vehiclecomparo', 'member', 'set_ai_cap')`);
        await db.query('reset role');
        const c = await ask(joan, 'select public.can_set_cap()');
        E(`sabotage caught: set_ai_cap ticked for Member, and Joan can set the cap (can_set_cap ${c})`, c === 'true');
      } finally { await db.query('rollback to savepoint cap_sabotage'); await db.query('reset role'); }
    } finally { await db.query('rollback to savepoint acceptance'); }

    // Whitelist, transfer_app_owner('foundation') and leaving, with VehicleComparo's exactly-one-owner check in place (Ruling O, MM).
    await db.query('savepoint changes');
    try {
      const johnId = await idOf(JOHN), janeId = await idOf(JANE);
      const w = await change(owner, 'whitelist', 'vehiclecomparo', { email: YURI, name: 'Yuri Yellow', role: 'member' });
      E(`whitelist into vehiclecomparo, signed in as the owner: accepted (${w || 'ok'}); the save's own check passes (${(await atSave()) || 'no refusal'})`, !w && !(await atSave()) && !!(await idOf(YURI)));
      const t = await change(owner, 'transfer_app_owner', 'foundation', { member: johnId });
      const copies = await one(`select (select role from foundation.members where id = $1) as john, (select role from foundation.members where email = $2) as was,
          (select count(*) from public.members where role = 'owner')::int as owners`, [johnId, ctx.ownerEmail]);
      const saved = await atSave();
      E(`transfer_app_owner('foundation') to John, signed in as the owner: accepted (${t || 'ok'}); the role copy now says John is the owner (${copies.john}; was the owner: ${copies.was}; owners: ${copies.owners}); the exactly-one-owner check passes at the save (${saved || 'no refusal'})`,
        !t && copies.john === 'owner' && copies.owners === 1 && !saved);
      const left = await change(jane, 'leave', null, {});
      const row = await one('select email, name, former_name, left_at is not null as gone from foundation.members where id = $1', [janeId]);
      const saved2 = await atSave();
      E(`Jane leaves through request_change('leave'), signed in as herself: accepted (${left || 'ok'}); a former guest with her name kept as former_name (${row.former_name}); the save's check passes (${saved2 || 'no refusal'})`,
        !left && row.gone === true && row.email === null && row.name === 'Former guest' && row.former_name === 'Jane Doe' && !saved2);
      // Sabotage of the save's check: a change that leaves two owners is refused at the save, so "passes" above means something.
      await db.query('savepoint two_owners');
      try {
        await db.query('set constraints all immediate');
        await db.query('set constraints all deferred');
        await db.query(`set local role foundation_owner`);
        await db.query('alter table foundation.members disable trigger members_role_is_a_copy');
        await db.query(`drop index foundation.members_one_owner`);
        await db.query(`update foundation.members set role = 'owner' where email = $1`, [JOAN]);
        await db.query('reset role');
        const s = await atSave();
        E(`sabotage caught: two owners are refused at the save (${s.slice(0, 100) || 'NOT refused'})`, /exactly one owner/.test(s));
      } catch (e) { E(`sabotage: two owners (${describeDbError(e)})`, false); }
      finally { await db.query('rollback to savepoint two_owners'); await db.query('reset role'); }
    } finally { await db.query('rollback to savepoint changes'); }

    E(`both rights are still taken back at the end (held: ${await doorsOpen(db)})`, (await doorsOpen(db)) === 'none');
    const integrity = await checkAccessIntegrity(db);
    E(`checkAccessIntegrity is green on the result (${integrity.lines.length} lines${integrity.ok ? '' : `: ${integrity.lines.filter((l) => l.startsWith('❌')).join(' | ')}`})`, integrity.ok && integrity.lines.length > 0);
  } catch (e) {
    expect(`phase1Rehearsal (${describeDbError(e)})`, false);
  } finally {
    await db.query('reset role').catch(() => {});
    await db.query('rollback to savepoint phase1');
    rmSync(dir, { recursive: true, force: true });
    const total = timings.reduce((n, [, ms]) => n + ms, 0);
    console.log(`   ⏱ phase1Rehearsal, step by step: ${timings.map(([l, ms]) => `${l.replace(/ \(.*$/, '')} ${(ms / 1000).toFixed(1)} s`).join('; ')}; in all ${(total / 1000).toFixed(1)} s`);
  }
}
