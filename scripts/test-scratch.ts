// The foundation's database tests, on the EMPTY scratch database — the path a future app with its own
// Supabase project takes (spec §6.3 rule 6). Everything happens in ONE transaction that is always rolled
// back, so the scratch database is left exactly as it was. Run: npm run test:scratch
import { readFileSync } from 'node:fs';
import { addMadeUpSignIn, applyFoundationMigrations, openScratch } from '../src/db/index';
import { checkFoundationDatabase, checkFoundationIdentity, type CheckResult } from '../src/checks/index';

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
      const rest = await applyFoundationMigrations(db, { version: VERSION, mode: 'caller' });
      first.applied.push(...rest.applied);
      expect(`foundation migrations applied: ${first.applied.join(', ') || 'none'}`, first.applied.length > 0);
      const after = (await db.query('show search_path')).rows[0].search_path;
      expect(`'caller' mode puts the caller's search_path back (${after})`, after === before);
      const again = await applyFoundationMigrations(db, { version: VERSION, mode: 'caller' });
      expect('a second run applies nothing', again.applied.length === 0 && again.already.length === first.applied.length);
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
  } finally {
    await db.query('rollback');
    await db.end();
    console.log('rolled back: the scratch database is unchanged');
  }
  console.log(ok ? '\nSCRATCH TESTS PASS' : '\nSCRATCH TESTS FAIL');
  process.exitCode = ok ? 0 : 1;
}
main();
