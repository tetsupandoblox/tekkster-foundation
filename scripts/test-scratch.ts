// The foundation's database tests, on the EMPTY scratch database — the path a future app with its own
// Supabase project takes (spec §6.3 rule 6). Everything happens in ONE transaction that is always rolled
// back, so the scratch database is left exactly as it was. Run: npm run test:scratch
import { readFileSync } from 'node:fs';
import { addMadeUpSignIn, applyFoundationMigrations, claimsFor, DOORWAYS_0007, DOORWAYS_0008, DOORWAYS_0009, DOORWAYS_0011, handoverSql, loadOwnership, onSupabaseProblem, openScratch, OWNERS, OWNERSHIP, PUBLIC_WRAPPERS, setupSql, undoSql } from '../src/db/index';
import { checkMigrationSafety } from '../src/checks/migration-safety';
import { rolesRehearsal } from './scratch-roles';
import { coverageAt0006, snapshotRehearsal } from './scratch-snapshot';
import { isolationOnScratch } from './scratch-isolation';
import { change0008 } from './scratch-change0008';
import { reads0009 } from './scratch-reads0009';
import { addresses0010 } from './scratch-addresses0010';
import { requests0011 } from './scratch-requests0011';
import { closing } from './scratch-closing';
import { changeLockWaitsOnScratch, security0012 } from './scratch-security0012';
import { guestList11b } from './scratch-guestlist11b';
import { phase1Rehearsal } from './scratch-phase1';
import { signInRule, signInSetup } from './scratch-sign-in';
import { declareViaRunner } from './scratch-declaration';
import { integrity } from './scratch-integrity';
import { defaultsInForce, supabaseDefaultsSql } from './scratch-defaults';
import { fourthAppAfterHandover, ownershipAt0006, ownershipFromTable, tableEqualsCodeAt0007 } from './scratch-ownership';
import { addSnapshotWorld, checkFoundationDatabase, checkFoundationIdentity, checkSnapshotCoverage, FOUNDATION_PROBES, snapshot, snapshotCoverage, snapshotDiff, type CheckResult, type Probe } from '../src/checks/index';

const VERSION = JSON.parse(readFileSync('package.json', 'utf8')).version as string;
const OWNER = 'owner@scratch-test.example.com';
// The block access0007 below runs on the database as it was at L3 plus 0007 (0001–0007): 0008's, 0009's and 0011's doorways don't
// exist yet there. (Since Ostiarch Task 4 the full db:roles and behaviour-snapshot rehearsals run later, on 0001–0011,
// where the app list is read from foundation.apps.)
const LATER_0007 = [...DOORWAYS_0008, ...DOORWAYS_0009, ...DOORWAYS_0011]; // the doorways of the migrations after 0007
const WRAPPERS_0006 = PUBLIC_WRAPPERS.filter((n) => !DOORWAYS_0007.includes(n) && !LATER_0007.includes(n));
// Block access0007 runs on 0001–0007: 0008's doorway (request_change), 0009's reads and 0011's ostiarch_requests don't exist there yet.
const WRAPPERS_0007 = PUBLIC_WRAPPERS.filter((n) => !LATER_0007.includes(n));
const FILE_0007 = '0007_apps_roles_capabilities.sql';

function report(r: CheckResult) {
  console.log(`${r.ok ? '✅ PASS' : '❌ FAIL'}  ${r.name}`);
  for (const l of r.lines) console.log('   ' + l);
}

