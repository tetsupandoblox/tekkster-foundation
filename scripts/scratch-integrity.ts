// Block integrity of the scratch suite (Ostiarch phase 1, Task 6): checkAccessIntegrity against the real tables.
// Green on the database as 0007–0010 leave it, both before the handover (master owns the foundation) and after it
// (foundation_owner owns it and master cannot run verify_change_log, though on Supabase it may still read the tables: the
// check steps in).
// In each stage every fact is broken once, separately, inside its own savepoint, and must turn exactly its own line red:
//   the log chain (a line changed), a second App owner (the one-owner index dropped), an app with no App owner, no
//   platform owner, a role copy that disagrees, an admin copy with no Admin square (Ruling BB), a former guest holding a
//   square, and a capitalised email (Ruling R).
// No red line may name an email. Reads through logins that are not master: one that must step in, one that cannot (one
// red line, no throw), and one subject to row-level security (the security red line, not a false verdict).
// Runs with the Supabase-style default privileges in force. Made-up people only; addresses built at run time.
import type pg from 'pg';
import { checkAccessIntegrity, INTEGRITY_NEEDS } from '../src/checks/access-integrity';
import { readFoundation } from '../src/checks/foundation-read';
import { describeDbError, handoverSql, OWNERSHIP, PUBLIC_WRAPPERS } from '../src/db/index';
import { defaultsInForce } from './scratch-defaults';

type Expect = (label: string, pass: boolean) => void;
type Result = Awaited<ReturnType<typeof checkAccessIntegrity>>;
const at = (who: string) => [who, 'example.invalid'].join('@'); // built at run time: no addresses in files
const cut = (s: string, n = 110) => (s.length <= n ? s : `${s.slice(0, Math.max(s.lastIndexOf(' ', n), 1))}…`);
const reds = (r: Result) => r.lines.filter((l) => l.startsWith('❌'));
const noEmail = (r: Result) => !r.lines.some((l) => l.includes('@'));

// Each broken fact: how to break it (run as the tables' owner), and the one red line it must give.
type Sabotage = { what: string; sql: (ids: { jane: string; john: string }) => string[]; red: RegExp; alsoRed?: RegExp };
const SABOTAGES: Sabotage[] = [
  { what: 'a log line changed after it was written', red: /the log chain is broken at line \d+/,
    sql: () => ['alter table foundation.change_log disable trigger change_log_append_only',
      `update foundation.change_log set detail = '{"changed": true}'::jsonb where id = (select min(id) from foundation.change_log)`] },
  { what: 'a second App owner (the one-owner index dropped)', red: /palimpath has 2 App owners/,
    sql: ({ jane }) => ['drop index foundation.one_app_owner', `insert into foundation.role_assignments (member_id, app, role) values ('${jane}', 'palimpath', 'app_owner')`] },
  { what: 'an app with no App owner', red: /palimpath has 0 App owners/,
    sql: () => [`delete from foundation.role_assignments where app = 'palimpath' and role = 'app_owner'`] },
  { what: 'no platform owner', red: /no platform owner/, alsoRed: /foundation has 0 App owners/,
    sql: () => [`delete from foundation.role_assignments where app = 'foundation' and role = 'app_owner'`] },
  { what: 'a role copy that disagrees with the squares', red: /member [0-9a-f-]{36}: members\.role is "owner" but their foundation role makes it "member"/,
    sql: ({ john }) => ['alter table foundation.members disable trigger members_role_is_a_copy', `update foundation.members set role = 'owner' where id = '${john}'`] },
  { what: 'an admin copy with no Admin square (Ruling BB)', red: /member [0-9a-f-]{36}: members\.role is "admin" but they hold no Admin square in foundation: give them an Admin square in Ostiarch/,
    sql: ({ john }) => ['alter table foundation.members disable trigger members_role_is_a_copy', `update foundation.members set role = 'admin' where id = '${john}'`] },
  { what: 'a former guest holding a square', red: /1 square held by a former guest \(member [0-9a-f-]{36}\)/,
    sql: () => [`insert into foundation.role_assignments (member_id, app, role) values (foundation.add_former_guest(), 'palimpath', 'member')`] },
  { what: 'a capitalised email (Ruling R)', red: /1 active member's email is not lower-case and trimmed \(member [0-9a-f-]{36}\)/,
    sql: () => [`do $d$ declare c text; begin
        for c in select conname from pg_catalog.pg_constraint where conrelid = 'foundation.members'::regclass and contype = 'c' and pg_catalog.pg_get_constraintdef(oid) ilike '%lower%' loop
          execute pg_catalog.format('alter table foundation.members drop constraint %I', c);
        end loop; end $d$`,
      `insert into foundation.members (email, name) values ('${at('Joan.Anderson')}', 'Joan Anderson')`] },
];

// Which path does the check's reading take for this login: as itself ('direct') or stepped into foundation_owner?
const pathTaken = async (db: pg.Client, needs: { tables: string[]; functions?: string[] } = INTEGRITY_NEEDS) => {
  const r = await readFoundation(db, needs, async () => true);
  return r.ok ? r.via : 'not read';
};

