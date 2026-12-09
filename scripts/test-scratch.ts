// The foundation's database tests, on the EMPTY scratch database — the path a future app with its own
// Supabase project takes (spec §6.3 rule 6). Everything happens in ONE transaction that is always rolled
// back, so the scratch database is left exactly as it was. Run: npm run test:scratch
import { readFileSync } from 'node:fs';
import { addMadeUpSignIn, applyFoundationMigrations, handoverSql, openScratch, OWNERSHIP, PUBLIC_WRAPPERS, setupSql, undoSql } from '../src/db/index';
import { rolesRehearsal } from './scratch-roles';
import { addSnapshotWorld, checkFoundationDatabase, checkFoundationIdentity, checkSnapshotCoverage, FOUNDATION_PROBES, snapshot, snapshotCoverage, snapshotDiff, type CheckResult, type Probe } from '../src/checks/index';

const VERSION = JSON.parse(readFileSync('package.json', 'utf8')).version as string;
const OWNER = 'owner@scratch-test.example.com';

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
      await db.query("set local search_path = 'public, extensions'");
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
          await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub, email })]);
          return (await db.query(sql, params)).rows;
        } finally { await db.query('rollback to savepoint v'); }
      };
      const inView = Number((await db.query('select count(*) as n from public.members where id = $1', [before])).rows[0].n);
      const inDir = (await asVisitor(userId, OWNER, 'select id from public.member_directory()')).some((r) => r.id === before);
      const hook = (await db.query('select public.hook_before_user_created($1::jsonb) as v', [JSON.stringify({ user: { email: LEAVER } })])).rows[0].v;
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
    try {
      for (const s of setupSql()) await db.query(s);
      const six = await applyFoundationMigrations(db, { version: VERSION, mode: 'caller' });
      expect(`after db:roles setup, 0006 applies: ${six.applied.join(', ') || 'none'}`, six.applied.join(',') === '0006_signin_chokepoints_and_bridges.sql');
      const again = await applyFoundationMigrations(db, { version: VERSION, mode: 'caller' });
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
    // "Who am I" gives exactly what 0001's body gave, for every kind of visitor: 0001's query, run here verbatim,
    // is the reference.
    await db.query('savepoint whoami');
    try {
      const OLD_BODY = `select lower(trim(i.identity_data ->> 'email')) as e from auth.identities i
        where i.user_id = auth.uid() and i.provider in ('google', 'azure') and coalesce((i.identity_data ->> 'email_verified')::boolean, false)
        order by i.created_at, i.id limit 1`;
      const login = (user: string, provider: string, email: string, verified: boolean) => db.query(
        `insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
         values ($1, $2, $3, $4, now(), now(), now())`,
        [`made-up-${provider}-${verified}-${user}`, user, JSON.stringify({ sub: `made-up-${user}`, email, email_verified: verified }), provider]);
      const unverified = await addMadeUpSignIn(db, 'whoami-unverified@scratch-test.example.com');
      await db.query('update auth.identities set identity_data = identity_data || \'{"email_verified": false}\' where user_id = $1', [unverified]);
      const github = await addMadeUpSignIn(db, 'whoami-github@scratch-test.example.com');
      await db.query("update auth.identities set provider = 'github', provider_id = 'made-up-gh-' || user_id where user_id = $1", [github]);
      const linked = await addMadeUpSignIn(db, ' WhoAmI-Linked@scratch-test.example.com');
      await login(linked, 'azure', 'whoami-second@scratch-test.example.com', true);
      const visitors: [string, string | null][] = [
        ['the owner', userId], ['an unverified login', unverified], ['a provider other than Google or Microsoft', github],
        ['an account with two logins (spacing and capitals in the address)', linked], ['a sign-in with no account', '00000000-0000-4000-8000-0000000000aa'],
        ['no sign-in at all', null],
      ];
      const same: string[] = [], differ: string[] = [];
      let answered = 0;
      for (const [label, sub] of visitors) {
        await db.query('savepoint v');
        try {
          await db.query("select set_config('request.jwt.claims', $1, true)", [sub ? JSON.stringify({ sub, email: OWNER }) : '']);
          const want = ((await db.query(OLD_BODY)).rows[0]?.e ?? null) as string | null;
          // foundation.current_email() is the server's (no visitor may call it); visitors call the public wrapper.
          const e = (await db.query('select foundation.current_email() as e')).rows[0].e;
          await db.query('set local role authenticated');
          const got = { e, p: (await db.query('select public.current_email() as p')).rows[0].p };
          if (want !== null) answered++;
          (got.e === want && got.p === want ? same : differ).push(`${label}: ${want ?? 'nobody'}${got.e === want ? '' : ` → ${got.e}`}`);
        } finally { await db.query('rollback to savepoint v'); }
      }
      expect(`"who am I" answers exactly as before for every kind of visitor (${same.length}/${visitors.length} the same, ${answered} with an address${differ.length ? `; different: ${differ.join('; ')}` : ''})`,
        differ.length === 0 && same.length === visitors.length && answered >= 2);
    } catch (e) {
      expect(`"who am I" answers exactly as before (${(e as Error).message})`, false);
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
      for (const s of handoverSql({ schemas: { ...none, foundation: ['foundation'] }, publicObjects: { ...none, foundation: [...PUBLIC_WRAPPERS] }, ledgers: OWNERSHIP.ledgers }))
        await db.query(s);
      const owners = (await db.query(`select string_agg(distinct pg_get_userbyid(p.proowner), ',') as o from pg_proc p where p.oid = any ($1::regprocedure[])`,
        [[...SIGNIN_FUNCS, 'public.current_email()', 'public.leave_guest_list(uuid)']])).rows[0].o;
      if (owners !== 'foundation_owner') throw new Error(`the handover left them owned by ${owners}`);
      await db.query('savepoint v');
      let me = '';
      try {
        await db.query('set local role authenticated');
        await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, email: OWNER })]);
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
      const map = { schemas: { ...none, foundation: ['foundation'] }, publicObjects: { ...none, foundation: [...PUBLIC_WRAPPERS, 'is_member', 'can_administer'] }, ledgers: OWNERSHIP.ledgers };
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
    // db:roles over the WHOLE ownership map (Task 4 Step 5), with stand-ins for the apps' objects: setup twice,
    // undo before any handover, handover → undo → handover, then what it must leave true, and the runner's
    // database path stepped into palimpath_owner. All in a savepoint rolled back inside.
    await rolesRehearsal(db, expect);

    // Task 6 — the before-and-after behaviour snapshot (design §7, Review Focus 1): the same questions, as every
    // kind of visitor, before and after ownership moves to foundation_owner. Identical answers and effects.
    const PEOPLE = { owner: 'snap-owner@scratch-test.example.com', admin: 'snap-admin@scratch-test.example.com', member: 'snap-member@scratch-test.example.com', stranger: 'snap-stranger@scratch-test.example.com' };
    const handOver = async () => {
      const none = { foundation: [], palimpath: [], vehiclecomparo: [] };
      for (const s of handoverSql({ schemas: { ...none, foundation: ['foundation'] }, publicObjects: { ...none, foundation: [...PUBLIC_WRAPPERS] }, ledgers: OWNERSHIP.ledgers }))
        await db.query(s);
    };
    const answered = (snap: Record<string, unknown>) => Object.values(snap).filter((a) => !(a && typeof a === 'object' && 'error' in (a as object)) && JSON.stringify(a) !== '[]').length;
    const errored = (snap: Record<string, unknown>) => Object.values(snap).filter((a) => a && typeof a === 'object' && 'error' in (a as object)).length;
    // A. GREEN: the real 0006, nothing broken.
    await db.query('savepoint snap_green');
    try {
      await addSnapshotWorld(db, PEOPLE);
      const before = await snapshot(db, FOUNDATION_PROBES, PEOPLE);
      await handOver();
      const after = await snapshot(db, FOUNDATION_PROBES, PEOPLE);
      const diff = snapshotDiff(before, after);
      expect(`the snapshot is identical before and after the handover (${Object.keys(before).length} probes, ${diff.length} differ${diff.length ? `: ${diff.slice(0, 4).join(' | ')}` : ''})`, diff.length === 0 && Object.keys(before).length === Object.keys(after).length);
      // Positive counts: identical emptiness would also pass the diff, so the answers must be seen to have substance.
      expect(`...and the probes saw something (${answered(before)} answered with rows, ${errored(before)} refused of ${Object.keys(before).length})`, answered(before) >= 40 && errored(before) >= 20);
      const q = (n: string) => JSON.stringify(after[n]);
      expect('...each signed-in person is told their own address, and the signed-out are refused', /snap-owner@/.test(q('public.current_email() as owner')) && /snap-stranger@/.test(q('public.current_email() as stranger')) && q('public.current_email() as anon') === '{"error":"42501"}');
      expect('...leaving forgot the leaver\'s own login (and account when nothing else is on it) and no one else\'s, gamer name included', /"gamer_names_left":"0","member_accounts":"1","member_logins":"1","now_former":"1","others_accounts":"3","others_logins":"3"/.test(q("someone leaving, as the guest list owner (their sign-in records and logins go, no one else's)")) && /"admin_accounts":"0","admin_logins":"0","others_accounts":"3","others_logins":"4"/.test(q("someone leaving whose only login is the leaver's: the account goes too, no one else's")));
      expect('...a duplicate gamer name, a blank one and one for a former guest are each refused', ['the same name twice (ignoring capitals and spaces)', 'a blank name', 'not for a former guest'].every((n) => /"error"/.test(q(`the gamer name rules: ${n}`))));
      expect('...a guest added through the guest list is stamped with who added them', /"stamped_by_owner":true/.test(q('a guest added by the server (the stamp)')));
      const cov = await snapshotCoverage(db, FOUNDATION_PROBES);
      const line = await checkSnapshotCoverage(db);
      expect(`every security-definer function is named by a probe (${cov.found.length - cov.uncovered.length}/${cov.found.length}${cov.uncovered.length ? `; not covered: ${cov.uncovered.join(', ')}` : ''}; adopted names not on scratch: ${cov.notFound.join(', ')})`,
        line.ok && cov.found.length >= 10 && cov.uncovered.length === 0);
      // Sabotage of the coverage line itself: drop the probes that name one function → red; look at nothing → red.
      const fewer = FOUNDATION_PROBES.filter((p) => !/add_former_guest/.test(JSON.stringify(p.sql)));
      const gap = await snapshotCoverage(db, fewer);
      expect(`the coverage line goes red when a function has no probe (${gap.uncovered.join(', ') || 'none'})`, gap.uncovered.includes('foundation.add_former_guest'));
      const blind = await snapshotCoverage(db, FOUNDATION_PROBES, { schemas: ['no_such_schema'], publicNames: [] });
      expect(`...and when it sees no function at all (${blind.found.length} found)`, blind.found.length === 0 && !(blind.found.length > 0 && blind.uncovered.length === 0));
    } catch (e) {
      expect(`the snapshot, before and after the handover (${(e as Error).message})`, false);
    } finally { await db.query('rollback to savepoint snap_green'); }
    // B. The six kinds of visitor "who am I" (carried from the pre-handover test): same answers after the handover.
    await db.query('savepoint snap_whoami');
    try {
      await addSnapshotWorld(db, PEOPLE);
      const ownerSub = (await db.query('select id from auth.users where email = $1', [PEOPLE.owner])).rows[0].id as string;
      const login = (user: string, provider: string, email: string, verified: boolean) => db.query(
        `insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
         values ($1, $2, $3, $4, now(), now(), now())`,
        [`made-up-${provider}-${verified}-${user}`, user, JSON.stringify({ sub: `made-up-${user}`, email, email_verified: verified }), provider]);
      const unverified = await addMadeUpSignIn(db, 'whoami-unverified@scratch-test.example.com');
      await db.query('update auth.identities set identity_data = identity_data || \'{"email_verified": false}\' where user_id = $1', [unverified]);
      const github = await addMadeUpSignIn(db, 'whoami-github@scratch-test.example.com');
      await db.query("update auth.identities set provider = 'github', provider_id = 'made-up-gh-' || user_id where user_id = $1", [github]);
      const linked = await addMadeUpSignIn(db, ' WhoAmI-Linked@scratch-test.example.com');
      await login(linked, 'azure', 'whoami-second@scratch-test.example.com', true);
      const kinds: [string, string | null][] = [['owner', ownerSub], ['unverified', unverified], ['github', github], ['two logins, spacing and capitals', linked],
        ['uid with no account', '00000000-0000-4000-8000-0000000000aa'], ['no claims', null]];
      const probes: Probe[] = kinds.flatMap(([label, sub]) => ['foundation.current_email()', 'public.current_email()', 'foundation.is_member()'].map((f): Probe => ({
        name: `${f}, ${label}`, visitor: 'server',
        // The public wrapper is asked as a signed-in visitor; the foundation's own schema as the guest list's owner.
        sql: [`select set_config('request.jwt.claims', '${sub ? JSON.stringify({ sub, email: PEOPLE.owner }) : ''}', true)`,
          f.startsWith('foundation.') ? 'set local role {tableOwner}' : 'set local role authenticated', `select ${f} as r`],
      })));
      const before = await snapshot(db, probes, PEOPLE);
      await handOver();
      const after = await snapshot(db, probes, PEOPLE);
      const diff = snapshotDiff(before, after);
      const withAddress = Object.entries(before).filter(([n, a]) => /current_email/.test(n) && /@/.test(JSON.stringify(a))).length;
      expect(`"who am I" is identical after the handover for all six kinds of visitor (${Object.keys(before).length} probes, ${withAddress} with an address, ${diff.length} differ${diff.length ? `: ${diff.join(' | ')}` : ''})`,
        diff.length === 0 && Object.keys(before).length === 18 && withAddress >= 4);
    } catch (e) {
      expect(`"who am I", six kinds of visitor, before and after (${(e as Error).message})`, false);
    } finally { await db.query('rollback to savepoint snap_whoami'); }
    // C. Sabotage (the anti-goal): without 0006, current_email() reads auth.identities itself. Owned by
    // foundation_owner, row rules and missing rights now apply to it: the diff must name it.
    await db.query('savepoint snap_sab1');
    try {
      await addSnapshotWorld(db, PEOPLE);
      await db.query(`create or replace function foundation.current_email() returns text language sql stable security definer set search_path = '' as $$
        select lower(trim(i.identity_data ->> 'email')) from auth.identities i where i.user_id = auth.uid()
          and i.provider in ('google', 'azure') and coalesce((i.identity_data ->> 'email_verified')::boolean, false) order by i.created_at, i.id limit 1 $$`);
      const before = await snapshot(db, FOUNDATION_PROBES, PEOPLE);
      await handOver();
      const after = await snapshot(db, FOUNDATION_PROBES, PEOPLE);
      const diff = snapshotDiff(before, after);
      expect(`SABOTAGE without 0006, the direct auth.identities read breaks after the handover, and the diff names it (${diff.length} probes: ${diff.slice(0, 2).map((d) => d.slice(0, 70)).join(' | ')})`,
        diff.some((d) => /^foundation\.current_email\(\) as owner/.test(d)) && diff.some((d) => /^public\.current_email\(\) as owner/.test(d)));
    } catch (e) {
      expect(`sabotage: current_email() without 0006 (${(e as Error).message})`, false);
    } finally { await db.query('rollback to savepoint snap_sab1'); }
    // D. Sabotage of a write effect: the owner of the leaving trigger loses its right on the chokepoint.
    await db.query('savepoint snap_sab2');
    try {
      await addSnapshotWorld(db, PEOPLE);
      const before = await snapshot(db, FOUNDATION_PROBES, PEOPLE);
      await handOver();
      await db.query('revoke execute on function foundation_signin.forget_sign_in_records(uuid, text) from foundation_owner');
      const after = await snapshot(db, FOUNDATION_PROBES, PEOPLE);
      const diff = snapshotDiff(before, after);
      expect(`SABOTAGE the leaving trigger's owner loses its right on the chokepoint, and the diff names the leaving probes (${diff.length}: ${diff.slice(0, 2).map((d) => d.slice(0, 60)).join(' | ')})`,
        diff.some((d) => /^someone leaving, as the guest list owner/.test(d)) && diff.some((d) => /^foundation\.leave_guest_list\(admin\) as owner/.test(d)));
    } catch (e) {
      expect(`sabotage: the leaving effect (${(e as Error).message})`, false);
    } finally { await db.query('rollback to savepoint snap_sab2'); }

    // The private guest list (0.4.0): an email is seen only by its owner and by the people who manage the list.
    await db.query('savepoint private');
    try {
      const as = async (sub: string, email: string, sql: string) => {
        await db.query('savepoint v');
        try {
          await db.query('set local role authenticated');
          await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub, email })]);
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
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, email: OWNER })]);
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
        await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: adminUser, email: ADMIN })]);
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

    // One former guest stays in place while the checks run, as on any database where someone has left.
    await db.query('select foundation.add_former_guest()');
    for (const r of [await checkFoundationDatabase(db, VERSION), await checkFoundationIdentity(db, { userId, email: OWNER }, { appVersion: VERSION })]) {
      report(r);
      ok &&= r.ok;
    }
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
  console.log(ok ? '\nSCRATCH TESTS PASS' : '\nSCRATCH TESTS FAIL');
  process.exitCode = ok ? 0 : 1;
}
main();