async function main() {
  let db;
  try { db = await openScratch(); } catch (e) { console.error(`❌ ${(e as Error).message}`); process.exit(1); }
  let ok = true;
  const expect = (label: string, pass: boolean) => { ok &&= pass; console.log(`${pass ? '✅' : '❌'} ${label}`); };
  try {
    await db.query('begin');
    // The Supabase-only guard (migration-safety design §5.8): scratch is Supabase, so it passes. The refusal's
    // message is tested on a stubbed catalog (test/sunset.test.ts): Supabase's own roles can't be hidden on scratch.
    expect('onSupabaseProblem(scratch) is null: scratch is Supabase', (await onSupabaseProblem(db)) === null);
    // 'commit' mode inside this open transaction must refuse before it touches anything: its commit would
    // otherwise save this transaction, and the scratch database would stop being empty.
    try {
      await applyFoundationMigrations(db, { version: VERSION });
      expect("'commit' mode refuses to run inside an open transaction", false);
    } catch (e) {
      expect("'commit' mode refuses to run inside an open transaction", /open transaction/.test((e as Error).message));
    }
    // upTo: a rehearsal interleaves app and foundation migrations exactly as live (apply up to one file).
    await db.query('savepoint upto');
    try {
      const part = await applyFoundationMigrations(db, { version: VERSION, mode: 'caller', upTo: '0002_server_reach_and_anon.sql' });
      expect(`upTo applies only the files up to the one named (${part.applied.join(', ')})`, part.applied.join(',') === '0001_identity.sql,0002_server_reach_and_anon.sql');
    } catch (e) {
      expect(`upTo applies only the files up to the one named (${(e as Error).message})`, false);
    }
    await db.query('rollback to savepoint upto');
    try {
      await db.query('set local search_path = public, extensions'); // the API's own path: two names, so a bare name can find something in public
      const before = (await db.query('show search_path')).rows[0].search_path;
      // 0001–0002 first, then 0003's precondition: it refuses while an app's guest-list guard compares emails
      // null-unsafely (leaving empties the email, and "<>" with an empty side lets every rule pass).
      const first = await applyFoundationMigrations(db, { version: VERSION, mode: 'caller', upTo: '0002_server_reach_and_anon.sql' });
      await db.query('savepoint unsafe');
      let refusal = '';
      try {
        await db.query(`create function public.scratch_unsafe_guard() returns trigger language plpgsql as $g$ begin
          if new.email <> old.email then raise exception 'x'; end if; return new; end $g$`);
        await db.query('create trigger scratch_unsafe_guard before update on foundation.members for each row execute function public.scratch_unsafe_guard()');
        await applyFoundationMigrations(db, { version: VERSION, mode: 'caller' });
      } catch (e) { refusal = (e as Error).message; }
      await db.query('rollback to savepoint unsafe');
      expect(`0003 refuses while an app's guest-list guard compares emails null-unsafely (${refusal ? 'refused' : 'NOT refused'})`, /is distinct from/.test(refusal));
      // Then up to 0003: the 0.3.0 items below test the guest list as it was then (an email stamp for who
      // invited whom). 0004 and later are applied after them.
      const rest = await applyFoundationMigrations(db, { version: VERSION, mode: 'caller', upTo: '0003_former_guests.sql' });
      first.applied.push(...rest.applied);
      expect(`foundation migrations applied up to 0003: ${first.applied.join(', ') || 'none'}`, first.applied.length === 3);
      const after = (await db.query('show search_path')).rows[0].search_path;
      expect(`'caller' mode puts the caller's search_path back (${after})`, after === before);
    } catch (e) {
      expect(`foundation migrations applied (${(e as Error).message})`, false);
    }
    let userId = '';
    try {
      await db.query('savepoint guest');
      userId = await addMadeUpSignIn(db, OWNER);
      await db.query(`insert into public.members (email, name, role) values ($1, 'Made-up owner', 'owner')`, [OWNER]);
      await db.query('release savepoint guest');
      expect('a made-up owner signed in and on the guest list', true);
    } catch (e) {
      await db.query('rollback to savepoint guest').catch(() => {});
      expect(`a made-up owner signed in and on the guest list (${(e as Error).message})`, false);
    }
    // Former guests (0.3.0). As the table owner: an empty database has no app rules deciding who may leave whom.
    await db.query('savepoint leaving');
    try {
      // SUNSET(leaving-supabase): made-up sign-ins and the leaving check read and delete auth.users and auth.identities (register entry 5); visitors are authenticated, signed in through request.jwt.claims (entry 6).
      const LEAVER = 'leaver@scratch-test.example.com';
      const leaverUser = await addMadeUpSignIn(db, LEAVER);
      const before = (await db.query(`insert into public.members (email, name) values ($1, 'Made-up leaver') returning id`, [LEAVER])).rows[0].id as string;
      const signInsBefore = Number((await db.query('select count(*) as n from auth.users')).rows[0].n);
      const left = (await db.query('select public.leave_guest_list($1) as ok', [before])).rows[0].ok;
      const signInsAfter = Number((await db.query('select count(*) as n from auth.users')).rows[0].n);
      const ownerKept = Number((await db.query('select count(*) as n from auth.users where id = $1', [userId])).rows[0].n);
      expect(`leaving deletes exactly one sign-in record, the leaver's (${signInsBefore} → ${signInsAfter}; the owner's kept: ${ownerKept === 1})`, signInsAfter === signInsBefore - 1 && ownerKept === 1);
      const row = (await db.query('select email, name, left_at from foundation.members where id = $1', [before])).rows[0];
      expect("a guest who leaves becomes a former guest: same ID, no email, name 'Former guest'",
        left === true && row?.email === null && row?.name === 'Former guest' && row?.left_at !== null);
      const asVisitor = async (sub: string, email: string, sql: string, params: unknown[] = []) => {
        await db.query('savepoint v');
        try {
          await db.query('set local role authenticated');
          await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claimsFor(sub, email))]);
          return (await db.query(sql, params)).rows;
        } finally { await db.query('rollback to savepoint v'); }
      };
      const inView = Number((await db.query('select count(*) as n from public.members where id = $1', [before])).rows[0].n);
      const inDir = (await asVisitor(userId, OWNER, 'select id from public.member_directory()')).some((r) => r.id === before);
      const hook = (await db.query('select public.hook_before_user_created($1::jsonb) as v', [JSON.stringify({ user: { email: LEAVER, app_metadata: { provider: 'google' } } })])).rows[0].v;
      expect('a former guest is gone from public.members, the directory and the bouncer', inView === 0 && !inDir && hook?.error?.http_code === 403);
      const signIns = Number((await db.query('select (select count(*) from auth.users where id = $1) + (select count(*) from auth.identities where user_id = $1) as n', [leaverUser])).rows[0].n);
      expect('leaving deletes their sign-in record (auth.users and auth.identities)', signIns === 0);
      const again = (await db.query(`insert into public.members (email, name) values ($1, 'Back again') returning id`, [LEAVER])).rows[0].id as string;
      expect('re-inviting the same email gives a NEW member ID', again !== before);
      let frozen = '';
      await db.query('savepoint frozen');
      try { await db.query(`update foundation.members set name = 'revived', email = 'revived@scratch-test.example.com', left_at = null where id = $1`, [before]); }
      catch (e) { frozen = (e as Error).message; }
      await db.query('rollback to savepoint frozen');
      expect("a former guest can't be changed or brought back", /can't be changed/.test(frozen));
      const known = '00000000-0000-4000-8000-00000000f0f0';
      const kept = (await db.query('select foundation.add_former_guest($1::uuid) as id', [known])).rows[0].id as string;
      const k = (await db.query('select email, left_at from foundation.members where id = $1', [known])).rows[0];
      expect("a former guest can be made for a member ID already in use by stamps (add_former_guest(id))", kept === known && k?.email === null && k?.left_at !== null);
      const ghost = (await db.query('select foundation.add_former_guest() as id')).rows[0].id as string;
      const g = (await db.query('select email, left_at from foundation.members where id = $1', [ghost])).rows[0];
      expect('a former guest can be created for history only (add_former_guest), with no email', !!ghost && g?.email === null && g?.left_at !== null);
      const key = (await db.query(`select
          (select string_agg(a.attname, ',') from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
            where i.indrelid = 'foundation.members'::regclass and i.indisprimary) as pk,
          exists (select 1 from pg_constraint where conrelid = 'foundation.members'::regclass and conname = 'members_email_key' and contype = 'u') as email_unique`)).rows[0];
      expect(`the guest list's key is the member ID; email stays unique (key: ${key.pk})`, key.pk === 'id' && key.email_unique === true);
      // Who invited whom, by member ID (scripts: an empty database has no app rules for signed-in writers).
      const ownerId = (await db.query('select id from foundation.members where email = $1', [OWNER])).rows[0].id as string;
      const byEmail = (await db.query(`insert into public.members (email, name, added_by) values ('inv1@scratch-test.example.com', 'x', $1) returning added_by_member`, [OWNER])).rows[0].added_by_member;
      const byId = (await db.query(`insert into foundation.members (email, name, added_by_member) values ('inv2@scratch-test.example.com', 'x', $1) returning added_by`, [ownerId])).rows[0].added_by;
      expect("who invited whom is kept in step: an email stamp gets its member ID, a member ID gets its email", byEmail === ownerId && byId === OWNER);
      const o1 = (await db.query(`insert into public.members (email, name, added_by) values ('inv3@scratch-test.example.com', 'x', 'gone@scratch-test.example.com') returning added_by_member`)).rows[0].added_by_member;
      const o2 = (await db.query(`insert into public.members (email, name, added_by) values ('inv4@scratch-test.example.com', 'x', 'gone@scratch-test.example.com') returning added_by_member`)).rows[0].added_by_member;
      const o = (await db.query('select email, left_at from foundation.members where id = $1', [o1])).rows[0];
      expect('an inviter no longer on the list becomes ONE former guest, reused', !!o1 && o1 === o2 && o?.email === null && o?.left_at !== null);
      const seeded = (await db.query(`insert into public.members (email, name, added_by) values ('inv5@scratch-test.example.com', 'x', 'seed') returning added_by_member`)).rows[0].added_by_member;
      expect("a stamp that isn't an email address ('seed') names no person: no member ID, no former guest", seeded === null);
    } catch (e) {
      expect(`former guests (${(e as Error).message})`, false);
    } finally {
      await db.query('rollback to savepoint leaving');
    }

    // 0004's precondition: it refuses while an app still has a trigger on the guest list that writes added_by
    // (shaped like VehicleComparo's members_stamp, which names the column as its argument): dropping the column
    // would make every guest-list change fail.
    await db.query('savepoint oldstamp');
    let stampRefusal = '';
    try {
      await db.query(`create function public.scratch_stamp() returns trigger language plpgsql as $g$ begin return new; end $g$`);
      await db.query(`create trigger scratch_stamp before insert or update on foundation.members for each row execute function public.scratch_stamp('added_by')`);
      await applyFoundationMigrations(db, { version: VERSION, mode: 'caller' });
    } catch (e) { stampRefusal = (e as Error).message; }
    await db.query('rollback to savepoint oldstamp');
    expect(`0004 refuses while an app's trigger on the guest list still writes added_by (${stampRefusal ? 'refused' : 'NOT refused'})`, /scratch_stamp/.test(stampRefusal) && /added_by/.test(stampRefusal));

    // The rest of the foundation before the gate (0004, 0005).
    try {
      const rest = await applyFoundationMigrations(db, { version: VERSION, mode: 'caller', upTo: '0005_member_id_fixed_precise_leaving.sql' });
      expect(`the foundation migrations before the gate applied: ${rest.applied.join(', ') || 'none'}`,
        rest.applied.join(',') === '0004_private_guest_list.sql,0005_member_id_fixed_precise_leaving.sql');
    } catch (e) {
      expect(`the foundation migrations before the gate applied (${(e as Error).message})`, false);
    }

    // 0006 (migration-safety design §5.7): "who am I" and leaving go through the master-owned sign-in
    // chokepoints, and the app owners get their bridges. It refuses to start until db:roles has made the
    // chokepoints, so the order on scratch is the live order: 0001–0005, db:roles setup, then 0006.
    // Their outside (signature, result, security mode, settings, owner, grants) must not change: only the body.
    const SIGNIN_FUNCS = ['foundation.current_email()', 'foundation.forget_sign_in()'];
    const outside = async () => (await db.query(`select p.oid::regprocedure::text as f, pg_get_function_result(p.oid) as result,
        p.prosecdef, p.provolatile, p.proconfig, p.prolang, pg_get_userbyid(p.proowner) as owner, p.proacl::text as acl
      from pg_proc p where p.oid = any ($1::regprocedure[]) order by 1`, [SIGNIN_FUNCS])).rows;
    const outsideBefore = await outside();
    let refusal0006 = '';
    await db.query('savepoint no_chokepoints');
    try {
      // A scratch database that has seen a committed db:roles run would hide the refusal: take it away here.
      await db.query('drop schema if exists foundation_signin cascade');
      await applyFoundationMigrations(db, { version: VERSION, mode: 'caller' });
    } catch (e) { refusal0006 = (e as Error).message; }
    await db.query('rollback to savepoint no_chokepoints');
    expect(`0006 refuses to start before db:roles has made the chokepoints (${refusal0006.slice(0, 90) || 'NOT refused'})`,
      /^0006_/.test(refusal0006) && /run db:roles first/.test(refusal0006));
    // ── signInSetup: db:roles setup compares the live sign-in functions before it writes (foundation 0.9.0) ────────────
    // In scripts/scratch-sign-in.ts. Everything it does is rolled back inside it.
    await signInSetup(db, expect, { version: VERSION });
    try {
      for (const s of setupSql()) await db.query(s);
      const six = await applyFoundationMigrations(db, { version: VERSION, mode: 'caller', upTo: '0006_signin_chokepoints_and_bridges.sql' });
      expect(`after db:roles setup, 0006 applies: ${six.applied.join(', ') || 'none'}`, six.applied.join(',') === '0006_signin_chokepoints_and_bridges.sql');
      const again = await applyFoundationMigrations(db, { version: VERSION, mode: 'caller', upTo: '0006_signin_chokepoints_and_bridges.sql' });
      expect(`a second run applies nothing (${again.already.length} already applied)`, again.applied.length === 0 && again.already.length === 6);
    } catch (e) {
      expect(`after db:roles setup, 0006 applies (${(e as Error).message})`, false);
    }
    try {
      // The app owners' new execute bridge on current_email() is 0006's own addition, checked below: set aside here.
      const BRIDGED = /^(palimpath_owner|vehiclecomparo_owner)=/;
      const withoutBridges = (rows: Record<string, unknown>[]) => rows.map((r) => ({
        ...r, acl: String(r.acl).replace(/^\{|\}$/g, '').split(',').filter((a) => !BRIDGED.test(a)).join(',') }));
      const outsideAfter = await outside();
      const was = JSON.stringify(withoutBridges(outsideBefore)), now = JSON.stringify(withoutBridges(outsideAfter));
      expect(`current_email() and forget_sign_in() keep their signature, result, security mode, settings, owner and grants (${outsideAfter.length}/2 compared${was === now ? '' : `; was ${was}, now ${now}`})`,
        outsideAfter.length === 2 && was === now);
      const bodies = (await db.query(`select p.oid::regprocedure::text as f, p.prosrc from pg_proc p where p.oid = any ($1::regprocedure[]) order by 1`, [SIGNIN_FUNCS])).rows;
      const body = (f: string) => (bodies.find((r) => r.f === f)?.prosrc ?? '') as string;
      expect('current_email() asks the chokepoint, and reads no sign-in table itself',
        /foundation_signin\.my_verified_email\(\)/.test(body('foundation.current_email()')) && !/auth\./.test(body('foundation.current_email()')));
      expect('leaving asks the chokepoint with the leaver\'s ID and address, and deletes nothing itself',
        /foundation_signin\.forget_sign_in_records\(\s*old\.id\s*,\s*old\.email\s*\)/.test(body('foundation.forget_sign_in()')) && !/delete|auth\./i.test(body('foundation.forget_sign_in()')));
      // The bridges (design §5.2), granted by the foundation onto its own objects. Positive count: every one seen.
      const BRIDGES: [string, string][] = [
        ['palimpath_owner', "has_schema_privilege('palimpath_owner', 'foundation', 'usage')"],
        ['vehiclecomparo_owner', "has_schema_privilege('vehiclecomparo_owner', 'foundation', 'usage')"],
        ['vehiclecomparo_owner', "has_table_privilege('vehiclecomparo_owner', 'foundation.members', 'references')"],
        ...['palimpath_owner', 'vehiclecomparo_owner'].flatMap((r) =>
          ['foundation.is_member()', 'foundation.my_member()', 'foundation.current_email()', 'foundation.directory()']
            .map((f): [string, string] => [r, `has_function_privilege('${r}', '${f}', 'execute')`])),
        // The foundation's public wrappers, which VehicleComparo's own functions call (Palimpath's don't).
        ...['public.current_email()', 'public.my_member()']
          .map((f): [string, string] => ['vehiclecomparo_owner', `has_function_privilege('vehiclecomparo_owner', '${f}', 'execute')`]),
      ];
      const granted = (await db.query(`select ${BRIDGES.map(([, q], i) => `${q} as b${i}`).join(', ')}`)).rows[0];
      const missing = BRIDGES.filter((_, i) => granted[`b${i}`] !== true).map(([, q]) => q.replace(/has_\w+_privilege\(|\)$/g, ''));
      expect(`the app owners' bridges are granted (${BRIDGES.length - missing.length}/${BRIDGES.length}${missing.length ? `; missing ${missing.join('; ')}` : ''})`, missing.length === 0);
      // ...and nothing wider: reading the guest list (and so its emails) is no bridge, for either app; Palimpath
      // has no member-ID foreign keys.
      const wider = (await db.query(`select has_table_privilege('vehiclecomparo_owner', 'foundation.members', 'select') as vc_read,
          has_table_privilege('palimpath_owner', 'foundation.members', 'select') as pp_read,
          has_table_privilege('palimpath_owner', 'foundation.members', 'references') as pp_refs,
          has_function_privilege('palimpath_owner', 'public.current_email()', 'execute') or has_function_privilege('palimpath_owner', 'public.my_member()', 'execute') as pp_wrappers`)).rows[0];
      expect(`no app owner may read the guest list; Palimpath may not reference it, nor call the public wrappers (${JSON.stringify(wider)})`,
        !wider.vc_read && !wider.pp_read && !wider.pp_refs && !wider.pp_wrappers);
    } catch (e) {
      expect(`0006's route and bridges (${(e as Error).message})`, false);
    }
    // For a session that began with a provider sign-in, on an account whose Google sign-ins carry one address, "who am I"
    // gives what 0001's body gave: 0001's query, run here verbatim, is the reference. An account with a Google and a
    // Microsoft sign-in is recognised by the Google one. (Every other session and account: scripts/scratch-sign-in.ts.)
    await db.query('savepoint whoami');
    try {
      // SUNSET(leaving-supabase): the old function body reads auth.identities and auth.uid() (register entry 5), and visitors are signed in through request.jwt.claims (entry 6).
      const OLD_BODY = `select lower(trim(i.identity_data ->> 'email')) as e from auth.identities i
        where i.user_id = auth.uid() and i.provider in ('google', 'azure') and coalesce((i.identity_data ->> 'email_verified')::boolean, false)
        order by i.created_at, i.id limit 1`;
      // A minute newer than the account's first sign-in: now() is one instant in a transaction, and 0001's query takes the oldest.
      const login = (user: string, provider: string, email: string, verified: boolean) => db.query(
        `insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
         values ($1, $2, $3, $4, now(), now() + interval '1 minute', now())`,
        [`made-up-${provider}-${verified}-${user}`, user, JSON.stringify({ sub: `made-up-${user}`, email, email_verified: verified }), provider]);
      const unverified = await addMadeUpSignIn(db, 'whoami-unverified@scratch-test.example.com');
      await db.query('update auth.identities set identity_data = identity_data || \'{"email_verified": false}\' where user_id = $1', [unverified]);
      const github = await addMadeUpSignIn(db, 'whoami-github@scratch-test.example.com');
      await db.query("update auth.identities set provider = 'github', provider_id = 'made-up-gh-' || user_id where user_id = $1", [github]);
      const linked = await addMadeUpSignIn(db, ' WhoAmI-Linked@scratch-test.example.com');
      await login(linked, 'azure', 'whoami-second@scratch-test.example.com', true);
      const visitors: [string, string | null][] = [
        ['the owner', userId], ['an unverified Google sign-in', unverified], ['a provider other than Google or Microsoft', github],
        ['an account with a Google and a Microsoft sign-in, by the Google one (spacing and capitals in the address)', linked], ['a sign-in with no account', '00000000-0000-4000-8000-0000000000aa'],
        ['no sign-in at all', null],
      ];
      const same: string[] = [], differ: string[] = [];
      let answered = 0;
      for (const [label, sub] of visitors) {
        await db.query('savepoint v');
        try {
          await db.query("select set_config('request.jwt.claims', $1, true)", [sub ? JSON.stringify(claimsFor(sub, OWNER)) : '']);
          const want = ((await db.query(OLD_BODY)).rows[0]?.e ?? null) as string | null;
          // foundation.current_email() is the server's (no visitor may call it); visitors call the public wrapper.
          const e = (await db.query('select foundation.current_email() as e')).rows[0].e;
          await db.query('set local role authenticated');
          const got = { e, p: (await db.query('select public.current_email() as p')).rows[0].p };
          if (want !== null) answered++;
          (got.e === want && got.p === want ? same : differ).push(`${label}: ${want ?? 'nobody'}${got.e === want ? '' : ` → ${got.e}`}`);
        } finally { await db.query('rollback to savepoint v'); }
      }
      expect(`"who am I", for a session that began with a provider sign-in and at most one Google address, answers as 0001 did (${same.length}/${visitors.length} the same, ${answered} with an address${differ.length ? `; different: ${differ.join('; ')}` : ''})`,
        differ.length === 0 && same.length === visitors.length && answered >= 2);
    } catch (e) {
      expect(`"who am I" answers as 0001 did (${(e as Error).message})`, false);
    } finally { await db.query('rollback to savepoint whoami'); }
    // forget_sign_in_records never trusts its caller (design §5.7): run as foundation_owner, the only role that may.
    await db.query('savepoint forget');
    try {
      const tryAsFoundation = async (sql: string, params: unknown[]) => {
        await db.query('savepoint f');
        try { await db.query('set local role foundation_owner'); await db.query(sql, params); return ''; }
        catch (e) { return (e as Error).message; } finally { await db.query('rollback to savepoint f'); }
      };
      const CURRENT = 'forget-current@scratch-test.example.com';
      const currentUser = await addMadeUpSignIn(db, CURRENT);
      const currentId = (await db.query(`insert into public.members (email, name) values ($1, 'Made-up current guest') returning id`, [CURRENT])).rows[0].id as string;
      const formerId = (await db.query('select foundation.add_former_guest() as id')).rows[0].id as string;
      const signIns = async () => Number((await db.query('select (select count(*) from auth.users) + (select count(*) from auth.identities) as n')).rows[0].n);
      const before = await signIns();
      const FORGET = 'select foundation_signin.forget_sign_in_records($1::uuid, $2)';
      const currentGuest = await tryAsFoundation(FORGET, [currentId, CURRENT]);
      expect(`forget_sign_in_records refuses a current guest's ID (${currentGuest || 'NOT refused'})`, /not a former guest/.test(currentGuest));
      const pairedWithCurrent = await tryAsFoundation(FORGET, [formerId, ` ${CURRENT.toUpperCase()} `]);
      expect(`...and a former guest's ID paired with a current guest's address (${pairedWithCurrent || 'NOT refused'})`, /belongs to a current guest/.test(pairedWithCurrent));
      const noAddress = await tryAsFoundation(FORGET, [formerId, ' ']);
      expect(`...and an empty address (${noAddress || 'NOT refused'})`, /no address given/.test(noAddress));
      const kept = Number((await db.query('select count(*) as n from auth.identities where user_id = $1', [currentUser])).rows[0].n);
      expect(`...and deletes nothing when it refuses (${before} → ${await signIns()} sign-in rows; the current guest's login kept: ${kept === 1})`, (await signIns()) === before && kept === 1);
      // The only caller is foundation_owner: a signed-in visitor, or the server, can't run it at all.
      for (const role of ['authenticated', 'service_role']) {
        await db.query('savepoint r');
        let denied = '';
        try { await db.query(`set local role ${role}`); await db.query(FORGET, [formerId, 'x@scratch-test.example.com']); }
        catch (e) { denied = (e as Error).message; } finally { await db.query('rollback to savepoint r'); }
        expect(`${role} can't run forget_sign_in_records (${denied.slice(0, 60) || 'NOT refused'})`, /permission denied/.test(denied));
      }
    } catch (e) {
      expect(`forget_sign_in_records refuses (${(e as Error).message})`, false);
    } finally { await db.query('rollback to savepoint forget'); }
    // After the handover (L3) the two functions belong to foundation_owner. Rehearsed here: the route must still
    // work as that owner, with nothing but its execute grant on the chokepoints.
    await db.query('savepoint handed');
    try {
      // The real handover (db:roles, L3), for the foundation's part: on an empty database neither app exists yet.
      const none = { foundation: [], palimpath: [], vehiclecomparo: [] };
      for (const s of handoverSql({ schemas: { ...none, foundation: ['foundation'] }, publicObjects: { ...none, foundation: [...WRAPPERS_0006] }, ledgers: OWNERSHIP.ledgers }))
        await db.query(s);
      const owners = (await db.query(`select string_agg(distinct pg_get_userbyid(p.proowner), ',') as o from pg_proc p where p.oid = any ($1::regprocedure[])`,
        [[...SIGNIN_FUNCS, 'public.current_email()', 'public.leave_guest_list(uuid)']])).rows[0].o;
      if (owners !== 'foundation_owner') throw new Error(`the handover left them owned by ${owners}`);
      await db.query('savepoint v');
      let me = '';
      try {
        await db.query('set local role authenticated');
        await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claimsFor(userId, OWNER))]);
        me = (await db.query('select public.current_email() as e')).rows[0].e ?? '';
      } finally { await db.query('rollback to savepoint v'); }
      const LEAVER = 'handed-leaver@scratch-test.example.com';
      const leaverUser = await addMadeUpSignIn(db, LEAVER);
      await db.query('savepoint l');
      // As the guest list's new owner (master has only a read on it now, and no app rules on an empty database
      // decide who may add or make whom leave).
      await db.query('set local role foundation_owner');
      const leaverId = (await db.query(`insert into public.members (email, name) values ($1, 'Made-up leaver') returning id`, [LEAVER])).rows[0].id;
      await db.query('select public.leave_guest_list($1)', [leaverId]);
      await db.query('release savepoint l');
      await db.query('reset role');
      const left = Number((await db.query('select (select count(*) from auth.users where id = $1) + (select count(*) from auth.identities where user_id = $1) as n', [leaverUser])).rows[0].n);
      const ownerKept = Number((await db.query('select count(*) as n from auth.identities where user_id = $1', [userId])).rows[0].n);
      expect(`owned by foundation_owner, "who am I" still answers (${me === OWNER ? 'the owner' : me || 'nobody'}) and leaving still forgets only the leaver (${left} of theirs left; owner's kept: ${ownerKept === 1})`,
        me === OWNER && left === 0 && ownerKept === 1);
    } catch (e) {
      expect(`the route as foundation_owner (${(e as Error).message})`, false);
    } finally { await db.query('rollback to savepoint handed'); }
    // The adopted guest-list functions the apps call (design §5.3): VehicleComparo's, so absent from an empty
    // database. Stand-ins shaped like its 0002 (security definer, execute revoked from everyone but signed-in
    // visitors) let the handover's bridge, and undo's, be rehearsed here.
    await db.query('savepoint adopted');
    try {
      const ADOPTED = ['public.is_member()', 'public.can_administer()'];
      const none = { foundation: [], palimpath: [], vehiclecomparo: [] };
      const map = { schemas: { ...none, foundation: ['foundation'] }, publicObjects: { ...none, foundation: [...WRAPPERS_0006, 'is_member', 'can_administer'] }, ledgers: OWNERSHIP.ledgers };
      const bridged = async () => (await db.query(`select f, has_function_privilege('palimpath_owner', f::regprocedure, 'execute') as pp,
          has_function_privilege('vehiclecomparo_owner', f::regprocedure, 'execute') as vc, pg_get_userbyid(p.proowner) as owner
        from unnest($1::text[]) f join pg_proc p on p.oid = f::regprocedure order by f`, [ADOPTED])).rows;
      for (const [name, role] of [['is_member', "true"], ['can_administer', "false"]]) {
        await db.query(`create function public.${name}() returns boolean language sql stable security definer set search_path = '' as $f$ select ${role} $f$`);
        await db.query(`revoke execute on function public.${name}() from public, anon`);
        await db.query(`grant execute on function public.${name}() to authenticated`);
      }
      const before = await bridged();
      for (const s of handoverSql(map)) await db.query(s);
      const after = await bridged();
      expect(`the handover adopts ${after.length}/2 guest-list functions and bridges both app owners onto them (before: ${before.filter((r) => r.pp || r.vc).length} bridged; after: ${after.map((r) => `${r.f} ${r.owner} pp=${r.pp} vc=${r.vc}`).join(', ')})`,
        before.length === 2 && before.every((r) => !r.pp && !r.vc) && after.length === 2 && after.every((r) => r.owner === 'foundation_owner' && r.pp && r.vc));
      // Run again: nothing changes, nothing fails.
      for (const s of handoverSql(map)) await db.query(s);
      const acl = async () => (await db.query(`select string_agg(proacl::text, ' ' order by oid) as a from pg_proc where oid = any ($1::regprocedure[])`, [ADOPTED])).rows[0].a;
      const once = await acl();
      for (const s of handoverSql(map)) await db.query(s);
      expect('a second handover changes nothing on them', once === await acl());
      for (const s of undoSql(map)) await db.query(s);
      const undone = await bridged();
      expect(`undo takes the bridge back and returns them to postgres (${undone.map((r) => `${r.f} ${r.owner} pp=${r.pp} vc=${r.vc}`).join(', ')})`,
        undone.length === 2 && undone.every((r) => r.owner === 'postgres' && !r.pp && !r.vc));
      for (const s of undoSql(map)) await db.query(s);
      expect('a second undo changes nothing and fails nothing', JSON.stringify(await bridged()) === JSON.stringify(undone));
    } catch (e) {
      expect(`the adopted guest-list functions' bridge (${(e as Error).message})`, false);
    } finally { await db.query('rollback to savepoint adopted'); }
    // db:roles over the WHOLE ownership map (Task 4 Step 5) and the before-and-after behaviour snapshot (Task 6) used to run
    // here, on 0001–0006. Ostiarch Task 4 moved them to after 0010 (below): the app list they hand over is read from
    // foundation.apps, which exists only from 0007. What stays here is the 0006-only proof: a database can still sit at
    // 0006 (live did, until 13 Dec 2026), so the migration-safety check must be green on a database that old, reading the app list from code.
    // The security-definer functions 0006 had (the snapshot rehearsal's coverage claim is about these):
    const definersAt0006 = await coverageAt0006(db, expect);
    await ownershipAt0006(db, expect);

    // The private guest list (0.4.0): an email is seen only by its owner and by the people who manage the list.
    await db.query('savepoint private');
    try {
      const as = async (sub: string, email: string, sql: string) => {
        await db.query('savepoint v');
        try {
          await db.query('set local role authenticated');
          await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claimsFor(sub, email))]);
          return (await db.query(sql)).rows;
        } finally { await db.query('rollback to savepoint v'); }
      };
      const PLAIN = 'plain@scratch-test.example.com', ADMIN = 'admin@scratch-test.example.com', STRANGER = 'stranger@scratch-test.example.com';
      const plainUser = await addMadeUpSignIn(db, PLAIN), adminUser = await addMadeUpSignIn(db, ADMIN), strangerUser = await addMadeUpSignIn(db, STRANGER);
      await db.query(`insert into public.members (email, name) values ($1, 'Made-up member')`, [PLAIN]);
      await db.query(`insert into public.members (email, name, role) values ($1, 'Made-up admin', 'admin')`, [ADMIN]);
      await db.query('select foundation.add_former_guest()');
      const current = Number((await db.query('select count(*) as n from foundation.members where left_at is null')).rows[0].n);
      const plainSees = (await as(plainUser, PLAIN, 'select email from public.members')).map((r) => r.email);
      expect(`a plain member reads only their own row on the guest list (sees ${plainSees.length})`, plainSees.length === 1 && plainSees[0] === PLAIN);
      const plainDir = (await as(plainUser, PLAIN, 'select id from public.member_directory()')).length;
      expect(`...and still sees every current guest's name in the directory (${plainDir}/${current})`, plainDir === current);
      const ownerSees = (await as(userId, OWNER, 'select email from public.members')).length;
      const adminSees = (await as(adminUser, ADMIN, 'select email from public.members')).length;
      expect(`the owner and admins read every current guest (owner ${ownerSees}, admin ${adminSees} of ${current})`, ownerSees === current && adminSees === current);
      const strangerSees = (await as(strangerUser, STRANGER, 'select email from public.members')).length;
      expect(`a signed-in stranger reads no row (${strangerSees})`, strangerSees === 0);
      // Who invited whom: member IDs only.
      const cols = (await db.query(`select column_name from information_schema.columns where table_schema = 'foundation' and table_name = 'members'`)).rows.map((r) => r.column_name);
      const viewStamp = (await db.query('select count(*) filter (where added_by is not null) as n from public.members')).rows[0].n;
      expect(`the guest list's email stamp is gone (no added_by column; the view's added_by is always empty: ${viewStamp} filled)`, !cols.includes('added_by') && Number(viewStamp) === 0);
      const ownerId = (await db.query('select id from foundation.members where email = $1', [OWNER])).rows[0].id as string;
      const plainId = (await db.query('select id from foundation.members where email = $1', [PLAIN])).rows[0].id as string;
      const byScript = (await db.query(`insert into public.members (email, name, added_by_member) values ('inv6@scratch-test.example.com', 'x', $1) returning added_by_member`, [ownerId])).rows[0].added_by_member;
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claimsFor(userId, OWNER))]);
      const bySignedIn = (await db.query(`insert into public.members (email, name, added_by_member) values ('inv7@scratch-test.example.com', 'x', $1) returning added_by_member`, [plainId])).rows[0].added_by_member;
      await db.query("select set_config('request.jwt.claims', '', true)");
      expect('who invited whom is a member ID: a script\'s is kept as sent, a signed-in guest is always recorded as themselves', byScript === ownerId && bySignedIn === ownerId);
      const gone = (await db.query(`select to_regclass('foundation.orphan_emails') is null as t, to_regprocedure('foundation.former_guest_for(text)') is null as f`)).rows[0];
      expect("the departed people's emails kept for the conversion are forgotten (orphan_emails and former_guest_for dropped)", gone.t === true && gone.f === true);
    } catch (e) {
      expect(`the private guest list (${(e as Error).message})`, false);
    } finally {
      await db.query('rollback to savepoint private');
    }

    // 0.5.0 (M4): a member ID never changes, whoever asks. It is what every record of the person points at.
    await db.query('savepoint m4');
    try {
      const tryAs = async (role: string | null, sql: string) => {
        await db.query('savepoint u');
        try {
          if (role) await db.query(`set local role ${role}`);
          await db.query(sql, [OWNER]);
          return '';
        } catch (e) { return (e as Error).message; } finally { await db.query('rollback to savepoint u'); }
      };
      const moveId = 'update foundation.members set id = gen_random_uuid() where email = $1';
      const byOwner = await tryAs(null, moveId);
      expect(`a member ID can't be changed by the database owner (${byOwner ? 'refused' : 'NOT refused'})`, /member ID can't be changed/.test(byOwner));
      const byServer = await tryAs('service_role', moveId);
      expect(`...nor by the server (${byServer ? byServer.slice(0, 60) : 'NOT refused'})`, /member ID can't be changed|permission denied/.test(byServer));
      const rename = await tryAs(null, `update foundation.members set name = 'Renamed' where email = $1`);
      // Review M-a: an ID changed by ANOTHER trigger (not named in the update) is refused too.
      await db.query('savepoint sneaky');
      let sneaky = '';
      try {
        await db.query(`create function foundation.scratch_sneaky_id() returns trigger language plpgsql as $g$ begin new.id := gen_random_uuid(); return new; end $g$`);
        await db.query('create trigger zz_scratch_sneaky_id before update on foundation.members for each row execute function foundation.scratch_sneaky_id()');
        await db.query(`update foundation.members set name = 'Sneaky' where email = $1`, [OWNER]);
      } catch (e) { sneaky = (e as Error).message; }
      await db.query('rollback to savepoint sneaky');
      expect(`a member ID changed by another trigger is refused too (${sneaky ? 'refused' : 'NOT refused'})`, /member ID can't be changed/.test(sneaky));
      expect(`an ordinary change to a guest (their name) still works (${rename || 'ok'})`, rename === '');
      const ghost = (await db.query('select foundation.add_former_guest() as id')).rows[0].id;
      expect('add_former_guest still works with the member ID rule in place', !!ghost);
    } catch (e) {
      expect(`a member ID can't be changed (${(e as Error).message})`, false);
    } finally { await db.query('rollback to savepoint m4'); }

    // 0.5.0 (M5): leaving deletes only the leaver's own logins. Their account goes only if nothing else is on it.
    await db.query('savepoint m5');
    try {
      const addLogin = (user: string, provider: string, email: string, verified: boolean) => db.query(
        `insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
         values ($1, $2, $3, $4, now(), now(), now())`,
        [`made-up-${provider}-${verified}-${user}`, user, JSON.stringify({ sub: `made-up-${user}`, email, email_verified: verified }), provider]);
      const LINKED = 'linked@scratch-test.example.com';
      const linkedUser = await addMadeUpSignIn(db, LINKED);
      await addLogin(linkedUser, 'azure', 'other@scratch-test.example.com', true);
      const lookUser = await addMadeUpSignIn(db, 'lookalike@scratch-test.example.com');
      await addLogin(lookUser, 'azure', LINKED, false);
      const id = (await db.query(`insert into public.members (email, name) values ($1, 'Made-up linked') returning id`, [LINKED])).rows[0].id;
      await db.query('select public.leave_guest_list($1)', [id]);
      const account = Number((await db.query('select count(*) as n from auth.users where id = $1', [linkedUser])).rows[0].n);
      const logins = (await db.query('select provider from auth.identities where user_id = $1', [linkedUser])).rows.map((r) => r.provider);
      expect(`leaving deletes only the leaver's login on a linked account (account kept: ${account === 1}; logins left: ${logins.join(',') || 'none'})`,
        account === 1 && logins.length === 1 && logins[0] === 'azure');
      const look = Number((await db.query('select count(*) as n from auth.identities where user_id = $1', [lookUser])).rows[0].n);
      expect(`an unverified look-alike login carrying the leaver's email is untouched (${look}/2 logins kept)`, look === 2);
      // Review I2: the leaver's OWN unverified login on the same account is the leaver's, not someone else's.
      const SAME = 'same-person@scratch-test.example.com';
      const sameUser = await addMadeUpSignIn(db, SAME);
      await addLogin(sameUser, 'azure', SAME, false);
      const sameId = (await db.query(`insert into public.members (email, name) values ($1, 'Made-up two logins') returning id`, [SAME])).rows[0].id;
      await db.query('select public.leave_guest_list($1)', [sameId]);
      const sameLeft = Number((await db.query('select (select count(*) from auth.users where id = $1) + (select count(*) from auth.identities where user_id = $1) as n', [sameUser])).rows[0].n);
      expect(`a leaver whose account also holds their own unverified login loses the whole account (${sameLeft} sign-in rows left)`, sameLeft === 0);
    } catch (e) {
      expect(`leaving deletes only the leaver's logins (${(e as Error).message})`, false);
    } finally { await db.query('rollback to savepoint m5'); }

    // 0.5.0: a dormant gamer name. Unique, wiped on leaving, frozen for former guests, readable by nobody yet.
    await db.query('savepoint gamer');
    try {
      const tryIt = async (sql: string, params: unknown[] = []) => {
        await db.query('savepoint g');
        try { await db.query(sql, params); return ''; } catch (e) { return (e as Error).message; } finally { await db.query('rollback to savepoint g'); }
      };
      const guest = async (email: string, role = 'member') =>
        (await db.query(`insert into public.members (email, name, role) values ($1, 'x', $2) returning id`, [email, role])).rows[0].id as string;
      const a = await guest('gamer-a@scratch-test.example.com'), b = await guest('gamer-b@scratch-test.example.com');
      await db.query(`insert into foundation.member_gamer_names (member_id, gamer_name) values ($1, 'Nyanchan')`, [a]);
      const twin = await tryIt(`insert into foundation.member_gamer_names (member_id, gamer_name) values ($1, ' nyanchan ')`, [b]);
      expect(`a gamer name is unique, ignoring capitals and spaces (${twin ? 'refused' : 'NOT refused'})`, /duplicate|unique/.test(twin));
      await db.query('select public.leave_guest_list($1)', [a]);
      const wiped = Number((await db.query('select count(*) as n from foundation.member_gamer_names where member_id = $1', [a])).rows[0].n);
      expect(`leaving wipes the gamer name (${wiped} left)`, wiped === 0);
      const frozen = await tryIt(`insert into foundation.member_gamer_names (member_id, gamer_name) values ($1, 'Midleton')`, [a]);
      expect(`a former guest can't be given a gamer name (${frozen ? 'refused' : 'NOT refused'})`, /former guest can't be changed/.test(frozen));
      const ADMIN = 'gamer-admin@scratch-test.example.com';
      const adminUser = await addMadeUpSignIn(db, ADMIN);
      await guest(ADMIN, 'admin');
      await db.query(`insert into foundation.member_gamer_names (member_id, gamer_name) values ($1, 'Jura')`, [b]);
      await db.query('savepoint v');
      let read = '';
      try {
        await db.query('set local role authenticated');
        await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claimsFor(adminUser, ADMIN))]);
        await db.query('select gamer_name from foundation.member_gamer_names');
        read = 'READ';
      } catch (e) { read = (e as Error).message; } finally { await db.query('rollback to savepoint v'); }
      const cols = (await db.query(`select string_agg(column_name, ',') as c from information_schema.columns
        where (table_schema, table_name) in (('public', 'members'), ('foundation', 'members'))`)).rows[0].c as string;
      const dir = (await db.query(`select pg_get_function_result('public.member_directory()'::regprocedure) as r`)).rows[0].r as string;
      expect(`nobody else can read a gamer name, not even an admin (${/permission denied/.test(read) ? 'refused' : read}; not on the guest list or in the directory)`,
        /permission denied/.test(read) && !/gamer/.test(cols) && !/gamer/.test(dir));
    } catch (e) {
      expect(`a dormant gamer name (${(e as Error).message})`, false);
    } finally { await db.query('rollback to savepoint gamer'); }

    // ── access0007: apps, roles, capabilities, role assignments and can() (Ostiarch phase 1, Task 1) ──────────
    // Made-up people join the 0006 guest list and their access is read; then 0007 is applied over them, as it will be
    // live. Everything here is rolled back at the end; 0007 is then applied again for the checks below.
    // Supabase-style default privileges, from here to the end of the run (rolled back with it), so BEFORE 0007 is applied:
    // a function master creates in public or foundation starts open to anon, authenticated and service_role, as stock
    // Supabase does. Every revoke in 0007 to 0011 is then load-bearing, and the checks below prove each one.
    // Not earlier: 0001–0006 were written for this project's real defaults, where master's new functions in public are
    // already locked (scratch's pg_default_acl shows it; docs/migration-safety-design.md says so), and their rehearsals
    // count on it. Not for foundation_owner: db:roles locks every owner role's new functions on purpose, live too.
    // Control: a throwaway function master makes now is open to all three. (scripts/scratch-defaults.ts says what is assumed.)
    for (const s of supabaseDefaultsSql(['postgres'])) await db.query(s);
    const dflt = await defaultsInForce(db, ['postgres']);
    expect(`Supabase-style default privileges are in force before 0007: a function master makes starts open to anon, authenticated and service_role (${dflt.found})`, dflt.ok);
    await db.query('savepoint access0007');
    try {
      const at = (local: string) => [local, 'example.invalid'].join('@'); // built at run time: no address in this file
      const JANE = at('jane.doe'), JOHN = at('john.smith'), JOAN = at('joan.anderson'), NOT_INVITED = at('not.invited');
      const janeSub = await addMadeUpSignIn(db, JANE), johnSub = await addMadeUpSignIn(db, JOHN);
      const joanSub = await addMadeUpSignIn(db, JOAN), strangerSub = await addMadeUpSignIn(db, NOT_INVITED);
      await db.query(`insert into public.members (email, name) values ($1, 'Jane Doe'), ($2, 'John Smith')`, [JANE, JOHN]);
      await db.query(`insert into public.members (email, name, role) values ($1, 'Joan Anderson', 'admin')`, [JOAN]);
      const idOf = async (email: string) => (await db.query('select id from foundation.members where email = $1 and left_at is null', [email])).rows[0]?.id as string;
      const ownerId = await idOf(OWNER), janeId = await idOf(JANE), johnId = await idOf(JOHN), joanId = await idOf(JOAN);
      type Who = { label: string; sub: string | null; email: string };
      const owner: Who = { label: 'the owner', sub: userId, email: OWNER }, jane: Who = { label: 'Jane (member)', sub: janeSub, email: JANE };
      const john: Who = { label: 'John (member)', sub: johnSub, email: JOHN }, joan: Who = { label: 'Joan (admin)', sub: joanSub, email: JOAN };
      const stranger: Who = { label: 'a signed-in stranger', sub: strangerSub, email: NOT_INVITED }, nobody: Who = { label: 'no sign-in', sub: null, email: '' };
      // Asked with that person's sign-in claims: as a signed-in visitor (authenticated), signed out (anon), or as master
      // (null: for the foundation's own functions, which no visitor may call). Rows, or the error's code and words.
      type Answer = { rows?: Record<string, unknown>[]; code?: string; message?: string };
      const ask = async (who: Who, role: 'authenticated' | 'anon' | null, sql: string, params: unknown[] = []): Promise<Answer> => {
        await db.query('savepoint ask');
        try {
          await db.query("select set_config('request.jwt.claims', $1, true)", [who.sub ? JSON.stringify(claimsFor(who.sub, who.email)) : '']);
          if (role) await db.query(`set local role ${role}`);
          return { rows: (await db.query(sql, params)).rows };
        } catch (e) { return { code: (e as { code?: string }).code ?? 'none', message: (e as Error).message }; }
        finally { await db.query('rollback to savepoint ask'); }
      };
      // A write as master, kept if it works; the error's code and words if refused (nothing kept).
      const tryIt = async (steps: [string, unknown[]?][]): Promise<Answer> => {
        await db.query('savepoint try_it');
        try {
          let last: Record<string, unknown>[] = [];
          for (const [sql, params] of steps) last = (await db.query(sql, params ?? [])).rows;
          await db.query('release savepoint try_it');
          return { rows: last };
        } catch (e) {
          await db.query('rollback to savepoint try_it');
          return { code: (e as { code?: string }).code ?? 'none', message: (e as Error).message };
        }
      };
      const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0] as Record<string, unknown>;

      // Before 0007: who is a member, by the question every app's rules ask today.
      const everyone = [owner, jane, john, joan, stranger, nobody];
      const memberBefore = new Map<string, unknown>();
      for (const w of everyone) memberBefore.set(w.label, (await ask(w, null, 'select foundation.is_member() as m')).rows?.[0]?.m);

      const seven = await applyFoundationMigrations(db, { version: VERSION, mode: 'caller', upTo: FILE_0007 });
      expect(`access0007: 0007 applies over the made-up guest list (${seven.applied.join(', ') || 'none'})`, seven.applied.join(',') === '0007_apps_roles_capabilities.sql');

      // The apps are rows, exactly the ownership map (plus 0007's own doorways, which the map now lists).
      const apps = (await db.query('select id, schemas, public_objects, ledger, status from foundation.apps order by id')).rows;
      const wantApps = [...OWNERS].sort().map((o) => ({ id: o, schemas: OWNERSHIP.schemas[o], public_objects: OWNERSHIP.publicObjects[o].filter((n) => !LATER_0007.includes(n)), ledger: OWNERSHIP.ledgers[o], status: 'active' }));
      expect(`access0007: the apps rows equal the ownership map: schemas, public objects (with can and can_use), ledgers (${apps.length}/3 rows)`,
        apps.length === 3 && JSON.stringify(apps) === JSON.stringify(wantApps) && DOORWAYS_0007.every((d) => (apps.find((a) => a.id === 'foundation')?.public_objects as string[]).includes(d)));
      // Ostiarch Task 4: the commands read the app list from this table; what they build from it is byte-identical to the code's.
      await tableEqualsCodeAt0007(db, expect);
      const roles = (await db.query(`select app, string_agg(role || ':' || label || ':' || rank, ',' order by rank desc) as r from foundation.roles group by app order by app`)).rows;
      expect(`access0007: every app has the three built-in roles, App owner 100, Admin 50, Member 10 (${roles.length}/3 apps)`,
        roles.length === 3 && roles.every((r) => r.r === 'app_owner:App owner:100,admin:Admin:50,member:Member:10'));
      const caps = (await db.query(`select app, string_agg(capability, ',' order by capability) as c from foundation.capabilities group by app order by app`)).rows;
      const BUILT_IN = 'manage_people,manage_roles,read_log,use';
      expect(`access0007: the built-in capabilities, and the foundation's two more (${caps.map((c) => `${c.app}: ${c.c}`).join('; ')})`,
        caps.length === 3 && caps.every((c) => c.c === (c.app === 'foundation' ? `manage_apps,manage_guest_list,${BUILT_IN}` : BUILT_IN)));
      const ticks = (await db.query(`select app, role, string_agg(capability, ',' order by capability) as c from foundation.role_capabilities group by app, role order by app, role`)).rows;
      const wantTick = (app: string, role: string) => ({ member: 'use', admin: 'manage_people,read_log,use',
        app_owner: app === 'foundation' ? `manage_apps,manage_guest_list,${BUILT_IN}` : BUILT_IN } as Record<string, string>)[role];
      expect(`access0007: the default ticks: Member uses; Admin also manages people and reads the log; App owner has every capability (${ticks.length}/9 role rows)`,
        ticks.length === 9 && ticks.every((t) => t.c === wantTick(t.app as string, t.role as string)));

      // Day one (Global Constraints): owner → App owner everywhere; member → Member, admin → Admin, in the two apps only.
      const squaresOf = async (id: string) => (await db.query(`select string_agg(app || ':' || role, ',' order by app) as s from foundation.role_assignments where member_id = $1`, [id])).rows[0].s ?? '';
      const day1 = { owner: await squaresOf(ownerId), jane: await squaresOf(janeId), john: await squaresOf(johnId), joan: await squaresOf(joanId) };
      const allSquares = Number((await one('select count(*) as n from foundation.role_assignments')).n);
      expect(`access0007: day one's squares: owner App owner of all three; members Member and the admin Admin of the two apps, none in foundation (${allSquares} squares; ${JSON.stringify(day1)})`,
        day1.owner === 'foundation:app_owner,palimpath:app_owner,vehiclecomparo:app_owner' && day1.jane === 'palimpath:member,vehiclecomparo:member'
        && day1.john === 'palimpath:member,vehiclecomparo:member' && day1.joan === 'palimpath:admin,vehiclecomparo:admin' && allSquares === 9);

      // Identical access: can_use() says exactly what is_member() said before 0007, for every kind of visitor.
      const same: string[] = [], differ: string[] = [];
      for (const w of everyone) {
        for (const app of ['vehiclecomparo', 'palimpath']) {
          // Signed-in visitors ask the public doorway; with no sign-in, the foundation's own function is asked (anon may not
          // call the doorway at all: checked below).
          const r = w.sub ? await ask(w, 'authenticated', 'select public.can_use($1) as u', [app]) : await ask(w, null, 'select foundation.can_use($1) as u', [app]);
          const now = r.rows?.[0]?.u, was = memberBefore.get(w.label) === true;
          (now === was ? same : differ).push(`${w.label} in ${app}: ${was} → ${r.code ?? now}`);
        }
      }
      expect(`access0007: can_use() equals is_member() from before 0007 for everyone (${same.length}/12 the same, ${[...memberBefore.values()].filter((m) => m === true).length} members${differ.length ? `; different: ${differ.join('; ')}` : ''})`,
        same.length === 12 && differ.length === 0 && [...memberBefore.values()].filter((m) => m === true).length === 4);

      // can(): only what a square ticks, and false (never an error, never null) for anything unknown.
      const can = async (w: Who, app: string, cap: string) => {
        const r = w.sub ? await ask(w, 'authenticated', 'select public.can($1, $2) as c', [app, cap]) : await ask(w, null, 'select foundation.can($1, $2) as c', [app, cap]);
        return r.rows ? r.rows[0].c : `error ${r.code}`;
      };
      const falses: [string, Who, string, string][] = [
        ["a member can't set VehicleComparo's AI cap", jane, 'vehiclecomparo', 'set_ai_cap'],
        ['an unknown capability is no', jane, 'vehiclecomparo', 'nope'],
        ['an unknown app is no', jane, 'no_such_app', 'use'],
        ['an unknown capability is no, even for the platform owner', owner, 'vehiclecomparo', 'nope'],
        ['an unknown app is no, even for the platform owner', owner, 'no_such_app', 'use'],
        ["an Admin can't manage roles (App owner only)", joan, 'vehiclecomparo', 'manage_roles'],
        ["an Admin of the apps has nothing in foundation", joan, 'foundation', 'manage_guest_list'],
        ['a signed-in stranger has nothing', stranger, 'vehiclecomparo', 'use'],
        ['no sign-in has nothing', nobody, 'vehiclecomparo', 'use'],
      ];
      const wrongFalse: string[] = [];
      for (const [label, w, app, cap] of falses) { const c = await can(w, app, cap); if (c !== false) wrongFalse.push(`${label}: ${c}`); }
      expect(`access0007: can() is false for what no square ticks, an unknown capability, an unknown app, a stranger and no sign-in (${falses.length - wrongFalse.length}/${falses.length}${wrongFalse.length ? `; wrong: ${wrongFalse.join('; ')}` : ''})`, wrongFalse.length === 0);
      const trues: [string, Who, string, string][] = [
        ['an Admin manages people in their app', joan, 'vehiclecomparo', 'manage_people'],
        ['an Admin reads their app\'s log', joan, 'palimpath', 'read_log'],
        ['the platform owner manages apps', owner, 'foundation', 'manage_apps'],
        ['the platform owner manages roles in an app', owner, 'palimpath', 'manage_roles'],
        ['a member uses their app', jane, 'palimpath', 'use'],
      ];
      const wrongTrue: string[] = [];
      for (const [label, w, app, cap] of trues) { const c = await can(w, app, cap); if (c !== true) wrongTrue.push(`${label}: ${c}`); }
      expect(`access0007: ...and true where a square ticks it (${trues.length - wrongTrue.length}/${trues.length}${wrongTrue.length ? `; wrong: ${wrongTrue.join('; ')}` : ''})`, wrongTrue.length === 0);
      const anonCan = await ask(nobody, 'anon', `select public.can('vehiclecomparo', 'use') as c`);
      const anonUse = await ask(nobody, 'anon', `select public.can_use('vehiclecomparo') as u`);
      expect(`access0007: a signed-out visitor can't even ask (public.can ${anonCan.code ?? 'answered'}, public.can_use ${anonUse.code ?? 'answered'})`, anonCan.code === '42501' && anonUse.code === '42501');
      const platform = [];
      for (const w of [owner, jane, joan, stranger, nobody]) platform.push(`${w.label}: ${(await ask(w, null, 'select foundation.is_platform_owner() as p')).rows?.[0]?.p}`);
      expect(`access0007: the platform owner is the one App owner of foundation (${platform.join('; ')})`,
        platform.join('|') === 'the owner: true|Jane (member): false|Joan (admin): false|a signed-in stranger: false|no sign-in: false');
      await db.query('savepoint retired');
      await db.query(`update foundation.apps set status = 'retired' where id = 'palimpath'`);
      const retired = [await can(owner, 'palimpath', 'use'), await can(jane, 'palimpath', 'use'), await can(owner, 'vehiclecomparo', 'use')];
      await db.query('rollback to savepoint retired');
      expect(`access0007: a retired app answers no to everyone, the platform owner included; the others are untouched (${retired.join(', ')})`, retired.join(',') === 'false,false,true');

      // members.role is a read-only copy of the person's foundation role, written only by the sync trigger.
      const roleOf = async (id: string) => (await one('select role from foundation.members where id = $1', [id])).role;
      const keep = await tryIt([[`update foundation.role_assignments set role = 'app_owner', set_at = now() where member_id = $1 and app = 'foundation'`, [ownerId]]]);
      const kept = await roleOf(ownerId);
      const gave = await tryIt([[`insert into foundation.role_assignments (member_id, app, role, set_by) values ($1, 'foundation', 'admin', $2)`, [janeId, ownerId]]]);
      const asAdmin = await roleOf(janeId);
      const took = await tryIt([[`delete from foundation.role_assignments where member_id = $1 and app = 'foundation'`, [janeId]]]);
      const back = await roleOf(janeId);
      expect(`access0007: the role copy follows the foundation square: the owner's re-set keeps "owner"; Jane given Admin of foundation reads "admin", and "member" once it's taken away (${kept}, ${asAdmin}, ${back}${keep.code ?? gave.code ?? took.code ? `; refused: ${keep.message ?? gave.message ?? took.message}` : ''})`,
        !keep.code && !gave.code && !took.code && kept === 'owner' && asAdmin === 'admin' && back === 'member');
      const direct = await tryIt([[`update foundation.members set role = 'admin' where id = $1`, [janeId]]]);
      expect(`access0007: a direct change of members.role, even as master, is refused (${direct.code ?? 'NOT refused'}: ${(direct.message ?? '').slice(0, 80)})`, direct.code === '42501' && (await roleOf(janeId)) === 'member');
      // Joan: Admin of the two apps from day one, nothing in foundation, so her copy should read "member".
      const synced = await tryIt([["select set_config('foundation.role_sync', 'on', true)"], [`update foundation.members set role = 'member' where id = $1`, [joanId]], ["select set_config('foundation.role_sync', '', true)"]]);
      const madeUp = await tryIt([["select set_config('foundation.role_sync', 'on', true)"], [`update foundation.members set role = 'owner' where id = $1`, [janeId]]]);
      await db.query("select set_config('foundation.role_sync', '', true)");
      expect(`access0007: with the sync flag on, a write that matches the assignments goes through; one that doesn't is still refused (${synced.code ?? 'went through'}; ${madeUp.code ?? 'NOT refused'})`,
        !synced.code && (await roleOf(joanId)) === 'member' && madeUp.code === '42501' && (await roleOf(janeId)) === 'member');
      const born = await tryIt([[`insert into public.members (email, name, role) values ($1, 'Made-up', 'owner')`, [at('born.owner')]]]);
      expect(`access0007: a new guest can't be added already holding a role (${born.code ?? 'NOT refused'})`, born.code === '42501');
      const secondOwner = await tryIt([[`update foundation.role_assignments set role = 'app_owner' where member_id = $1 and app = 'vehiclecomparo'`, [janeId]]]);
      expect(`access0007: one App owner per app (a second is refused: ${secondOwner.code ?? 'NOT refused'})`, secondOwner.code === '23505');

      // Who may read whose row of the guest list: yourself; the platform owner every current guest; an Admin, the
      // people who have a role in their apps. A whitelisted person with no role anywhere (a yellow row) is the
      // platform owner's alone.
      await db.query(`insert into public.members (email, name) values ($1, 'Yellow Row')`, [at('yellow.row')]);
      const active = Number((await one('select count(*) as n from foundation.members where left_at is null')).n);
      const inJoansApps = Number((await one(`select count(distinct m.id) as n from foundation.members m join foundation.role_assignments r on r.member_id = m.id
        where m.left_at is null and r.app in ('vehiclecomparo', 'palimpath')`)).n);
      const reads = async (w: Who) => ((await ask(w, 'authenticated', 'select email from public.members order by email')).rows ?? []).map((r) => r.email as string);
      const janeReads = await reads(jane), ownerReads = await reads(owner), joanReads = await reads(joan), strangerReads = await reads(stranger);
      expect(`access0007: a member reads only their own row (${janeReads.length})`, janeReads.length === 1 && janeReads[0] === JANE);
      expect(`access0007: the platform owner reads every current guest (${ownerReads.length}/${active})`, ownerReads.length === active && active >= 5);
      expect(`access0007: an Admin reads the people with a role in their apps, not the yellow row (${joanReads.length}/${inJoansApps}; yellow seen: ${joanReads.includes(at('yellow.row'))})`,
        joanReads.length === inJoansApps && inJoansApps === 4 && !joanReads.includes(at('yellow.row')));
      expect(`access0007: a signed-in stranger reads no row (${strangerReads.length})`, strangerReads.length === 0);

      // Ruling B: leaving takes the person's squares with them, in the same transaction; an App owner can't leave.
      const johnBefore = await squaresOf(johnId);
      const johnLeft = await tryIt([['select public.leave_guest_list($1) as ok', [johnId]]]);
      const johnAfter = await squaresOf(johnId);
      expect(`access0007: a member who leaves loses their squares (${johnBefore || 'none'} → ${johnAfter || 'none'})`, johnLeft.rows?.[0]?.ok === true && johnBefore !== '' && johnAfter === '');
      const ownerLeaves = await tryIt([['select public.leave_guest_list($1) as ok', [ownerId]]]);
      const ownerStill = await one('select left_at is null as here from foundation.members where id = $1', [ownerId]);
      expect(`access0007: an App owner can't leave until the app is handed over (${ownerLeaves.code ?? 'NOT refused'}: ${(ownerLeaves.message ?? '').slice(0, 90)}; still here: ${ownerStill.here}, squares kept: ${await squaresOf(ownerId)})`,
        ownerLeaves.code === '42501' && /hand/i.test(ownerLeaves.message ?? '') && !/@/.test(ownerLeaves.message ?? '') && ownerStill.here === true
        && (await squaresOf(ownerId)) === 'foundation:app_owner,palimpath:app_owner,vehiclecomparo:app_owner');
      // A former guest with a leftover square (inserted as master after they left) is refused everywhere. Asked FIRST, as
      // the same person signed in again but not yet invited again (so no current row has their address), then once more
      // after they are invited again (a new member ID): the old ID's squares give the new row nothing.
      await db.query(`insert into foundation.role_assignments (member_id, app, role) values ($1, 'vehiclecomparo', 'member'), ($1, 'palimpath', 'member')
        on conflict (member_id, app) do nothing`, [johnId]); // (already there only if leaving failed to take them: that line is red above)
      const johnAgainSub = await addMadeUpSignIn(db, JOHN);
      const johnAgain: Who = { label: 'John, signed in again', sub: johnAgainSub, email: JOHN };
      const leftover = Number((await one('select count(*) as n from foundation.role_assignments where member_id = $1', [johnId])).n);
      const currentJohns = Number((await one('select count(*) as n from foundation.members where email = $1 and left_at is null', [JOHN])).n);
      const notYetInvited = [await can(johnAgain, 'vehiclecomparo', 'use'), await can(johnAgain, 'palimpath', 'use')];
      expect(`access0007: a former guest signed in again, not yet invited, can't use any app though their old squares are still there (${leftover} leftover squares; ${currentJohns} current rows; ${notYetInvited.join(', ')})`,
        leftover === 2 && currentJohns === 0 && notYetInvited.every((a) => a === false));
      // The two "left_at is null" filters (caller_member_id, may_read_member) are defence in depth: a former guest's row
      // has no email (0003's former_guest_shape), so nothing reaches them. Proved by lifting that rule and the freeze on
      // former guests, putting the address back on the former row, and asking again: only the filters keep it no.
      await db.query('savepoint lifted');
      try {
        await db.query('alter table foundation.members drop constraint former_guest_shape');
        await db.query('drop trigger members_former_guest_frozen on foundation.members');
        await db.query('update foundation.members set email = $2 where id = $1', [johnId, JOHN]);
        const stillNo = [await can(johnAgain, 'vehiclecomparo', 'use'), await can(johnAgain, 'palimpath', 'use')];
        const stillHidden = Number((await ask(owner, 'authenticated', 'select count(*) as n from foundation.members where email = $1', [JOHN])).rows?.[0]?.n);
        expect(`access0007: even with the former guest's address put back on their row, the filters keep them out: can() false, and their row unread by the platform owner (${stillNo.join(', ')}; ${stillHidden} read)`,
          stillNo.every((a) => a === false) && stillHidden === 0);
      } catch (e) { expect(`access0007: the former-guest filters (${(e as Error).message})`, false); }
      finally { await db.query('rollback to savepoint lifted'); }
      await db.query(`insert into public.members (email, name) values ($1, 'John Smith')`, [JOHN]);
      const formerAnswers = [...notYetInvited, await can(johnAgain, 'vehiclecomparo', 'use'), await can(johnAgain, 'palimpath', 'use')];
      expect(`access0007: ...nor once they are invited again as a new guest: the old ID's squares give the new row nothing (${leftover} leftover squares; ${formerAnswers.join(', ')})`,
        formerAnswers.every((a) => a === false) && (await squaresOf(await idOf(JOHN))) === '');
      const formerRead = (await ask(owner, 'authenticated', 'select count(*) as n from foundation.members where left_at is not null')).rows?.[0]?.n;
      expect(`access0007: a former guest's row is readable by nobody, not even the platform owner (${formerRead} read)`, Number(formerRead) === 0);

      // The locks: forced row rules on all five tables, one rule each, for their owner role only; no visitor rights.
      const DEFINERS = 21; // the foundation's privileged functions plus the two public doorways, counted exactly
      const TABLES = ['apps', 'roles', 'capabilities', 'role_capabilities', 'role_assignments'];
      const locks = (await db.query(`select c.relname, c.relrowsecurity and c.relforcerowsecurity as forced,
          (select string_agg(coalesce(pg_get_userbyid(r), 'PUBLIC'), ',') from pg_policy p, unnest(p.polroles) r where p.polrelid = c.oid) as rule_for,
          (select count(*) from pg_policy p where p.polrelid = c.oid) as rules,
          has_table_privilege('anon', c.oid, 'select,insert,update,delete,truncate,references,trigger')
            or has_table_privilege('authenticated', c.oid, 'select,insert,update,delete,truncate,references,trigger')
            or has_table_privilege('service_role', c.oid, 'select,insert,update,delete,truncate,references,trigger') as visitor_rights
        from pg_class c where c.relnamespace = 'foundation'::regnamespace and c.relname = any($1) order by 1`, [TABLES])).rows;
      const badLocks = locks.filter((l) => !l.forced || Number(l.rules) !== 1 || l.rule_for !== 'foundation_owner' || l.visitor_rights).map((l) => `${l.relname}: ${JSON.stringify(l)}`);
      expect(`access0007: the five tables have forced row rules, one rule each for foundation_owner only, and no visitor or server rights (${locks.length - badLocks.length}/5${badLocks.length ? `; wrong: ${badLocks.join('; ')}` : ''})`,
        locks.length === 5 && badLocks.length === 0);
      // Nobody else reaches the five tables: not the apps' owners or deploy logins; and only the foundation's own roles
      // are members of foundation_owner (which holds the tables' one rule).
      const reach = async () => {
        const tables = TABLES.map((t) => `foundation.${t}`);
        const holders = (await db.query(`select r.rolname from pg_roles r, unnest($1::text[]) t
          where r.rolname = any($2) and has_table_privilege(r.rolname, t::regclass, 'select,insert,update,delete,truncate,references,trigger') order by 1`,
          [tables, ['palimpath_owner', 'vehiclecomparo_owner', 'palimpath_deploy', 'vehiclecomparo_deploy']])).rows.map((r) => r.rolname as string);
        const members = (await db.query(`select r.rolname from pg_roles r where r.rolname <> 'foundation_owner' and not r.rolsuper and pg_has_role(r.oid, 'foundation_owner', 'member') order by 1`)).rows.map((r) => r.rolname as string);
        return { holders, members };
      };
      // The foundation's own login, and master (postgres), which setup made a member of every owner role (to hand objects over).
      const isOwnLogin = (m: string) => m === 'foundation_deploy' || m === 'postgres';
      const before = await reach();
      expect(`access0007: no app owner or deploy login holds any right on the five tables, and only the foundation's own login and master can step into foundation_owner (${before.holders.length} holders; members: ${before.members.join(', ') || 'none'})`,
        before.holders.length === 0 && before.members.every(isOwnLogin));
      const FUNCS = ['foundation.can(text,text)', 'foundation.can_use(text)', 'foundation.caller_member_id()', 'foundation.is_platform_owner()', 'foundation.may_read_member(text)', 'public.can(text,text)', 'public.can_use(text)'];
      const fn = (await db.query(`select f, has_function_privilege('anon', f::regprocedure, 'execute') as anon, has_function_privilege('authenticated', f::regprocedure, 'execute') as authd,
          has_function_privilege('service_role', f::regprocedure, 'execute') as server,
          has_function_privilege('palimpath_owner', f::regprocedure, 'execute') and has_function_privilege('vehiclecomparo_owner', f::regprocedure, 'execute') as apps
        from unnest($1::text[]) f order by f`, [FUNCS])).rows;
      const who = fn.map((r) => `${r.f}:${r.anon ? 'anon,' : ''}${r.authd ? 'authenticated,' : ''}${r.server ? 'service_role,' : ''}${r.apps ? 'apps' : ''}`).sort();
      const wantWho = [
        'foundation.can(text,text):apps', 'foundation.can_use(text):apps', 'foundation.caller_member_id():', 'foundation.is_platform_owner():',
        'foundation.may_read_member(text):authenticated,', 'public.can(text,text):authenticated,apps', 'public.can_use(text):authenticated,apps'].sort();
      expect(`access0007: who may call what: the doorways signed-in visitors and both apps; can and can_use the apps; nobody signed out, and not the server (service_role) (${fn.length}/7${who.join('|') === wantWho.join('|') ? '' : `; got ${who.join(' | ')}`})`, who.join('|') === wantWho.join('|'));
      const definers = (await db.query(`select count(*) as n, count(*) filter (where not coalesce(p.proconfig @> array['search_path=""'], false)) as loose
        from pg_proc p where p.prosecdef and (p.pronamespace = 'foundation'::regnamespace or p.oid = any(array['public.can(text,text)', 'public.can_use(text)']::regprocedure[]))`)).rows[0];
      expect(`access0007: every privileged function of the foundation's sets search_path = '' (${Number(definers.n) - Number(definers.loose)}/${definers.n})`, Number(definers.n) === DEFINERS && Number(definers.loose) === 0);

      // Live, 0007 is applied as foundation_owner, which obeys forced row rules: rehearsed by handing the foundation's
      // part over, then asking again. Without the owner's rule, every answer would go quietly false (shown last).
      await db.query('savepoint handed7');
      try {
        // A made-up login that may enter every schema but holds no table right (made before the handover, while master owns them).
        await db.query('create role ledger_blind nologin'); await db.query('grant ledger_blind to current_user with set true');
        await db.query(`do $g$ declare n text; begin for n in select nspname from pg_namespace where nspname = any($1) loop execute format('grant usage on schema %I to ledger_blind', n); end loop; end $g$`.replace('$1', `array[${Object.values(OWNERSHIP.schemas).flat().map((x) => `'${x}'`).join(',')}]`));
        const none = { foundation: [], palimpath: [], vehiclecomparo: [] };
        for (const s of handoverSql({ schemas: { ...none, foundation: ['foundation'] }, publicObjects: { ...none, foundation: [...WRAPPERS_0007] }, ledgers: OWNERSHIP.ledgers }))
          await db.query(s);
        const owners = (await one(`select string_agg(distinct pg_get_userbyid(c.relowner), ',') as o from pg_class c where c.oid = any(array['foundation.apps', 'foundation.role_assignments']::regclass[])`)).o;
        // Counted afresh: John has left since the count above, and his leftover squares are a former guest's.
        const inJoansAppsNow = Number((await one(`select count(distinct m.id) as n from foundation.members m join foundation.role_assignments r on r.member_id = m.id
          where m.left_at is null and r.app in ('vehiclecomparo', 'palimpath')`)).n);
        const handed = [await can(jane, 'vehiclecomparo', 'use'), await can(owner, 'foundation', 'manage_apps'), await can(joan, 'palimpath', 'manage_people'), (await reads(joan)).length === inJoansAppsNow && inJoansAppsNow === 3];
        expect(`access0007: owned by ${owners}, can() still answers (${handed.join(', ')})`, owners === 'foundation_owner' && handed.every((h) => h === true));
        const after = await reach();
        expect(`access0007: ...and after the handover still no app owner or deploy login reaches the five tables, and foundation_owner has only its own login and master as members (${after.holders.length} holders; members: ${after.members.join(', ') || 'none'})`,
          after.holders.length === 0 && after.members.every(isOwnLogin));
        // The write path, as foundation_owner (who owns the tables and every function now): set and unset a foundation
        // square, then a person leaving. The squares and the role copy must follow; nothing is refused for lack of a rule.
        await db.query('savepoint writes7');
        try {
          await db.query('set local role foundation_owner');
          const w = { gave: 'ok', took: 'ok', left: 'ok', leftBool: undefined as unknown };
          let copyAdmin = '', copyBack = '', squaresAfterLeave = 'x', copyAfterLeave = '', stillHere = true;
          try { await db.query(`insert into foundation.role_assignments (member_id, app, role, set_by) values ($1, 'foundation', 'admin', $2)`, [janeId, ownerId]);
            copyAdmin = (await one('select role from foundation.members where id = $1', [janeId])).role as string; } catch (e) { w.gave = (e as Error).message; }
          try { await db.query(`delete from foundation.role_assignments where member_id = $1 and app = 'foundation'`, [janeId]);
            copyBack = (await one('select role from foundation.members where id = $1', [janeId])).role as string; } catch (e) { w.took = (e as Error).message; }
          try { w.leftBool = (await one('select public.leave_guest_list($1) as ok', [joanId])).ok;
            squaresAfterLeave = await squaresOf(joanId);
            const row = await one('select role, left_at is null as here from foundation.members where id = $1', [joanId]); copyAfterLeave = row.role as string; stillHere = row.here as boolean; } catch (e) { w.left = (e as Error).message; }
          expect(`access0007: as foundation_owner, a foundation square can be set and unset and the role copy follows (${w.gave === 'ok' ? copyAdmin : w.gave}, then ${w.took === 'ok' ? copyBack : w.took})`,
            w.gave === 'ok' && w.took === 'ok' && copyAdmin === 'admin' && copyBack === 'member');
          expect(`access0007: as foundation_owner, a person can leave: their squares go and the copy reads "member" (${w.left === 'ok' ? `left: ${w.leftBool}; squares: ${squaresAfterLeave || 'none'}; copy: ${copyAfterLeave}` : w.left})`,
            w.left === 'ok' && w.leftBool === true && !stillHere && squaresAfterLeave === '' && copyAfterLeave === 'member');
        } catch (e) { expect(`access0007: the write path as foundation_owner (${(e as Error).message})`, false); }
        finally { await db.query('rollback to savepoint writes7'); await db.query('reset role'); }
        // Finding 8: the check reads the foundation's ledger at every stage. A login with no right to it gets one red line,
        // not an exception (it is run here as a made-up login that may enter every schema but has no right to any table, after the handover moved the ledger).
        await db.query('savepoint ledger7');
        try {
          await db.query('set local role ledger_blind');
          const noRight = await checkMigrationSafety(db, OWNERSHIP);
          expect(`access0007: a login that can't read the foundation's ledger gets a red line, not an error (${noRight.lines.filter((l) => /ledger can't be read/.test(l)).length} such line)`,
            !noRight.ok && noRight.lines.filter((l) => /^❌ the foundation's ledger can't be read/.test(l)).length === 1);
        } catch (e) { expect(`access0007: a login that can't read the foundation's ledger (${(e as Error).message})`, false); }
        finally { await db.query('rollback to savepoint ledger7'); await db.query('reset role'); }
        await db.query('set local role foundation_owner');
        await db.query('drop policy role_assignments_owner_only on foundation.role_assignments');
        await db.query('reset role');
        const blind = await can(jane, 'vehiclecomparo', 'use');
        expect(`access0007: ...and goes quietly false without the owner's rule, which is why the rule is there (${blind})`, blind === false);
      } catch (e) {
        expect(`access0007: can() owned by foundation_owner (${(e as Error).message})`, false);
      } finally { await db.query('rollback to savepoint handed7'); }

      // Migration safety knows 0007's bridges: listed once 0007 has run, and found exactly.
      const ms = await checkMigrationSafety(db, OWNERSHIP);
      const bridgeLine = ms.lines.find((l) => /bridges are exactly/.test(l)) ?? 'no bridges line';
      expect(`access0007: the migration-safety check lists 0007's bridges and finds exactly those (${bridgeLine.slice(2, 160)})`, /^✅/.test(bridgeLine) && /0007/.test(bridgeLine));
      // Ruling I: a revoked function bridge, whose name carries argument names (public.can(app text, capability text)), is
      // reported as exactly one missing, never an exception that stops the check.
      await db.query('savepoint named_args');
      try {
        await db.query('revoke execute on function public.can(text, text) from palimpath_owner');
        const msMissing = await checkMigrationSafety(db, OWNERSHIP);
        const missLine = msMissing.lines.find((l) => /bridges are exactly/.test(l)) ?? 'no bridges line';
        expect(`access0007: one revoked function bridge with named arguments is reported as exactly 1 missing, not an exception (${missLine.replace(/^.*?\(/, '(').slice(0, 170)})`,
          /^❌/.test(missLine) && /; 1 missing: palimpath_owner execute on function public\.can/.test(missLine));
      } catch (e) { expect(`access0007: a revoked bridge with named arguments (${(e as Error).message})`, false); }
      finally { await db.query('rollback to savepoint named_args'); }
    } catch (e) {
      expect(`access0007 (${(e as Error).message})`, false);
    } finally { await db.query('rollback to savepoint access0007'); }
    // ── guestlist11b: the guest list changes only through the change path (Ostiarch phase 1, Task 11b) ────────────────
    // In scripts/scratch-guestlist11b.ts: the adopted live table's leftovers (VehicleComparo's three write rules and Supabase's
    // rights for signed-in people) are put back, 0007-0014 applied over them, and everything is rolled back inside it before
    // 0007-0014 are applied again just below.
    await guestList11b(db, expect, { ownerSub: userId, ownerEmail: OWNER, version: VERSION });
    // ── phase1Rehearsal: the whole of phase 1 in live's order, with stand-ins for the apps (Ostiarch phase 1, Task 13) ─────────
    // In scripts/scratch-phase1.ts: live before phase 1 (0001-0006, the handover with its own check, the fingerprints), then P2 (0007-0009 as
    // foundation_deploy), P3 (each app's declaration as its deploy login), 0.7.1's step (0010), 0.8.1's (0011), 0.8.2's (0012) and 0.9.0's (0014), each as foundation_deploy,
    // then the checks. Rolled back inside it; step timings printed.
    await phase1Rehearsal(db, expect, { ownerSub: userId, ownerEmail: OWNER, version: VERSION });
    try {
      const rest = await applyFoundationMigrations(db, { version: VERSION, mode: 'caller' });
      expect(`0007 to 0014 applied for the checks below (${rest.applied.join(', ') || 'none'})`, rest.applied.join(',') === `${FILE_0007},0008_change_path_and_log.sql,0009_ostiarch_reads.sql,0010_app_addresses.sql,0011_leave_and_requests.sql,0012_close_the_doors.sql,0014_new_accounts_from_google.sql`);
    } catch (e) {
      expect(`0007 to 0014 applied for the checks below (${(e as Error).message})`, false);
    }

    // ── The app list is read from foundation.apps (Ostiarch phase 1, Task 4) ────────────────────────────────────────
    // db:roles over the whole map and the behaviour snapshot, moved here from the 0006 position: they hand over what the
    // table lists, and the table exists from 0007. The Supabase-style default privileges (set before 0007, above) are still
    // in force, so every rehearsal that depends on privileges runs as it would on live. Control first.
    {
      const dflt2 = await defaultsInForce(db, ['postgres']);
      expect(`Supabase-style default privileges are still in force for the db:roles and snapshot rehearsals on 0007+ (${dflt2.found})`, dflt2.ok);
      const { map: tableMap, source } = await loadOwnership(db);
      expect(`the app list the rehearsals use is read from foundation.apps (${source}, ${Object.keys(tableMap.ledgers).length} apps)`, source === 'table');
      // db:roles over the WHOLE ownership map (Task 4 Step 5), with stand-ins for the apps' objects: setup twice,
      // undo before any handover, handover → undo → handover, then what it must leave true, and the runner's
      // database path stepped into palimpath_owner. All in a savepoint rolled back inside.
      await rolesRehearsal(db, expect, tableMap);
      // Task 6 — the before-and-after behaviour snapshot (scripts/scratch-snapshot.ts).
      await snapshotRehearsal(db, expect, definersAt0006);
      await ownershipFromTable(db, expect);
      await fourthAppAfterHandover(db, expect);
    }

    // ── change0008: the one change path, the chained log, and declare() (Ostiarch phase 1, Task 2) ──────────────
    // In scripts/scratch-change0008.ts. Everything it does is rolled back inside it.
    await change0008(db, expect, { ownerSub: userId, ownerEmail: OWNER, version: VERSION });

    // ── reads0009: Ostiarch's read doorways, who sees whom and whose email (Ostiarch phase 1, Task 3) ──────────────
    // In scripts/scratch-reads0009.ts. Everything it does is rolled back inside it.
    await reads0009(db, expect, { ownerSub: userId, ownerEmail: OWNER });

    // ── addresses0010: who may set an app's address, and what counts as one (foundation 0.7.1) ─────────────────────
    // In scripts/scratch-addresses0010.ts. Everything it does is rolled back inside it.
    await addresses0010(db, expect, { ownerSub: userId, ownerEmail: OWNER });

    // ── requests0011: asking for Admin, cancelling, leaving one app, the note rule, deciding and abstaining (0.8.1) ─
    // In scripts/scratch-requests0011.ts. Everything it does is rolled back inside it.
    await requests0011(db, expect, { ownerSub: userId, ownerEmail: OWNER });

    // ── security0012: the doors 0012 closes, one section at a time (foundation 0.8.2) ─────────────────────────────
    // In scripts/scratch-security0012.ts. Each section in its own savepoint; everything it does is rolled back inside it.
    await security0012(db, expect, { ownerSub: userId, ownerEmail: OWNER });

    // ── closing: two rights taken back right before 0012 on live (foundation 0.8.2) ──────────────────────────────────
    // In scripts/scratch-closing.ts. Everything it does is rolled back inside it.
    await closing(db, expect, { ownerSub: userId, ownerEmail: OWNER });

    // ── signInRule: who is recognised, who may open an account, and forgetting a leaver's sign-in records (foundation 0.9.0) ─────────────────
    // In scripts/scratch-sign-in.ts. Everything it does is rolled back inside it.
    await signInRule(db, expect, { ownerSub: userId, ownerEmail: OWNER, version: VERSION });

    // ── declareViaRunner: access.ts, sent by the shared runner (Ostiarch phase 1, Task 5) ──────────────────────────
    // In scripts/scratch-declaration.ts, with the Supabase-style defaults still in force. Everything it does is rolled back inside it.
    await declareViaRunner(db, expect);

    // ── integrity: the access-integrity check, before and after the handover (Ostiarch phase 1, Task 6) ────────────────
    // In scripts/scratch-integrity.ts, with the Supabase-style defaults still in force. Everything it does is rolled back inside it.
    await integrity(db, expect);

    // One former guest stays in place while the checks run, as on any database where someone has left.
    await db.query('select foundation.add_former_guest()');
    for (const r of [await checkFoundationDatabase(db, VERSION), await checkFoundationIdentity(db, { userId, email: OWNER }, { appVersion: VERSION })]) {
      report(r);
      ok &&= r.ok;
    }
    // The identity check as live runs it: after 0012 AND the handover, by the master. The master no longer owns the guest
    // list, and since 0012 holds no right to change it through the server's rights. Every line green. (The check above runs
    // while the master still owns the list, so it could not see this.) Then each of the check's three writes to the guest
    // list is run once WITHOUT its step into the list's owner, and only that line goes red: the step is what keeps it green.
    await db.query('savepoint handedover');
    try {
      const none = { foundation: [], palimpath: [], vehiclecomparo: [] };
      for (const s of handoverSql({ schemas: { ...none, foundation: ['foundation'] }, publicObjects: { ...none, foundation: [...PUBLIC_WRAPPERS] }, ledgers: OWNERSHIP.ledgers })) await db.query(s);
      const owner = (await db.query(`select pg_get_userbyid(relowner) as o, pg_get_userbyid(relowner) = current_user as mine from pg_class where oid = 'foundation.members'::regclass`)).rows[0];
      const r = await checkFoundationIdentity(db, { userId, email: OWNER }, { appVersion: VERSION });
      const reds = r.lines.filter((l) => !l.startsWith('✅'));
      expect(`after 0012 and the handover the identity check, run by the master (the guest list is ${owner.o}'s), is green (${r.lines.length} lines, ${reds.length} red${reds.length ? `: ${reds.map((l) => l.slice(0, 140)).join(' | ')}` : ''})`,
        owner.o === 'foundation_owner' && owner.mine === false && r.ok && r.lines.length > 20);
      // A stand-in connection that drops the next step into a role when the statement after it matches `target` (the
      // claims a visitor carries may come in between). Only the check's own statements pass through it.
      const withoutStepBefore = (target: RegExp) => {
        let held: string | null = null;
        const query = async (sql: string, params?: unknown[]) => {
          if (/^set local role /.test(sql)) { held = sql; return { rows: [] }; }
          if (held && !/^select set_config\('request\.jwt\.claims'/.test(sql)) { const h = held; held = null; if (!target.test(sql)) await db.query(h); }
          return db.query(sql, params);
        };
        return new Proxy(db, { get: (t, p) => (p === 'query' ? query : Reflect.get(t, p, t)) }) as typeof db;
      };
      const THREE = [
        { write: /id-fixed-check@example\.com/, line: /a member ID can't be changed/ },
        { write: /public\.leave_guest_list/, line: /leaving works through public\.leave_guest_list/ },
        { write: /'id-check@example\.com'/, line: /a guest added through public\.members gets a member ID/ },
      ];
      for (const t of THREE) {
        const s = await checkFoundationIdentity(withoutStepBefore(t.write), { userId, email: OWNER }, { appVersion: VERSION });
        const sReds = s.lines.filter((l) => !l.startsWith('✅'));
        expect(`sabotage caught: without its step into the owner, only the line "${t.line.source.replace(/\\/g, '')}" goes red (${sReds.length} red: ${sReds.map((l) => l.slice(0, 120)).join(' | ') || 'none'})`,
          sReds.length === 1 && t.line.test(sReds[0]));
      }
      // Names in public that Postgres also uses are never run by the check: it writes each such call with its schema. The two
      // here leave a mark when they run (a sequence: its count outlives a rollback). Then each call is asked without its schema.
      // The checks' other calls are held by test/checks-own-functions.test.ts.
      await db.query("select set_config('search_path', 'public, extensions', true)"); // an app's own: public is on it
      await db.query('create sequence public.scratch_mark');
      await db.query('grant usage on sequence public.scratch_mark to public');
      const mark = `pg_catalog.nextval('public.scratch_mark') > 0`;
      await db.query(`create function public.quote_ident(name) returns text language sql as $f$ select pg_catalog.quote_ident($1::text) where ${mark} $f$`);
      await db.query(`create function public.unnest(text[]) returns setof text language sql as $f$ select u from pg_catalog.unnest($1) u where ${mark} $f$`);
      const marked = async () => { const m = (await db.query('select last_value, is_called from public.scratch_mark')).rows[0]; return m.is_called ? Number(m.last_value) : 0; };
      const beside = await checkFoundationIdentity(db, { userId, email: OWNER }, { appVersion: VERSION });
      const ranOwn = await marked();
      expect(`the identity check is green beside quote_ident and unnest in public, and runs none of them (${ranOwn} time(s))`, beside.ok && ranOwn === 0);
      for (const [name, from, to] of [['quote_ident', /pg_catalog\.quote_ident\((pg_get_userbyid\([\w.]+\))::pg_catalog\.text\)/g, 'quote_ident($1)'], ['unnest', /pg_catalog\.unnest\(/g, 'unnest(']] as const) {
        const before = await marked();
        const bare = new Proxy(db, { get: (t, p) => (p === 'query' ? (sql: string, params?: unknown[]) => db.query(sql.replace(from, to), params) : Reflect.get(t, p, t)) }) as typeof db;
        await checkFoundationIdentity(bare, { userId, email: OWNER }, { appVersion: VERSION });
        expect(`sabotage caught: with ${name} asked without its schema, the one in public runs (${(await marked()) - before} time(s))`, (await marked()) > before);
      }
    } catch (e) {
      expect(`the identity check after 0012 and the handover (${(e as Error).message})`, false);
    } finally { await db.query('rollback to savepoint handedover'); }
    // The identity check can fail: leaving widened to delete EVERY sign-in record must turn it red.
    await db.query('savepoint widened');
    try {
      await db.query(`create or replace function foundation.forget_sign_in() returns trigger language plpgsql security definer set search_path = '' as $f$
        begin if old.left_at is null and new.left_at is not null then delete from auth.users where true; end if; return null; end $f$`);
      const r = await checkFoundationIdentity(db, { userId, email: OWNER }, { appVersion: VERSION });
      expect('the identity check goes red when leaving deletes other people\'s sign-in records', !r.ok && r.lines.some((l) => /❌.*sign-in record/.test(l)));
    } finally { await db.query('rollback to savepoint widened'); }
    // Review I1: the member-ID line must not depend on which row sits first. Rewriting the owner's row moves it to
    // the end of the table, so the former guest added above now sits first.
    await db.query('savepoint roworder');
    try {
      await db.query(`update foundation.members set name = name where email = $1`, [OWNER]);
      const r = await checkFoundationIdentity(db, { userId, email: OWNER }, { appVersion: VERSION });
      const line = r.lines.find((l) => /member ID can't be changed/.test(l)) ?? 'no line';
      expect(`the member-ID check stays green when a former guest sits first (${line.slice(0, 50)})`, /✅/.test(line));
    } catch (e) { expect(`the member-ID check with a former guest first (${(e as Error).message})`, false); }
    finally { await db.query('rollback to savepoint roworder'); }
    // L3 (live, 6 Dec): the oldest current guest is pointed at by another guest's "added by", so the link check
    // refuses first with its own words. The member-ID line must still prove the rule itself.
    await db.query('savepoint pointedat');
    try {
      // The row the check would pick on the old code (in one transaction every created_at is the same).
      const ownerId = (await db.query('select id from foundation.members where left_at is null order by created_at, id limit 1')).rows[0].id;
      // Set when added: who invited someone can't change afterwards.
      await db.query(`insert into foundation.members (email, name, added_by_member, created_at) values ('pointer@scratch-test.example.com', 'Made-up pointer', $1, now() + interval '1 hour')`, [ownerId]);
      const pointed = Number((await db.query('select count(*) as n from foundation.members where added_by_member = $1', [ownerId])).rows[0].n);
      const r = await checkFoundationIdentity(db, { userId, email: OWNER }, { appVersion: VERSION });
      const line = r.lines.find((l) => /member ID can't be changed/.test(l)) ?? 'no line';
      expect(`the member-ID check stays green when the oldest guest is pointed at (${pointed} pointer(s); ${line.slice(0, 50)})`, pointed > 0 && /✅/.test(line));
    } catch (e) { expect(`the member-ID check with the oldest guest pointed at (${(e as Error).message})`, false); }
    finally { await db.query('rollback to savepoint pointedat'); }
    // Review I4 and M-c: two more ways the identity check must go red.
    await db.query('savepoint widelogins');
    try {
      await addMadeUpSignIn(db, 'bystander@scratch-test.example.com');
      await db.query(`create or replace function foundation.forget_sign_in() returns trigger language plpgsql security definer set search_path = '' as $f$
        begin if old.left_at is null and new.left_at is not null then delete from auth.identities i where old.email is not null; end if; return null; end $f$`);
      const r = await checkFoundationIdentity(db, { userId, email: OWNER }, { appVersion: VERSION });
      expect("the identity check goes red when leaving deletes other people's logins (I4)", !r.ok && r.lines.some((l) => /❌.*sign-in record/.test(l)));
    } catch (e) { expect(`the identity check and other people's logins (${(e as Error).message})`, false); }
    finally { await db.query('rollback to savepoint widelogins'); }
    await db.query('savepoint gamerleak');
    try {
      await db.query('grant select on foundation.member_gamer_names to service_role');
      const r = await checkFoundationIdentity(db, { userId, email: OWNER }, { appVersion: VERSION });
      expect('the identity check goes red when the server can read gamer names (M-c)', !r.ok && r.lines.some((l) => /❌.*gamer name/.test(l)));
    } catch (e) { expect(`the identity check and gamer names (${(e as Error).message})`, false); }
    finally { await db.query('rollback to savepoint gamerleak'); }
    // 0.5.0: the new check lines can fail too (M8 checks the no-email rule at its source; M4 tries a member ID change).
    for (const [label, sabotage, line] of [
      ["the identity check goes red when former guests' no-email rule is gone (M8)", 'alter table foundation.members drop constraint former_guest_shape', /❌.*former_guest_shape/],
      ["the identity check goes red when a member ID can be changed (M4)", 'drop trigger members_id_fixed on foundation.members', /❌.*member ID can't be changed/],
    ] as const) {
      await db.query('savepoint sabotage');
      try {
        await db.query(sabotage);
        const r = await checkFoundationIdentity(db, { userId, email: OWNER }, { appVersion: VERSION });
        expect(label, !r.ok && r.lines.some((l) => line.test(l)));
      } catch (e) {
        expect(`${label} (${(e as Error).message})`, false);
      } finally { await db.query('rollback to savepoint sabotage'); }
    }
  } finally {
    await db.query('rollback');
    await db.end();
    console.log('rolled back: the scratch database is unchanged');
  }
  // Final re-review N2: two connections of their own (the transaction above is over), a visitor's write between two reads.
  await isolationOnScratch(expect);
  // security0012 section 4: real waiting on the log's lock mode needs a committed table, so it runs here, on two connections
  // of their own, with a throwaway table it drops before and after.
  await changeLockWaitsOnScratch(expect);
  console.log(ok ? '\nSCRATCH TESTS PASS' : '\nSCRATCH TESTS FAIL');
  process.exitCode = ok ? 0 : 1;
}
main();