// Fix round 1, I2: an app owner's database code runs as <app>_owner. Whatever it can execute in the foundation's reach is
// what an app's own migration could call. The reads (who am I, may I) are theirs; the one write is declare, which refuses
// other apps. Nothing else may be executable: not request_change, not an Ostiarch write, not a leave, not a log write.
const OWNER_ROLES = ['palimpath_owner', 'vehiclecomparo_owner'];
const MAY_RUN = new Set(['foundation.can', 'foundation.can_use', 'foundation.is_member', 'foundation.my_member', 'foundation.current_email', 'foundation.directory', 'foundation.declare', 'public.can', 'public.can_use', 'public.current_email', 'public.my_member']);
async function reachable(db: pg.Client, role: string) {
  // Every function in the foundation's schemas, and every public function that is one of the foundation's doorways.
  const rows = (await db.query(`select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as sig, n.nspname || '.' || p.proname as name,
      has_function_privilege($1, p.oid, 'execute') as can_run
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('foundation', 'foundation_signin') or (n.nspname = 'public' and p.proname = any($2::text[]))
    order by 1`, [role, [...PUBLIC_WRAPPERS]])).rows as { sig: string; name: string; can_run: boolean }[];
  return { checked: rows.length, runs: rows.filter((r) => r.can_run).map((r) => r.sig), outside: rows.filter((r) => r.can_run && !MAY_RUN.has(r.name)).map((r) => r.sig) };
}
async function appOwnersReachNoWrite(db: pg.Client, E: (label: string, pass: unknown) => void, name: string, owner: string | null) {
  for (const role of OWNER_ROLES) {
    const r = await reachable(db, role);
    E(`${name}: ${role} can run only the read doorways and declare, no foundation write (${r.checked} foundation functions checked; it runs ${r.runs.length}: ${cut(r.runs.map((x) => x.replace(/\(.*/, '')).join(', '), 200)}; outside the list: ${r.outside.length ? r.outside.join(', ') : 'none'})`,
      r.checked >= 20 && r.runs.length >= 6 && r.outside.length === 0 && r.runs.some((x) => x.startsWith('foundation.declare(')));
  }
  // Sabotage: grant one write doorway to an app owner; the line must go red and name it.
  await db.query('savepoint grant_write');
  let seen = '', err = '';
  try {
    if (owner) await db.query(`set local role ${owner}`);
    await db.query('grant execute on function public.request_change(text, text, jsonb) to palimpath_owner');
    if (owner) await db.query('reset role');
    seen = (await reachable(db, 'palimpath_owner')).outside.join(', ');
  } catch (e) { err = describeDbError(e); }
  finally { await db.query('rollback to savepoint grant_write'); }
  E(`${name}: granting request_change to palimpath_owner is caught (${err ? `ERROR ${err}` : seen || 'nothing caught'})`, !err && /^public\.request_change\(/.test(seen));
}

async function stage(db: pg.Client, E: (label: string, pass: unknown) => void, name: string, owner: string | null, path: 'direct' | 'stepped-in') {
  const one = async (sql: string) => (await db.query(sql)).rows[0] as Record<string, unknown>;
  const took = await pathTaken(db);
  E(`${name}: the check's reading goes ${path === 'direct' ? 'directly, as this login' : 'through the step into foundation_owner'} (took: ${took})`, took === path);
  const green = await checkAccessIntegrity(db);
  const me = (await one('select current_user as u')).u;
  E(`${name}: checkAccessIntegrity is green (${green.lines.length} lines: ${cut(green.lines.map((l) => l.slice(2)).join('; '), 260)}); still ${me}`,
    green.ok && green.lines.length === 6 && green.lines.every((l) => l.startsWith('✅')) && me === 'postgres');
  const logLine = green.lines.find((l) => /the log chain verifies/.test(l)) ?? '';
  E(`${name}: the log-chain line is green and counted (${logLine.slice(2) || 'no line'})`, /✅ the log chain verifies \(([1-9]\d*) lines?\)/.test(logLine));
  await appOwnersReachNoWrite(db, E, name, owner);
  const ids = { jane: '', john: '' };
  for (const s of SABOTAGES) {
    await db.query('savepoint sabotage');
    let r: Result | undefined, err = '';
    try {
      if (owner) await db.query(`set local role ${owner}`);
      ids.jane = (await one(`insert into foundation.members (email, name) values ('${at('jane.doe')}', 'Jane Doe') returning id`)).id as string;
      ids.john = (await one(`insert into foundation.members (email, name) values ('${at('john.smith')}', 'John Smith') returning id`)).id as string;
      for (const q of s.sql(ids)) await db.query(q);
      if (owner) await db.query('reset role');
      r = await checkAccessIntegrity(db);
    } catch (e) { err = describeDbError(e); }
    finally { await db.query('rollback to savepoint sabotage'); }
    const rr = r ? reds(r) : [];
    const expected = 1 + (s.alsoRed ? 1 : 0);
    E(`${name}: ${s.what} turns its own line red (${err ? `ERROR ${err}` : cut(rr.map((l) => l.slice(2)).join(' | ') || 'nothing red', 200)})`,
      !err && r && !r.ok && rr.length === expected && rr.some((l) => s.red.test(l)) && (!s.alsoRed || rr.some((l) => s.alsoRed!.test(l))) && noEmail(r));
  }
}

export async function integrity(db: pg.Client, expect: Expect): Promise<void> {
  const E = (label: string, pass: unknown) => expect(`integrity: ${label}`, Boolean(pass));
  await db.query('savepoint integrity');
  try {
    const one = async (sql: string) => (await db.query(sql)).rows[0] as Record<string, unknown>;
    const dflt = await defaultsInForce(db, ['postgres']);
    E(`the Supabase-style default privileges are in force for this block (${dflt.found})`, dflt.ok);
    // Two log lines, through the one function that writes the log, so the chain has something to walk.
    for (const k of ['scratch_one', 'scratch_two']) await db.query(`select foundation.log_change($1, 'foundation', null, '{}'::jsonb)`, [k]);
    const lines = Number((await one('select count(*) as n from foundation.change_log')).n);
    E(`the log holds lines to verify (${lines})`, lines >= 2);

    await stage(db, E, 'before the handover', null, 'direct');

    // ── After the handover, as live after L3: foundation_owner owns the tables and verify_change_log; master has no right ──
    const none = { foundation: [], palimpath: [], vehiclecomparo: [] };
    for (const q of handoverSql({ schemas: { ...none, foundation: ['foundation'] }, publicObjects: { ...none, foundation: [...PUBLIC_WRAPPERS] }, ledgers: OWNERSHIP.ledgers })) await db.query(q);
    const rights = await one(`select has_table_privilege('foundation.role_assignments', 'select') as t, has_function_privilege('foundation.verify_change_log()', 'execute') as f`);
    // Master may still read the tables on Supabase (it is a member of pg_read_all_data), but no longer run verify_change_log:
    // the check can't read everything it needs as master, so a green result below means it stepped in (Ruling P).
    E(`after the handover master cannot run verify_change_log (${rights.f}; reads the squares: ${rights.t}): the check must step in to verify the log`, rights.f === false);
    await stage(db, E, 'after the handover', 'foundation_owner', 'stepped-in');

    // ── Logins that are not master ─────────────────────────────────────────────────────────────────────────────
    const asLogin = async (login: string) => {
      await db.query(`set local role ${login}`);
      try { return await checkAccessIntegrity(db); } finally { await db.query('reset role'); }
    };
    await db.query('create role scratch_int_blind nologin');
    await db.query('grant scratch_int_blind to postgres with set true');
    const blind = await asLogin('scratch_int_blind');
    E(`a login that cannot read the tables steps into foundation_owner and the check is green (${blind.lines.length} lines); back to ${(await one('select current_user as u')).u}`,
      blind.ok && blind.lines.length === 6 && (await one('select current_user as u')).u === 'postgres');
    await db.query('savepoint no_step_in');
    let threw = '';
    let refused: Result | undefined;
    try {
      await db.query('revoke foundation_owner from postgres');
      refused = await asLogin('scratch_int_blind');
    } catch (e) { threw = describeDbError(e); }
    await db.query('rollback to savepoint no_step_in');
    E(`a login that cannot step in gets ONE red line and no throw (${threw ? `THREW: ${threw}` : cut((refused?.lines[0] ?? 'no line').slice(2))})`,
      !threw && refused && !refused.ok && refused.lines.length === 1 && /could not read the foundation's access tables/.test(refused.lines[0]));
    // Reads the tables and may run verify_change_log, but row-level security hides every row from it.
    await db.query('create role scratch_int_rls nologin');
    await db.query('grant scratch_int_rls to postgres with set true');
    await db.query('set local role foundation_owner');
    await db.query('grant usage on schema foundation to scratch_int_rls');
    await db.query('grant select on foundation.apps, foundation.role_assignments, foundation.members to scratch_int_rls');
    await db.query('grant execute on function foundation.verify_change_log() to scratch_int_rls');
    await db.query('reset role');
    const rls = await asLogin('scratch_int_rls');
    E(`a login subject to row-level security gets the security red line, not a false verdict (${cut((rls.lines[0] ?? 'no line').slice(2))}; ${rls.lines.length} line)`,
      !rls.ok && rls.lines.length === 1 && /cannot see foundation\.apps \(row-level security\)/.test(rls.lines[0]));
    // A database without 0007: one red line that says what to run.
    await db.query('savepoint no_0007');
    let gone: Result | undefined;
    try {
      await db.query('set local role foundation_owner');
      await db.query('alter table foundation.apps rename to apps_not_yet');
      await db.query('reset role');
      gone = await checkAccessIntegrity(db);
    } catch (e) { E(`a database without foundation.apps (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint no_0007'); }
    E(`a database without foundation.apps gets ONE red line naming it (${cut((gone?.lines[0] ?? 'no line').slice(2))})`,
      gone && !gone.ok && gone.lines.length === 1 && /foundation\.apps/.test(gone.lines[0]));
  } catch (e) {
    E(`(${describeDbError(e)})`, false);
  } finally {
    await db.query('reset role').catch(() => {});
    await db.query('rollback to savepoint integrity');
  }
}
