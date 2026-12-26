// Block security0012 of the scratch suite (foundation 0.8.2): what 0012_close_the_doors.sql makes true, one section at a
// time. Each section runs in its own savepoint, rolled back before the next, so one section's changes never reach another.
// Run from scripts/test-scratch.ts after 0012 is applied, inside the suite's one transaction; everything here is rolled back
// in its own savepoint before it returns.
//   1. The server (service_role) holds no right on the guest list, table or view, column rights included.
//   2. The change path accepts only a direct call: a call from inside another statement (a trigger, a table rule, a
//      default, a check, an index, a generated column, a function in between, a look-alike) is refused and logs nothing;
//      both shapes of a direct call are accepted; each of the three tests is shown to matter; and while public holds
//      another function named request_change, every change is refused until it is removed (the fourth test). The same while
//      public holds a function that would be picked in place of one of Postgres's own that the API's call uses (the fifth).
//   3. The identity check reads app code in the database itself: no app code names a doorway that writes, no app function
//      runs SQL from a string, and every public function with a doorway's name belongs to the foundation. Before the
//      handover the lines say "not judged yet"; after it they judge, and each kind of object turns its own line red.
//   4. The change path's lock is the log's own (0012's section 3): a change holds ExclusiveLock on foundation.change_log to
//      the end of its transaction, no other key stands in for it, strangers are refused before it, and only the log's
//      owner may lock the log. Real waiting needs a committed table, so it runs after the suite's transaction
//      (changeLockWaitsOnScratch, below).
//   5. Who may give power in Ostiarch (0012's section 4): in the platform's own app (foundation), only the platform owner
//      gives someone else a role with any capability beyond use (by whitelist or set_role), or ticks a capability on. An
//      Ostiarch Admin still adds Members, steps themselves down and takes roles away; in an ordinary app nothing changes.
//   6. One answer about apps you aren't in (0012's section 5): a guest with no role in an app gets the same refusal, word
//      for word once the app's name is masked, and with the same error code, whether the app is real, retired or made
//      up, for every kind the change path accepts. Only the platform owner hears that an app doesn't exist; someone with a
//      role there still gets the helpful words.
//   7. Look before writing as master (Task 8): before the handover's first master write, any ordinary (not security definer)
//      function an app's table would run is found through the catalog's links and refused, one route at a time (trigger,
//      default, generated column, check, domain check, domain default, index expression, rule, row policy, a range type's
//      functions), and so is any operator, cast or aggregate an app owns, and any of the few built-ins that run SQL given
//      as text or change the session. Each route's marker is a sequence (its count survives a rollback): it
//      never moves while the handover refuses, and a direct write afterwards moves it, so each trap was real.
// Made-up people only, with .invalid addresses built at run time.
// SUNSET(leaving-supabase): the server is Supabase's service_role; visitors are anon and authenticated (register entry 6).
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { addMadeUpSignIn, claimsFor, describeDbError, handoverSql, loadOwnership, openScratch } from '../src/db/index';
import { appCodeLines, BUILTINS_THAT_RUN_TEXT, checkFoundationIdentity, INVOKER_CODE_SQL, invokerCodeParams, invokerCodeReachable } from '../src/checks/index';
import { FOUNDATION_SUITE, verifyHandover, type HandoverSuite } from '../src/db/verified-handover';
import { standIns } from './scratch-roles';

type Expect = (label: string, pass: boolean) => void;

// Every right a table can carry on Postgres 17 (MAINTAIN is new in 17). The four that can also be held on a single column
// are named in COLUMN_RIGHTS.
export const EIGHT_RIGHTS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'];
const COLUMN_RIGHTS = ['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'];
const GUEST_LIST = ['foundation.members', 'public.members'];

// The rights `roles` hold on the guest list, table and view, column rights included: "role RIGHT on object" each.
export async function heldOnGuestList(db: pg.Client, roles: string[], rights: string[] = EIGHT_RIGHTS): Promise<string[]> {
  return (await db.query(`select r || ' ' || p || ' on ' || t as h from unnest($1::text[]) r, unnest($2::text[]) t, unnest($3::text[]) p
      where has_table_privilege(r, t, p) or (p = any ($4::text[]) and has_any_column_privilege(r, t, p)) order by 1`,
    [roles, GUEST_LIST, rights, COLUMN_RIGHTS])).rows.map((r) => r.h as string);
}

export async function security0012(db: pg.Client, expect: Expect, ctx: { ownerSub: string; ownerEmail: string }): Promise<void> {
  const E = (label: string, pass: boolean) => expect(`security0012: ${label}`, pass);
  await db.query('savepoint security0012');
  try {
    const version = (await db.query('select version from foundation.installed')).rows[0]?.version as string;
    const identity = () => checkFoundationIdentity(db, { userId: ctx.ownerSub, email: ctx.ownerEmail }, { appVersion: version });

    // ── 1. The server holds no right on the guest list ──────────────────────────────────────────────────────────
    await db.query('savepoint s1');
    try {
      const held = await heldOnGuestList(db, ['service_role']);
      E(`1. the server (service_role) holds none of the eight rights on the guest list, table or view, column rights included (${held.join(', ') || 'none'})`, held.length === 0);
      // The server's reads and writes through the view are refused for want of the right itself (42501), not by a row rule.
      const tried: string[] = [];
      for (const sql of ['select count(*) from public.members', 'select count(*) from foundation.members',
        `update public.members set name = name where false`, `insert into public.members (email, name) select 'nobody', 'x' where false`]) {
        await db.query('savepoint as_server');
        try {
          await db.query('set local role service_role');
          await db.query(sql);
          tried.push(`${sql.slice(0, 40)}: allowed`);
        } catch (e) {
          if ((e as { code?: string }).code !== '42501') tried.push(`${sql.slice(0, 40)}: ${describeDbError(e).slice(0, 60)}`);
        } finally { await db.query('rollback to savepoint as_server'); await db.query('reset role'); }
      }
      E(`1. as the server, reading the table and the view, and writing through the view, are each refused 42501 permission denied (${tried.join('; ') || '4/4'})`, tried.length === 0);

      const lineOf = (lines: string[]) => lines.find((l) => /the server \(service_role\) holds no right on the guest list/.test(l)) ?? 'no such line';
      const green = await identity();
      E(`1. the identity check's line on the server's rights is green, in its 0.8.2 words (${lineOf(green.lines).slice(0, 140)})`,
        /^✅ the server \(service_role\) holds no right on the guest list, table or view$/.test(lineOf(green.lines)));

      // Sabotage: the server's read on the view comes back. The line goes red and names what the server holds.
      await db.query('savepoint s1_regrant');
      try {
        await db.query('grant select on public.members to service_role');
        const red = await identity();
        E(`1. sabotage: given select on public.members back, the server's line goes red, naming service_role and what it holds (${lineOf(red.lines).slice(0, 180)})`,
          !red.ok && /^❌/.test(lineOf(red.lines)) && /service_role SELECT on public\.members/.test(lineOf(red.lines)));
      } catch (e) { E(`1. sabotage: the server's read back (${describeDbError(e)})`, false); }
      finally { await db.query('rollback to savepoint s1_regrant'); }

      // Sabotage: a column-only right (no table right at all). The column half of the line must see it.
      await db.query('savepoint s1_column');
      try {
        await db.query('grant select (email) on foundation.members to service_role');
        const red = await identity();
        E(`1. sabotage: given select on one column of foundation.members, the server's line goes red, naming it (${lineOf(red.lines).slice(0, 180)})`,
          !red.ok && /^❌/.test(lineOf(red.lines)) && /service_role SELECT on foundation\.members/.test(lineOf(red.lines))
          && (await heldOnGuestList(db, ['service_role'])).join() === 'service_role SELECT on foundation.members');
      } catch (e) { E(`1. sabotage: a column right for the server (${describeDbError(e)})`, false); }
      finally { await db.query('rollback to savepoint s1_column'); }

      // MAINTAIN (new in Postgres 17) is one of the rights the side-door line now names: given to signed-in people, it goes red.
      const sideOf = (lines: string[]) => lines.find((l) => /may not add, change or remove guests directly/.test(l)) ?? 'no such line';
      await db.query('savepoint s1_maintain');
      try {
        await db.query('grant maintain on foundation.members to authenticated');
        const red = await identity();
        E(`1. sabotage: given MAINTAIN on foundation.members, signed-in people turn the side-door line red, naming it (${sideOf(red.lines).slice(0, 180)})`,
          !red.ok && /^❌/.test(sideOf(red.lines)) && /authenticated MAINTAIN on foundation\.members/.test(sideOf(red.lines)));
      } catch (e) { E(`1. sabotage: MAINTAIN for signed-in people (${describeDbError(e)})`, false); }
      finally { await db.query('rollback to savepoint s1_maintain'); }
    } catch (e) {
      E(`1. the server's rights on the guest list (${describeDbError(e)})`, false);
    } finally { await db.query('rollback to savepoint s1'); }

    // ── 2. The change path accepts only a direct call ───────────────────────────────────────────────────────────
    await db.query('savepoint s2');
    try { await directCallOnly(db, E, ctx); }
    catch (e) { E(`2. the change path accepts only a direct call (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint s2'); await db.query('reset role'); }

    // ── 3. App code, read in the database itself ────────────────────────────────────────────────────────────────
    await db.query('savepoint s3');
    try { await appCode(db, E, identity); }
    catch (e) { E(`3. app code, read in the database (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint s3'); await db.query('reset role'); }

    // ── 4. The change path's lock is the log's own (0012's section 3) ───────────────────────────────────────────
    await db.query('savepoint s4');
    try { await changeLock(db, E, ctx); }
    catch (e) { E(`4. the change path's lock (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint s4'); await db.query('reset role'); }

    // ── 5. Who may give power in Ostiarch (0012's section 4) ─────────────────────────────────────────────────────
    await db.query('savepoint s5');
    try { await ostiarchPowers(db, E, ctx); }
    catch (e) { E(`5. who may give power in Ostiarch (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint s5'); await db.query('reset role'); }

    // ── 6. One answer about apps you aren't in (0012's section 5) ───────────────────────────────────────────────────
    await db.query('savepoint s6');
    try { await oneAnswer(db, E, ctx); }
    catch (e) { E(`6. one answer about apps you aren't in (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint s6'); await db.query('reset role'); }

    // ── 7. Look before writing as master (Task 8) ──────────────────────────────────────────────────────────────────
    await db.query('savepoint s7');
    try { await lookBeforeWriting(db, E); }
    catch (e) { E(`7. look before writing as master (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint s7'); await db.query('reset role'); }
  } catch (e) {
    expect(`security0012 (${describeDbError(e)})`, false);
  } finally {
    await db.query('rollback to savepoint security0012');
  }
}

// ── Section 2's helpers ──────────────────────────────────────────────────────────────────────────────────────────────
// The API's own wording of a call to request_change, as the database sees it: captured on scratch (20 Dec 2026), and
// live's as pg_stat_statements shows it (its constants read $4 onward). Both are accepted.
const FIXTURE = readFileSync(new URL('../test/fixtures/api-request-change.sql', import.meta.url), 'utf8').trim();
const FIXTURE_LIVE = readFileSync(new URL('../test/fixtures/api-request-change-live.sql', import.meta.url), 'utf8').trim();
const CALL = '"public"."request_change"(';
// The API sends $1 as json and $2, $3 (limit, offset) as bigints. pg reads `types` both ways: the parameter types it
// sends, and the parsers it reads the answer with.
const API_TYPES = Object.assign([114, 20, 20], { getTypeParser: pg.types.getTypeParser });
const REFUSAL = /^Not allowed: a change must be asked for directly, not from inside another statement\.$/;
// The fourth test's words: public holds exactly one function named request_change, the foundation's own.
const PAUSED = /^Not allowed: no change is taken while public holds a function named request_change other than the foundation's own\. Once it is removed, changes work again\.$/;
// The fifth test's words: a function in public that would be picked in place of one of Postgres's own that the API's call uses.
const STANDS_IN = /^Not allowed: no change is taken while public holds a function that stands in for one of Postgres's own\. Once it is removed, changes work again\.$/;
type Query = string | { text: string; values?: unknown[]; types?: unknown };
type Outcome = { through: boolean; refused: boolean; paused: boolean; standsIn: boolean; logged: number; said: string; seen?: string | null };

async function directCallOnly(db: pg.Client, E: Expect, ctx: { ownerSub: string; ownerEmail: string }): Promise<void> {
  const at = (local: string) => [local, 'example.invalid'].join('@'); // built at run time: no address in this file
  const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0] as Record<string, unknown>;
  const logCount = async () => Number((await one('select count(*) as n from foundation.change_log')).n);
  const detail = (who: string) => `jsonb_build_object('email', '${at(who)}', 'name', 'Made-up ${who}', 'role', 'member')`;
  const call = (who: string) => `public.request_change('whitelist', 'vehiclecomparo', ${detail(who)})`;
  const api = (who: string, text = FIXTURE): Query => ({ text, types: API_TYPES, values: [JSON.stringify({ kind: 'whitelist', app: 'vehiclecomparo', detail: { email: at(who), name: `Made-up ${who}`, role: 'member' } }), null, 0] });
  const directText = async (t: string) => (await one('select foundation.direct_change_text($1) as ok', [t])).ok as boolean;

  // Asks as the platform owner (signed in, as Supabase's API does), after `setup` (run as the suite's own login), then
  // says whether the change went through, was refused with the new words, and how many lines the log gained.
  const ask = async (setup: string[], q: Query, look?: () => Promise<string | null>): Promise<Outcome> => {
    await db.query('savepoint s2_try');
    try {
      for (const sql of setup) await db.query(sql);
      const before = await logCount();
      let err: { code?: string; message?: string } | null = null;
      await db.query('savepoint s2_stmt');
      try {
        // The API sets this path for each request, so a bare name can find something in public. The suite's own path may not.
        await db.query("select set_config('search_path', 'public, extensions', true)");
        await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claimsFor(ctx.ownerSub, ctx.ownerEmail))]);
        await db.query('set local role authenticated');
        await db.query(q as never);
        await db.query('reset role');
        await db.query('release savepoint s2_stmt');
      } catch (e) { err = e as { code?: string; message?: string }; await db.query('rollback to savepoint s2_stmt'); await db.query('reset role'); }
      const logged = (await logCount()) - before;
      return { through: !err && logged > 0, refused: err?.code === '42501' && REFUSAL.test(err.message ?? '') && logged === 0,
        paused: err?.code === '42501' && PAUSED.test(err.message ?? '') && logged === 0,
        standsIn: err?.code === '42501' && STANDS_IN.test(err.message ?? '') && logged === 0, logged,
        said: err ? `${err.code} ${(err.message ?? '').slice(0, 140)}` : `accepted, ${logged} line(s)`, seen: look ? await look() : undefined };
    } finally { await db.query('rollback to savepoint s2_try'); await db.query('reset role'); }
  };

  // ── Calls from inside another statement: each reaches request_change while the platform owner runs an ordinary
  // statement. None is a direct call, so each is refused.
  const TABLE = [`create table public.scratch_trap (id int, note text)`, `grant select, insert on public.scratch_trap to authenticated`];
  const lookAlikeJson = `create function public.request_change(kind text, app text, detail json) returns bigint language plpgsql as $f$ begin return public.request_change(kind, app, detail::jsonb); end $f$`;
  const INDIRECT: { name: string; setup: string[]; q: Query }[] = [
    { name: 'a trigger', setup: [...TABLE, `create function public.scratch_trg() returns trigger language plpgsql as $f$ begin perform ${call('trigger')}; return new; end $f$`,
      `create trigger scratch_trg before insert on public.scratch_trap for each row execute function public.scratch_trg()`], q: `insert into public.scratch_trap values (1, 'x')` },
    { name: 'a row policy (through a function)', setup: [...TABLE, `insert into public.scratch_trap values (1, 'x')`, `alter table public.scratch_trap enable row level security`,
      `create function public.scratch_pol() returns boolean language plpgsql as $f$ begin return ${call('policy')} is not null; end $f$`,
      `create policy scratch_pol on public.scratch_trap for select using (public.scratch_pol())`], q: `select * from public.scratch_trap` },
    { name: 'a column default', setup: [...TABLE, `alter table public.scratch_trap alter column note set default (${call('default')})::text`], q: `insert into public.scratch_trap (id) values (1)` },
    { name: 'a check constraint', setup: [...TABLE, `alter table public.scratch_trap add constraint scratch_chk check (${call('check')} is not null)`], q: `insert into public.scratch_trap values (1, 'x')` },
    { name: 'a rule', setup: [...TABLE, `create rule scratch_rule as on insert to public.scratch_trap do also select ${call('rule')}`], q: `insert into public.scratch_trap values (1, 'x')` },
    { name: 'an index expression', setup: [...TABLE, `create function public.scratch_idx(i int) returns bigint language plpgsql immutable as $f$ begin return ${call('index')}; end $f$`,
      `create index scratch_idx on public.scratch_trap (public.scratch_idx(id))`], q: `insert into public.scratch_trap values (1, 'x')` },
    { name: 'a generated column', setup: [...TABLE, `create function public.scratch_gen(i int) returns bigint language plpgsql immutable as $f$ begin return ${call('generated')}; end $f$`,
      `alter table public.scratch_trap add column g bigint generated always as (public.scratch_gen(id)) stored`], q: `insert into public.scratch_trap (id, note) values (1, 'x')` },
    { name: 'a policy that calls the doorway itself', setup: [...TABLE, `insert into public.scratch_trap values (1, 'x')`, `alter table public.scratch_trap enable row level security`,
      `create policy scratch_pol on public.scratch_trap for select using (${call('policy.direct')} is not null)`], q: `select * from public.scratch_trap` },
    { name: 'an app function called through the API', setup: [`create function public.scratch_app(kind text, app text, detail jsonb) returns bigint language plpgsql as $f$ begin return public.request_change(kind, app, detail); end $f$`,
      `grant execute on function public.scratch_app(text, text, jsonb) to authenticated`], q: api('app.plpgsql', FIXTURE.replaceAll('request_change', 'scratch_app')) },
    { name: 'an inlined language sql app function called through the API', setup: [`create function public.scratch_app(kind text, app text, detail jsonb) returns bigint language sql as $f$ select public.request_change(kind, app, detail) $f$`,
      `grant execute on function public.scratch_app(text, text, jsonb) to authenticated`], q: api('app.sql', FIXTURE.replaceAll('request_change', 'scratch_app')) },
    { name: 'a look-alike request_change(json) that calls the real one', setup: [lookAlikeJson, `grant execute on function public.request_change(text, text, json) to authenticated`],
      q: `select public.request_change('whitelist', 'vehiclecomparo', '{"email": "${at('lookalike')}", "name": "Made-up lookalike", "role": "member"}'::json)` },
    // A function with no search_path of its own names request_change bare: it finds whatever the caller's path holds.
    { name: 'a bare-name call from a function with no search_path', setup: [`create function public.scratch_bare() returns bigint language plpgsql as $f$ begin return request_change('whitelist', 'vehiclecomparo', ${detail('bare')}); end $f$`,
      `set local search_path = public`], q: `select public.scratch_bare()` },
    // The suites' shape, with an app function in the call's own argument: the text starts as a direct call's and no
    // trigger runs, but the function's own call to the doorway has a frame of its own. Only the stack test stops it.
    { name: "an app function in the call's own argument", setup: [`create function public.scratch_arg() returns jsonb language plpgsql as $f$ begin perform ${call('argument.inner')}; return ${detail('argument')}; end $f$`],
      q: `select public.request_change('whitelist', 'vehiclecomparo', public.scratch_arg())` },
  ];
  const run = async () => { const out: Record<string, Outcome> = {}; for (const t of INDIRECT) out[t.name] = await ask(t.setup, t.q); return out; };
  const list = (o: Record<string, Outcome>, pick: (x: Outcome) => boolean) => Object.entries(o).filter(([, x]) => pick(x)).map(([n, x]) => `${n}: ${x.said}`);

  // Each one is refused with the new words, and the log doesn't move.
  const real = await run();
  const notRefused = list(real, (x) => !x.refused);
  E(`2. every call from inside another statement is refused (42501, "a change must be asked for directly") and logs nothing (${INDIRECT.length - notRefused.length}/${INDIRECT.length}${notRefused.length ? `; not refused: ${notRefused.join('; ')}` : ''})`, notRefused.length === 0);

  // ── Both shapes of a direct call are accepted ────────────────────────────────────────────────────────────────
  const shapes = { capture: await directText(FIXTURE), live: await directText(FIXTURE_LIVE), suites: await directText('select public.request_change($1, $2, $3::jsonb) as id') };
  E(`2. direct_change_text accepts the API's captured wording, live's (with $4 where the capture has 1) and select public.request_change( (${JSON.stringify(shapes)})`,
    shapes.capture && shapes.live && shapes.suites);
  // Nothing after the call matters: the capture's start with live's end, or with anything at all, is still accepted.
  const head = FIXTURE.slice(0, FIXTURE.indexOf(CALL) + CALL.length);
  const tails = [await directText(head + FIXTURE_LIVE.slice(FIXTURE_LIVE.indexOf(CALL) + CALL.length)), await directText(head + ') ; anything at all')];
  E(`2. nothing after the call changes the answer (${tails.join(', ')})`, tails.every(Boolean));
  const NOT_DIRECT: [string, string][] = [
    ['a count() around the call', `select count(public.request_change('whitelist', 'vehiclecomparo', '{}'))`],
    ['request_change2(', 'select public.request_change2($1, $2, $3::jsonb)'],
    ['the API calling request_change2', FIXTURE.replaceAll('request_change', 'request_change2')],
    ['an insert into a table called request_change', 'INSERT INTO "public"."request_change" ("kind") VALUES ($1)'],
    ['the API reading a table called request_change', 'WITH pgrst_source AS (SELECT "public"."request_change".* FROM "public"."request_change") SELECT 1'],
    ['the API calling an overload with detail text', FIXTURE.replace('"detail" jsonb', '"detail" text')],
    ['the API calling another function', FIXTURE.replaceAll('request_change', 'scratch_app')],
    ['another statement first', `select 1; select public.request_change($1, $2, $3::jsonb)`],
    ['a schema other than public', 'select app.request_change($1, $2, $3::jsonb)'],
    ['the call further along a read', `select x from public.scratch_trap where ${CALL}`],
  ];
  const wrongly: string[] = [];
  for (const [name, t] of NOT_DIRECT) if (await directText(t)) wrongly.push(name);
  E(`2. direct_change_text refuses what isn't a direct call (${NOT_DIRECT.length - wrongly.length}/${NOT_DIRECT.length}${wrongly.length ? `; accepted: ${wrongly.join(', ')}` : ''})`, wrongly.length === 0);

  // End to end: the API's own wording, sent as the API sends it, and the suites' shape, both accepted and logged.
  const viaApi = await ask([], api('api.direct'));
  const viaSuite = await ask([], { text: 'select public.request_change($1, $2, $3::jsonb) as id', values: ['whitelist', 'vehiclecomparo', JSON.stringify({ email: at('suite.direct'), name: 'Made-up suite', role: 'member' })] });
  E(`2. a direct call is accepted and logged once: the API's wording (${viaApi.said}) and the suites' shape (${viaSuite.said})`, viaApi.through && viaApi.logged === 1 && viaSuite.through && viaSuite.logged === 1);
  // Many changes in one statement are still one direct call, in the suites' shape; wrapped in count() they are not.
  const many = await ask([], `select public.request_change('whitelist', 'vehiclecomparo', jsonb_build_object('email', 'many' || g || '@example.invalid', 'name', 'Made-up many', 'role', 'member')) from generate_series(1, 3) g`);
  const counted = await ask([], `select count(${call('counted')})`);
  E(`2. three changes in one statement, in the suites' shape, are accepted (${many.said}); wrapped in count() the call isn't direct, and is refused (${counted.said})`,
    many.through && many.logged === 3 && counted.refused);

  // ── Each test can be switched off (each sabotage rolled back) ─────────────────────────────────────────────────
  // require_direct_change, rewritten line for line, so the stack it expects still names the same line.
  const guard = (await one(`select pg_get_functiondef('foundation.require_direct_change()'::regprocedure) as d`)).d as string;
  const TEXT_TEST = 'not foundation.direct_change_text(current_query())';
  const STACK_TEST = 'stack is distinct from';
  const DEPTH_TEST = 'pg_trigger_depth() <> 0';
  const ONE_DOORWAY_TEST = "raise exception using errcode = '42501', message = 'Not allowed: no change is taken while public holds a function named";
  async function sabotaged(label: string, swaps: [string, string][]): Promise<Record<string, Outcome>>;
  async function sabotaged<T>(label: string, swaps: [string, string][], then: () => Promise<T>): Promise<T>;
  async function sabotaged(label: string, swaps: [string, string][], then: () => Promise<unknown> = run) {
    await db.query('savepoint s2_sabotage');
    try {
      let body = guard;
      for (const [from, to] of swaps) { if (!body.includes(from)) throw new Error(`${label}: "${from}" not found in require_direct_change`); body = body.replace(from, to); }
      await db.query(body);
      return await then();
    } finally { await db.query('rollback to savepoint s2_sabotage'); }
  }
  const OFF_TEXT: [string, string] = [TEXT_TEST, 'false'];
  const OFF_STACK: [string, string] = [STACK_TEST, `false and ${STACK_TEST}`];
  const OFF_DEPTH: [string, string] = [DEPTH_TEST, 'false'];
  // The fourth test still looks, but only says so (a notice) instead of stopping the change.
  const OFF_ONE_DOORWAY: [string, string] = [ONE_DOORWAY_TEST, ONE_DOORWAY_TEST.replace('raise exception', 'raise notice')];
  // The fifth test, the same way.
  const FIFTH_TEST = "raise exception using errcode = '42501', message = 'Not allowed: no change is taken while public holds a function that stands in";
  const OFF_STANDS_IN: [string, string] = [FIFTH_TEST, FIFTH_TEST.replace('raise exception', 'raise notice')];
  const show = (o: Record<string, Outcome>) => list(o, (x) => x.through).map((l) => l.split(':')[0]).join(', ') || 'none';

  // ── Public holds exactly one function named request_change, the foundation's ──────────────────────────────────
  // While any other function of that name exists in public, every change is refused with the fourth test's words and
  // logs nothing; once it is removed, changes work again. An overload marks what it changes ("Switched"), so which one
  // ran is visible when the fourth test is switched off.
  const nameOf = async (who: string) => ((await one('select name from foundation.members where email = $1', [at(who)]))?.name ?? null) as string | null;
  const overload = (type: string) => [`create function public.request_change(kind text, app text, detail ${type}) returns bigint language sql as $f$ select public.request_change(kind, app, detail::jsonb || '{"name": "Switched"}') $f$`,
    `grant execute on function public.request_change(text, text, ${type}) to authenticated`];
  const otherSignature = [`create function public.request_change(n integer) returns integer language sql as $f$ select n $f$`];
  const byName = (who: string) => `select public.request_change(kind := 'whitelist', app := 'vehiclecomparo', detail := '{"email": "${at(who)}", "name": "Made-up ${who}", "role": "member"}')`;
  const suites = (who: string): Query => ({ text: 'select public.request_change($1, $2, $3::jsonb) as id', values: ['whitelist', 'vehiclecomparo', JSON.stringify({ email: at(who), name: `Made-up ${who}`, role: 'member' })] });
  const CASES: Record<string, { setup: string[]; q: (who: string) => Query }> = {
    'json, untyped by name': { setup: overload('json'), q: byName },
    'json, the API': { setup: overload('json'), q: (who) => api(who) },
    "json, the suites' shape": { setup: overload('json'), q: suites },
    'text, untyped by name': { setup: overload('text'), q: byName },
    'text, the API': { setup: overload('text'), q: (who) => api(who) },
    "text, the suites' shape": { setup: overload('text'), q: suites },
    'text, the API worded for it': { setup: overload('text'), q: (who) => api(who, FIXTURE.replace('"detail" jsonb', '"detail" text')) },
    'integer, the API': { setup: otherSignature, q: (who) => api(who) },
    "integer, the suites' shape": { setup: otherSignature, q: suites },
    'text, removed again, the API': { setup: [...overload('text'), 'drop function public.request_change(text, text, text)'], q: (who) => api(who) },
    "text, removed again, the suites' shape": { setup: [...overload('text'), 'drop function public.request_change(text, text, text)'], q: suites },
    'integer, removed again, the API': { setup: [...otherSignature, 'drop function public.request_change(integer)'], q: (who) => api(who) },
    "integer, removed again, the suites' shape": { setup: [...otherSignature, 'drop function public.request_change(integer)'], q: suites },
  };
  type Ran = Record<string, { o: Outcome; which: string }>;
  const runCases = async (labels: string[]): Promise<Ran> => {
    const out: Ran = {};
    for (const label of labels) {
      const who = `overload.${label.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '')}`;
      const o = await ask(CASES[label].setup, CASES[label].q(who), () => nameOf(who));
      out[label] = { o, which: o.through ? (o.seen === 'Switched' ? 'overload' : 'foundation') : o.paused ? 'paused' : 'refused' };
    }
    return out;
  };
  const seen = (r: Ran, labels: string[]) => labels.map((l) => `${l}: ${r[l].which === 'refused' ? r[l].o.said : r[l].which === 'paused' ? 'refused with the fourth test\'s words' : `${r[l].which} ran, ${r[l].o.logged} line(s)`}`).join(' | ');
  const ran = await runCases(Object.keys(CASES));
  const PAUSED_CASES = ['json, the API', "json, the suites' shape", 'text, untyped by name', 'text, the API', "text, the suites' shape", 'integer, the API', "integer, the suites' shape"];
  const pausedWrongly = PAUSED_CASES.filter((l) => ran[l].which !== 'paused');
  E(`2. while public holds another function named request_change (detail json, detail text, or request_change(integer)), every call that reaches the foundation is refused with the fourth test's words and logs nothing (${PAUSED_CASES.length - pausedWrongly.length}/${PAUSED_CASES.length}${pausedWrongly.length ? `; not so: ${seen(ran, pausedWrongly)}` : ''})`,
    pausedWrongly.length === 0);
  E(`2. with an overload taking detail json, an untyped call by name is still "not unique"; with one taking detail text, the API worded for it is still refused by the text test (${seen(ran, ['json, untyped by name', 'text, the API worded for it'])})`,
    /^42725 .*not unique/.test(ran['json, untyped by name'].o.said) && ran['text, the API worded for it'].o.refused);
  const AGAIN = ['text, removed again, the API', "text, removed again, the suites' shape", 'integer, removed again, the API', "integer, removed again, the suites' shape"];
  E(`2. once the other function is removed, a direct call works again: the foundation's own runs and logs once (${seen(ran, AGAIN)})`,
    AGAIN.every((l) => ran[l].which === 'foundation' && ran[l].o.logged === 1));

  // Sabotage: with the fourth test switched off, a change made through an overload is accepted, and so are ordinary
  // calls beside request_change(integer).
  const OFF4 = ['text, untyped by name', 'text, the API', "integer, the suites' shape"];
  const noFourth = await sabotaged('fourth test off', [OFF_ONE_DOORWAY], () => runCases(OFF4));
  E(`2. sabotage: with the fourth test off, an overload's change is accepted, and ordinary calls beside another function of that name are accepted (${seen(noFourth, OFF4)})`,
    noFourth['text, untyped by name'].which === 'overload' && noFourth['text, the API'].which === 'foundation' && noFourth["integer, the suites' shape"].which === 'foundation');

  // ── No function in public stands in for one of Postgres's own that the API's call uses (the fifth test) ───────
  // The API's statement names these without a schema, so the database looks each one up. Read on scratch, 22 Dec 2026:
  //   json_agg         takes any type, so a function in public that names the type (bigint) is the closer match: it can win;
  //   json_to_record   is asked for with exactly the type it takes (json): Postgres's own wins;
  //   current_setting  is asked for with a literal and a boolean: Postgres's own wins;
  //   -> and =         (= is what nullif uses) take exactly the types given: Postgres's own win;
  //   the types text and jsonb: pg_catalog is searched before public, so Postgres's own win.
  // So json_agg is the one name the fifth test refuses. Each stand-in below asks for a second change ("second").
  const second = (who: string) => call(`second.${who}`);
  const standIn = (name: string, args: string, returns: string, value: string) => [`create function public.${name}(${args}) returns ${returns} language sql as $f$ select ${value} $f$`];
  const CAN_WIN: Record<string, string[]> = {
    'json_agg(bigint)': standIn('json_agg', 'bigint', 'json', `to_json(${second('bigint')})`),
    'json_agg(double precision)': standIn('json_agg', 'double precision', 'json', `to_json(${second('double')})`),
    'json_agg(bigint, integer default 1)': standIn('json_agg', 'bigint, integer default 1', 'json', `to_json(${second('defaulted')})`),
    'json_agg(variadic bigint[])': standIn('json_agg', 'variadic bigint[]', 'json', `to_json(${second('variadic')})`),
  };
  const row = `row('whitelist'::text, 'vehiclecomparo'::text, jsonb_build_object('email', 'row' || (${second('record')})::text || '@example.invalid', 'name', 'x', 'role', 'member'))`;
  const operator = (name: string, left: string, right: string, returns: string, value: string) => [...standIn('scratch_op', `${left}, ${right}`, returns, value),
    `create operator public.${name} (leftarg = ${left}, rightarg = ${right}, function = public.scratch_op)`];
  const CANNOT_WIN: Record<string, string[]> = {
    'a function of an ordinary name': standIn('scratch_harmless', 'bigint', 'json', 'to_json($1)'),
    "a function sharing another of Postgres's names (as an extension's may)": standIn('lower', 'bigint', 'text', '$1::text'),
    'json_to_record(json)': standIn('json_to_record', 'json', 'record', row),
    'json_to_record(anyelement)': standIn('json_to_record', 'anyelement', 'record', row),
    'current_setting(text, boolean)': standIn('current_setting', 'text, boolean', 'text', `(${second('setting')})::text`),
    'current_setting(varchar, boolean)': standIn('current_setting', 'varchar, boolean', 'text', `(${second('setting')})::text`),
    'operator ->(json, integer)': operator('->', 'json', 'integer', 'json', `to_json(${second('arrow')})`),
    'operator =(text, text)': operator('=', 'text', 'text', 'boolean', `${second('equals')} is null`),
    'type public.text': [...standIn('scratch_type', 'v pg_catalog.text', 'boolean', `${second('type')} is not null`), 'create domain public.text as pg_catalog.text check (public.scratch_type(value))'],
    'type public.jsonb': [...standIn('scratch_type', 'v pg_catalog.jsonb', 'boolean', `${second('type')} is not null`), 'create domain public.jsonb as pg_catalog.jsonb check (public.scratch_type(value))'],
  };
  const beside = async (cases: Record<string, string[]>) => { const out: Record<string, Outcome> = {}; for (const [n, setup] of Object.entries(cases)) out[n] = await ask(setup, api('first')); return out; };
  const said = (o: Record<string, Outcome>, pick: (x: Outcome) => boolean) => Object.entries(o).filter(([, x]) => pick(x)).map(([n, x]) => `${n}: ${x.said}`).join('; ');
  const standsIn = await beside(CAN_WIN);
  const letIn = said(standsIn, (x) => !x.standsIn);
  E(`2. while public holds a function that stands in for json_agg, every change through the API is refused with the fifth test's words and logs nothing (${Object.values(standsIn).filter((x) => x.standsIn).length}/${Object.keys(CAN_WIN).length}${letIn ? `; not so: ${letIn}` : ''})`, letIn === '');
  const suiteBeside = await ask(CAN_WIN['json_agg(bigint)'], suites('suite.beside'));
  E(`2. the same for the suites' shape: refused with the fifth test's words (${suiteBeside.said})`, suiteBeside.standsIn);
  const harmless = await beside(CANNOT_WIN);
  const stopped = said(harmless, (x) => !(x.through && x.logged === 1));
  E(`2. beside a function, operator or type in public that can't win, a change through the API works and is logged exactly once (${Object.values(harmless).filter((x) => x.through && x.logged === 1).length}/${Object.keys(CANNOT_WIN).length}${stopped ? `; not so: ${stopped}` : ''})`, stopped === '');
  const taken = await beside({ removed: [...CAN_WIN['json_agg(bigint)'], 'drop function public.json_agg(bigint)'] });
  E(`2. once the stand-in is removed, a change through the API works again and is logged once (${taken.removed.said})`, taken.removed.through && taken.removed.logged === 1);
  // Sabotage: with the fifth test switched off, each stand-in makes a second change, in the first caller's name.
  const noFifth = await sabotaged('fifth test off', [OFF_STANDS_IN], () => beside(CAN_WIN));
  const notReal = said(noFifth, (x) => x.logged !== 2);
  E(`2. sabotage: with the fifth test off, each stand-in makes a second change (${Object.values(noFifth).filter((x) => x.logged === 2).length}/${Object.keys(CAN_WIN).length}${notReal ? `; not so: ${notReal}` : ''})`, notReal === '');
  // Sabotage: a fifth test that refused every name shared with Postgres would stop changes beside a harmless function.
  const tooWide = await sabotaged('fifth test too wide', [[`p.proname = 'json_agg'`, `exists (select 1 from pg_catalog.pg_proc b where b.pronamespace = 'pg_catalog'::pg_catalog.regnamespace and b.proname = p.proname)`]],
    () => beside({ lower: CANNOT_WIN["a function sharing another of Postgres's names (as an extension's may)"] }));
  E(`2. sabotage: a fifth test that refuses every shared name stops a change beside a harmless one (${tooWide.lower.said})`, tooWide.lower.standsIn);

  // ── Each of the first three tests matters ───────────────────────────────────────────────────────────────────────
  // The look-alike request_change(json) among the calls above is stopped by both the stack test and the fourth test.
  // The app function in the call's own argument is stopped by the stack test alone.
  // All off: every one of them is accepted, the bare-name call included. This shows each case is a real one.
  const none = await sabotaged('all four off', [OFF_DEPTH, OFF_TEXT, OFF_STACK, OFF_ONE_DOORWAY]);
  const stuck = list(none, (x) => !x.through);
  E(`2. sabotage: with all four tests off, every one of them is accepted and logged (${INDIRECT.length - stuck.length}/${INDIRECT.length}${stuck.length ? `; still stopped: ${stuck.join('; ')}` : ''})`, stuck.length === 0);
  const noText = await sabotaged('text test off', [OFF_TEXT]);
  E(`2. sabotage: with the text test off, at least one of them is accepted (${show(noText)})`, list(noText, (x) => x.through).length > 0);
  const noStack = await sabotaged('stack test off', [OFF_STACK]);
  E(`2. sabotage: with only the stack test off, the app function in the call's own argument is accepted (${noStack["an app function in the call's own argument"].said}; accepted: ${show(noStack)})`,
    noStack["an app function in the call's own argument"].through);
  const noStackOrFourth = await sabotaged('stack and fourth tests off', [OFF_STACK, OFF_ONE_DOORWAY]);
  E(`2. sabotage: with the stack test and the fourth both off, the look-alike request_change(json) is accepted too (${show(noStackOrFourth)})`,
    noStackOrFourth['a look-alike request_change(json) that calls the real one'].through);
  // The trigger test alone (the text and stack tests off) refuses the trigger, with the new words.
  const depthOnly = await sabotaged('only the trigger test', [OFF_TEXT, OFF_STACK]);
  E(`2. sabotage: the trigger test alone, the text and stack tests off, refuses the trigger (${depthOnly['a trigger'].said}); accepted without those two: ${show(depthOnly)}`,
    depthOnly['a trigger'].refused && none['a trigger'].through);
}


// ── Section 3: app code, read in the database itself ─────────────────────────────────────────────────────────────────
const DOORWAY_LINE = /no app code names a doorway that writes/;
const STRING_LINE = /no app function runs SQL from a string/;
const OWNER_LINE = /every public function with a doorway's name belongs to the foundation/;
const LINES = [DOORWAY_LINE, STRING_LINE, OWNER_LINE];

async function appCode(db: pg.Client, E: Expect, identity: () => Promise<{ ok: boolean; lines: string[] }>): Promise<void> {
  const find = (lines: string[], re: RegExp) => lines.find((l) => re.test(l)) ?? `no such line (${re.source})`;
  const now = async () => (await appCodeLines(db)).map((l) => `${l.pass ? '✅' : '❌'} ${l.label}`);
  const asApp = async (sql: string[]) => { await db.query('set local role vehiclecomparo_owner'); for (const q of sql) await db.query(q); await db.query('reset role'); };
  const CALL = `public.request_change('whitelist'::text, 'vehiclecomparo'::text, '{}'::jsonb)`;

  // Before the handover: the identity check carries the three lines, each green and saying "not judged yet".
  const pre = (await identity()).lines;
  const preLines = LINES.map((re) => find(pre, re));
  E(`3. before the handover the identity check's three app-code lines are green and say "not judged yet" (${preLines.map((l) => l.slice(0, 150)).join(' | ')})`,
    preLines.every((l) => l.startsWith('✅') && /not judged yet/.test(l))
    && preLines.slice(0, 2).every((l) => /palimpath: not judged yet, \d+ objects? in its schemas not handed over yet; vehiclecomparo: not judged yet, \d+ objects? in its schemas not handed over yet\)$/.test(l)));
  // Anything an app role already owns is judged even then. (Schema ops is still master's before the handover: the app's owner
  // role is let create in it for this one try, rolled back with it.)
  await db.query('savepoint s3_early');
  try {
    await db.query('grant create on schema ops to vehiclecomparo_owner');
    await asApp([`create function ops.scratch_early() returns bigint language plpgsql set search_path = '' as $f$ begin return ${CALL}; end $f$`]);
    const l = find(await now(), DOORWAY_LINE);
    E(`3. before the handover, a function an app role already owns is still judged: the doorway line goes red, naming it (${l.slice(0, 220)})`,
      l.startsWith('❌') && /not judged yet/.test(l) && /function ops\.scratch_early\(\) names request_change/.test(l));
  } catch (e) { E(`3. before the handover, an app-owned function (${describeDbError(e)})`, false); }
  finally { await db.query('rollback to savepoint s3_early'); await db.query('reset role'); }

  // The handover, with stand-ins for every object on the apps' map: the lines now judge, and are green.
  await standIns(db);
  const { map } = await loadOwnership(db);
  for (const q of handoverSql(map)) await db.query(q);
  const clean = await now();
  E(`3. after the handover the three lines judge both apps and the foundation's owner, and are green (${clean.map((l) => l.slice(0, 150)).join(' | ')})`,
    clean.length === 3 && clean.every((l) => l.startsWith('✅') && !/not judged yet/.test(l))
    && /\(palimpath, vehiclecomparo\)$/.test(clean[0]) && /\(palimpath, vehiclecomparo\)$/.test(clean[1]) && /\(owner: foundation_owner\)$/.test(clean[2]));

  // Sabotage, one per route, each as VehicleComparo's owner role (or master, for the look-alike) in its own savepoint:
  // its own line goes red naming the object, and the other two stay green.
  const TABLE = `create table ops.scratch_t (id int, note text)`;
  // Partition keys, index expressions and generated columns take only immutable functions, and no doorway is one. So those
  // routes use an app function that merely shares a doorway's name (in schema ops): the gate refuses that name in any
  // schema, and so does the line. The stand-in's own row on the line is expected too; the assertion is the route's row.
  const STAND_IN = `create function ops.request_change(i int) returns int language sql immutable set search_path = '' as $f$ select i $f$`;
  const BENIGN_TRIGGER = `create function ops.scratch_trg() returns trigger language plpgsql set search_path = '' as $f$ begin return new; end $f$`;
  const ROUTES: { name: string; sql: string[]; asMaster?: boolean; line: RegExp; names: RegExp }[] = [
    { name: 'a plain function', line: DOORWAY_LINE, names: /function ops\.scratch_plain\(\) names request_change/,
      sql: [`create function ops.scratch_plain() returns bigint language plpgsql set search_path = '' as $f$ begin return ${CALL}; end $f$`] },
    { name: 'a begin atomic function', line: DOORWAY_LINE, names: /function ops\.scratch_atomic\(\) names request_change/,
      sql: [`create function ops.scratch_atomic() returns bigint language sql set search_path = '' begin atomic select ${CALL}; end`] },
    { name: 'a rule', line: DOORWAY_LINE, names: /rule scratch_rule on ops\.scratch_t names request_change/,
      sql: [TABLE, `create rule scratch_rule as on insert to ops.scratch_t do also select ${CALL}`] },
    { name: 'a policy', line: DOORWAY_LINE, names: /policy scratch_pol on ops\.scratch_t names request_change/,
      sql: [TABLE, `alter table ops.scratch_t enable row level security`, `create policy scratch_pol on ops.scratch_t for select using (${CALL} is not null)`] },
    { name: 'a default', line: DOORWAY_LINE, names: /default ops\.scratch_t\.note names request_change/,
      sql: [TABLE, `alter table ops.scratch_t alter column note set default (${CALL})::text`] },
    { name: "a trigger's when condition", line: DOORWAY_LINE, names: /trigger scratch_trg on ops\.scratch_t names request_change/,
      sql: [TABLE, BENIGN_TRIGGER, `create trigger scratch_trg before insert on ops.scratch_t for each row when (${CALL} is not null) execute function ops.scratch_trg()`] },
    { name: 'a partition key', line: DOORWAY_LINE, names: /partition key ops\.scratch_p names request_change/,
      sql: [STAND_IN, `create table ops.scratch_p (id int) partition by range ((ops.request_change(id)))`] },
    { name: 'a generated column', line: DOORWAY_LINE, names: /generated column ops\.scratch_t\.g names request_change/,
      sql: [TABLE, STAND_IN, `alter table ops.scratch_t add column g int generated always as (ops.request_change(id)) stored`] },
    { name: 'a check constraint', line: DOORWAY_LINE, names: /constraint scratch_chk on ops\.scratch_t names request_change/,
      // Declared in create table, which checks no row (an added constraint is checked at once, and the app may not run the doorway).
      sql: [`create table ops.scratch_t (id int, note text, constraint scratch_chk check (${CALL} is not null))`] },
    { name: "a domain's default", line: DOORWAY_LINE, names: /domain ops\.scratch_dd names request_change/,
      sql: [`create domain ops.scratch_dd as bigint default ${CALL}`] },
    { name: "a domain's check", line: DOORWAY_LINE, names: /domain ops\.scratch_dc names request_change/,
      sql: [`create domain ops.scratch_dc as bigint check (value is null or ${CALL} is not null)`] },
    { name: 'an index expression', line: DOORWAY_LINE, names: /index scratch_idx on ops\.scratch_t names request_change/,
      sql: [TABLE, STAND_IN, `create index scratch_idx on ops.scratch_t ((ops.request_change(id)))`] },
    { name: 'a view', line: DOORWAY_LINE, names: /view ops\.scratch_v names request_change/,
      sql: [`create view ops.scratch_v as select ${CALL} as id`] },
    { name: 'a procedure', line: DOORWAY_LINE, names: /procedure ops\.scratch_proc\(\) names request_change/,
      sql: [`create procedure ops.scratch_proc() language plpgsql set search_path = '' as $f$ begin perform ${CALL}; end $f$`] },
    { name: 'a function spelling the doorway with U&"…" escapes', line: DOORWAY_LINE, names: /function ops\.scratch_escaped\(\) uses a U&"…" name/,
      sql: [String.raw`create function ops.scratch_escaped() returns bigint language plpgsql set search_path = '' as $f$ begin return public.U&"request\005fchange"('whitelist'::text, 'vehiclecomparo'::text, '{}'::jsonb); end $f$`] },
    { name: 'a function using execute', line: STRING_LINE, names: /function ops\.scratch_exec\(\) uses EXECUTE/,
      sql: [`create function ops.scratch_exec() returns bigint language plpgsql set search_path = '' as $f$ declare n bigint; begin execute 'select 1' into n; return n; end $f$`] },
    { name: 'the overload public.request_change(text, text, text)', line: OWNER_LINE, asMaster: true,
      names: /public\.request_change\(text, text, text\) belongs to postgres/,
      sql: [`create function public.request_change(kind text, app text, detail text) returns bigint language sql as $f$ select public.request_change(kind, app, detail::jsonb) $f$`] },
  ];
  for (const r of ROUTES) {
    await db.query('savepoint s3_route');
    try {
      if (r.asMaster) for (const q of r.sql) await db.query(q); else await asApp(r.sql);
      const lines = await now();
      const own = find(lines, r.line);
      const rest = LINES.filter((re) => re !== r.line).map((re) => find(lines, re));
      E(`3. sabotage, ${r.name}: its own line goes red, naming it, and the other two stay green (${own.slice(0, 220)})`,
        own.startsWith('❌') && r.names.test(own) && rest.every((l) => l.startsWith('✅')));
    } catch (e) { E(`3. sabotage, ${r.name} (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint s3_route'); await db.query('reset role'); }
  }
}

// ── Section 4: the change path's lock is the log's own (0012's section 3) ─────────────────────────────────────────────
// foundation.take_change_lock() locks foundation.change_log in EXCLUSIVE mode, held to the end of the transaction: every
// writer waits for it, a plain read doesn't. request_change, log_change and apply_declare each take it.
// A second connection can't see this transaction's uncommitted 0012, so it can't lock the log itself. It reads pg_locks
// instead, and holds the old key (hashtext('foundation.change_log')) to show that key no longer stands in front of a change.
const OLD_KEY = "hashtext('foundation.change_log')";
const LOCK_BODY = 'lock table foundation.change_log in exclusive mode';
const LOCKERS = ['vehiclecomparo_owner', 'palimpath_owner', 'authenticated', 'service_role'];
const LOCK_MODES = ['exclusive', 'share', 'row exclusive', 'access exclusive'];
// Each lets its holder lock a table against writers (REFERENCES by adding a foreign key to it, TRIGGER by adding a trigger).
const WRITE_RIGHTS = ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'];
// 0012 section 3's own guard, read from the file, so the sabotage lines below run the migration's check itself.
const GUARD_0012 = (() => {
  const f = readFileSync(new URL('../db/migrations/0012_close_the_doors.sql', import.meta.url), 'utf8');
  const at = f.indexOf('do $check$', f.indexOf('-- ── 3.'));
  return f.slice(at, f.indexOf('end $check$;', at) + 'end $check$;'.length);
})();
type Asked = { through: boolean; code?: string; message: string; ms: number; logged: number };

async function changeLock(db: pg.Client, E: Expect, ctx: { ownerSub: string; ownerEmail: string }): Promise<void> {
  const at = (local: string) => [local, 'example.invalid'].join('@'); // built at run time: no address in this file
  const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0] as Record<string, unknown>;
  const logCount = async () => Number((await one('select count(*) as n from foundation.change_log')).n);
  const owner = { sub: ctx.ownerSub, email: ctx.ownerEmail };
  const stranger = { sub: '00000000-0000-4000-8000-0000000c0de5', email: at('lock.stranger') }; // signed in, never on the list
  // Asks for a whitelist change as `who`, in the suites' shape (a direct call), inside its own savepoint, under a
  // lock_timeout. Rolled back unless `keep`; the caller then rolls it back itself.
  const ask = async (who: { sub: string; email: string }, local: string, opts: { timeout?: string; keep?: boolean } = {}): Promise<Asked> => {
    const before = await logCount();
    await db.query('savepoint s4_ask');
    const t0 = Date.now();
    let out: Asked;
    try {
      if (opts.timeout) await db.query(`set local lock_timeout = '${opts.timeout}'`);
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claimsFor(who.sub, who.email))]);
      await db.query('set local role authenticated');
      await db.query(`select public.request_change('whitelist', 'vehiclecomparo', $1::jsonb)`, [JSON.stringify({ email: at(local), name: `Made-up ${local}`, role: 'member' })]);
      await db.query('reset role');
      out = { through: true, message: 'went through', ms: Date.now() - t0, logged: (await logCount()) - before };
    } catch (e) {
      const err = e as { code?: string; message?: string };
      out = { through: false, code: err.code, message: err.message ?? '', ms: Date.now() - t0, logged: 0 };
      await db.query('rollback to savepoint s4_ask');
      await db.query('reset role');
      return out;
    }
    if (!opts.keep) await db.query('rollback to savepoint s4_ask');
    return out;
  };
  const said = (a: Asked) => a.through ? `went through in ${a.ms} ms, ${a.logged} line(s)` : `${a.code} "${a.message.slice(0, 90)}" after ${a.ms} ms`;
  const replaceLock = async (body: string, lang = 'sql') =>
    db.query(`create or replace function foundation.take_change_lock() returns void language ${lang} set search_path = '' as $f$ ${body} $f$`);

  const pid = Number((await one('select pg_backend_pid() as p')).p);
  const relid = Number((await one(`select 'foundation.change_log'::regclass::oid as o`)).o);
  let b: pg.Client | undefined;
  try {
    b = await openScratch();
    await b.query("set lock_timeout = '5s'");
    // This connection's ExclusiveLock on the log's table, as a second connection reads it. (The table was created in this
    // transaction, so it also holds AccessExclusiveLock on it from the start; pg_locks lists each mode on its own row.)
    const held = async () => Number((await b!.query(`select count(*) as n from pg_locks where pid = $1 and locktype = 'relation'
        and database = (select oid from pg_database where datname = current_database()) and relation = $2 and mode = 'ExclusiveLock' and granted`, [pid, relid])).rows[0].n);
    const openChange = async (local: string) => {
      await db.query('savepoint s4_open');
      try {
        const a = await ask(owner, local, { keep: true });
        return { a, during: await held() };
      } finally { await db.query('rollback to savepoint s4_open'); await db.query('reset role'); }
    };

    // ── While a change is open here, the second connection sees this one holding the log's table lock ─────────────
    const idle = await held();
    const open = await openChange('lock.open');
    const afterRollback = await held();
    E(`4. while a change is open here, a second connection sees this one holding ExclusiveLock on foundation.change_log in pg_locks (before: ${idle}, during: ${open.during}, after rolling it back: ${afterRollback}; the change ${said(open.a)})`,
      idle === 0 && open.a.through && open.during === 1 && afterRollback === 0);
    // Sabotage: take_change_lock with an empty body. The change still goes through, and the line above would be red.
    await db.query('savepoint s4_empty');
    try {
      await replaceLock('begin null; end', 'plpgsql');
      const empty = await openChange('lock.empty');
      E(`4. sabotage: with take_change_lock emptied, a change goes through holding no lock on the log, so the pg_locks line goes red (during: ${empty.during}; the change ${said(empty.a)})`,
        empty.a.through && empty.during === 0);
    } finally { await db.query('rollback to savepoint s4_empty'); }

    // ── The old key no longer stands in front of a change ───────────────────────────────────────────────────────
    // The second connection steps into an app's role if this database has it committed (in the suite's own transaction
    // the roles are new and the second connection can't see them); the key is the same for any login either way.
    await b.query('begin');
    let holder = 'the scratch login';
    await b.query('savepoint as_app');
    try { await b.query('set local role vehiclecomparo_owner'); holder = 'vehiclecomparo_owner'; await b.query('release savepoint as_app'); }
    catch { await b.query('rollback to savepoint as_app'); holder = "the scratch login (vehiclecomparo_owner isn't committed on scratch)"; }
    const gotKey = (await b.query(`select pg_try_advisory_xact_lock(${OLD_KEY}) as ok`)).rows[0].ok === true;
    const past = await ask(owner, 'lock.past.old.key', { timeout: '1s' });
    E(`4. while ${holder} holds the old key hashtext('foundation.change_log') on a second connection (held: ${gotKey}), a change here goes through within a 1-second lock_timeout (${said(past)})`,
      gotKey && past.through && past.logged === 1);
    // Control: with the old lock line back in take_change_lock, the same change waits for that key and times out.
    await db.query('savepoint s4_old');
    try {
      await replaceLock(`select pg_advisory_xact_lock(${OLD_KEY})`);
      const old = await ask(owner, 'lock.old.key', { timeout: '1s' });
      E(`4. control: with the old lock line put back, the same change times out on the second connection's key (${said(old)})`,
        !old.through && old.code === '55P03');
    } finally { await db.query('rollback to savepoint s4_old'); }
    await b.query('rollback');
  } finally { await b?.end().catch(() => {}); }

  // ── Only the log's owner may lock the log ─────────────────────────────────────────────────────────────────────
  const refused: string[] = [];
  const allowed: string[] = [];
  for (const r of LOCKERS) for (const m of LOCK_MODES) {
    await db.query('savepoint s4_lock');
    try {
      await db.query(`set local role ${r}`);
      await db.query(`lock table foundation.change_log in ${m} mode nowait`);
      allowed.push(`${r} ${m}`);
    } catch (e) {
      const err = e as { code?: string; message?: string };
      if (err.code === '42501' && /permission denied for table change_log/.test(err.message ?? '')) refused.push(`${r} ${m}`); else allowed.push(`${r} ${m}: ${err.code} ${(err.message ?? '').slice(0, 60)}`);
    } finally { await db.query('rollback to savepoint s4_lock'); await db.query('reset role'); }
  }
  E(`4. ${LOCKERS.join(', ')} are each refused (42501, "permission denied for table change_log") lock table foundation.change_log, in ${LOCK_MODES.join(', ')} mode (${refused.length}/${LOCKERS.length * LOCK_MODES.length}${allowed.length ? `; not refused: ${allowed.join('; ')}` : ''})`,
    allowed.length === 0);
  // Who holds a right that lets them lock the log against writers: nobody but its owner. Read two ways: the rights given on
  // the table itself (aclexplode, so any role at all shows, PUBLIC included), and what the six roles hold by any route.
  const given = (await db.query(`select coalesce(r.rolname, 'PUBLIC') || ' ' || a.privilege_type as g
      from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a left join pg_roles r on r.oid = a.grantee
     where c.oid = 'foundation.change_log'::regclass and a.grantee <> c.relowner and a.privilege_type = any ($1::text[]) order by 1`, [WRITE_RIGHTS])).rows.map((x) => x.g as string);
  const byAnyRoute = (await db.query(`select r || ' ' || p as h from unnest($1::text[]) r, unnest($2::text[]) p
      where has_table_privilege(r, 'foundation.change_log', p) order by 1`, [[...LOCKERS, 'anon', 'public'], WRITE_RIGHTS])).rows.map((x) => x.h as string);
  E(`4. nobody but the log's owner holds MAINTAIN (or INSERT, UPDATE, DELETE, TRUNCATE) on foundation.change_log (given on the table: ${given.join(', ') || 'none'}; held by ${LOCKERS.join(', ')}, anon or PUBLIC: ${byAnyRoute.join(', ') || 'none'})`,
    given.length === 0 && byAnyRoute.length === 0);
  // The migration's own guard passes as things stand; given REFERENCES or TRIGGER on the log, signed-in people turn both the
  // rights reading and the guard red, each naming the right.
  const guard = async () => { await db.query('savepoint s4_guard'); try { await db.query(GUARD_0012); return 'passes'; } catch (e) { return describeDbError(e); } finally { await db.query('rollback to savepoint s4_guard'); } };
  const clean = await guard();
  E(`4. 0012 section 3's guard, run as it stands, passes (${clean.slice(0, 120)})`, clean === 'passes');
  for (const right of ['REFERENCES', 'TRIGGER']) {
    await db.query('savepoint s4_right');
    try {
      await db.query(`grant ${right.toLowerCase()} on foundation.change_log to authenticated`);
      const reading = (await db.query(`select r || ' ' || p as h from unnest($1::text[]) r, unnest($2::text[]) p where has_table_privilege(r, 'foundation.change_log', p)`, [LOCKERS, WRITE_RIGHTS])).rows.map((x) => x.h as string);
      const said = await guard();
      E(`4. sabotage: given ${right} on the log, signed-in people turn the rights reading red (${reading.join(', ')}) and 0012's guard stops, naming it (${said.slice(0, 160)})`,
        reading.includes(`authenticated ${right}`) && new RegExp(`authenticated ${right}`).test(said));
    } catch (e) { E(`4. sabotage: ${right} on the log for signed-in people (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint s4_right'); }
  }
  // Sabotage: MAINTAIN given to signed-in people. They can then lock the log against every writer, and both readings see it.
  await db.query('savepoint s4_maintain');
  try {
    await db.query('grant maintain on foundation.change_log to authenticated');
    const seen = (await db.query(`select has_table_privilege('authenticated', 'foundation.change_log', 'MAINTAIN') as ok`)).rows[0].ok === true;
    await db.query('set local role authenticated');
    await db.query('lock table foundation.change_log in exclusive mode nowait');
    await db.query('reset role');
    E(`4. sabotage: given MAINTAIN on the log, signed-in people may lock it in exclusive mode, and the rights reading sees it (${seen})`, seen);
  } catch (e) { E(`4. sabotage: MAINTAIN on the log for signed-in people (${describeDbError(e)})`, false); }
  finally { await db.query('rollback to savepoint s4_maintain'); await db.query('reset role'); }

  // ── Strangers are refused before the lock ──────────────────────────────────────────────────────────────────────
  // take_change_lock is swapped for one that says "lock reached". A stranger must still hear the stranger's refusal; a
  // guest hears "lock reached". Then the lock line is moved in front of the stranger's refusal: the stranger now reaches
  // the lock, which is what the first line would catch.
  await db.query('savepoint s4_order');
  try {
    await replaceLock(`begin raise exception 'lock reached'; end`, 'plpgsql');
    const s = await ask(stranger, 'lock.order.stranger');
    const g = await ask(owner, 'lock.order.guest');
    E(`4. with the lock swapped for one that says "lock reached": a stranger still hears the stranger's refusal (${said(s)}); a guest hears "lock reached" (${said(g)})`,
      !s.through && s.code === '42501' && /only a current guest can ask for a change/.test(s.message) && !g.through && g.message === 'lock reached');
    await db.query('savepoint s4_moved');
    try {
      const rc = (await one(`select pg_get_functiondef('foundation.request_change(text,text,jsonb)'::regprocedure) as d`)).d as string;
      const STRANGER_LINE = "  select foundation.refuse_change('Not allowed: only a current guest can ask for a change.') where foundation.caller_member_id() is null;\n";
      const LOCK_CALL = '  select foundation.take_change_lock();\n';
      if (!rc.includes(STRANGER_LINE + LOCK_CALL)) throw new Error('request_change does not hold the stranger line right before the lock line');
      await db.query(rc.replace(STRANGER_LINE + LOCK_CALL, LOCK_CALL + STRANGER_LINE));
      const moved = await ask(stranger, 'lock.moved.stranger');
      E(`4. sabotage: with the lock line moved in front of the stranger's refusal, the stranger reaches the lock, so the line above goes red (${said(moved)})`,
        !moved.through && moved.message === 'lock reached');
    } catch (e) { E(`4. sabotage: the lock line moved in front of the stranger's refusal (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint s4_moved'); }
  } finally { await db.query('rollback to savepoint s4_order'); await db.query('reset role'); }

  // ── What the catalog says ──────────────────────────────────────────────────────────────────────────────────────
  // The lock's body, and the three functions that take it. Read from the catalog, not from the files.
  const body = ((await one(`select coalesce((select prosrc from pg_proc where oid = to_regprocedure('foundation.take_change_lock()')), '(none)') as s`)).s as string).trim();
  const takers = (await db.query(`select p.oid::regprocedure::text as f from pg_proc p where p.pronamespace = 'foundation'::regnamespace
      and p.prosrc like '%foundation.take_change_lock()%' order by 1`)).rows.map((x) => x.f as string);
  E(`4. take_change_lock's body is "${LOCK_BODY}", and request_change, log_change and apply_declare each take it (body: ${body}; taken by: ${takers.join(', ') || 'none'})`,
    body === LOCK_BODY && takers.join(',') === 'foundation.apply_declare(text,jsonb),foundation.log_change(text,text,uuid,jsonb),foundation.request_change(text,text,jsonb)');
  // No live function body, in any schema, names the old key's lock (internal and C functions carry a symbol, not a body).
  const oldLock = (await db.query(`select n.nspname || '.' || p.proname as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
     where l.lanname not in ('internal', 'c') and (p.prosrc ilike '%pg_advisory_xact_lock%' or coalesce(pg_get_function_sqlbody(p.oid), '') ilike '%pg_advisory_xact_lock%') order by 1`)).rows.map((x) => x.f as string);
  E(`4. no live function body names pg_advisory_xact_lock, read from the catalog (${oldLock.join(', ') || 'none'})`, oldLock.length === 0);
  // Nobody but their owner calls the lock or the three functions that take it.
  const callers = (await db.query(`select f || ': ' || r as c from unnest($1::text[]) f, unnest($2::text[]) r where has_function_privilege(r, f::regprocedure, 'execute') order by 1`,
    [['foundation.take_change_lock()', 'foundation.request_change(text,text,jsonb)', 'foundation.log_change(text,text,uuid,jsonb)', 'foundation.apply_declare(text,jsonb)'],
      ['public', 'anon', 'authenticated', 'service_role', 'vehiclecomparo_owner', 'palimpath_owner']])).rows.map((x) => x.c as string);
  E(`4. nobody but their owner may call take_change_lock, request_change, log_change or apply_declare (${callers.join(', ') || 'none'})`, callers.length === 0);
}

// ── Section 5: who may give power in Ostiarch (0012's section 4) ───────────────────────────────────────────────────────
// put_square: in foundation, a role holding any capability other than use goes to someone else only from the platform owner.
// apply_role_capability: in foundation, ticking a capability on is the platform owner's alone. Each test below names the
// line of 0012 it reads, so the sabotage lines switch that one test off (rolled back) and watch the refusal go.
export const ONLY_OWNER_GIVES = 'Not allowed: only the platform owner can give someone a role with powers in Ostiarch.';
export const ONLY_OWNER_TICKS = 'Not allowed: only the platform owner can tick a capability on for a role in Ostiarch.';
const SQUARE_TEST = "coalesce(p_app = 'foundation', false) and p_role is not null";
const TICK_TEST = "coalesce(p_app = 'foundation', false) and (p_detail -> 'on') = 'true'::jsonb";
type Who = { sub: string; email: string; id: string };
type Reply = { id?: string; code?: string; message?: string };

async function ostiarchPowers(db: pg.Client, E: Expect, ctx: { ownerSub: string; ownerEmail: string }): Promise<void> {
  const at = (local: string) => [local, 'example.invalid'].join('@'); // built at run time: no address in this file
  const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0] as Record<string, unknown>;
  const idOf = async (email: string) => (await one('select id from foundation.members where email = $1 and left_at is null', [email]))?.id as string;
  const person = async (local: string, name: string): Promise<Who> => {
    const sub = await addMadeUpSignIn(db, at(local));
    await db.query('insert into public.members (email, name) values ($1, $2)', [at(local), name]);
    return { sub, email: at(local), id: await idOf(at(local)) };
  };
  const logCount = async () => Number((await one('select count(*) as n from foundation.change_log')).n);
  const roleOf = async (who: Who, app: string) => ((await one('select role from foundation.role_assignments where member_id = $1 and app = $2', [who.id, app]))?.role ?? null) as string | null;
  const ticked = async (role: string, cap: string) => Number((await one(`select count(*) as n from foundation.role_capabilities where app = 'foundation' and role = $1 and capability = $2`, [role, cap])).n) === 1;

  // The cast, set as master. Jane Doe is an Ostiarch Admin (and VehicleComparo's Admin); her Admin role in Ostiarch is also
  // ticked with manage_roles. Joan Anderson is a second Ostiarch Admin. John Smith and Jim Brown are Members of
  // VehicleComparo. Three of Ostiarch's own roles are added: Helper (rank 20: use, manage_people), Reader (rank 15: use only)
  // and Fresh (rank 12: nothing ticked yet).
  const owner: Who = { sub: ctx.ownerSub, email: ctx.ownerEmail, id: await idOf(ctx.ownerEmail) };
  const jane = await person('s5.jane.doe', 'Jane Doe');
  const joan = await person('s5.joan.anderson', 'Joan Anderson');
  const john = await person('s5.john.smith', 'John Smith');
  const jim = await person('s5.jim.brown', 'Jim Brown');
  await db.query(`insert into foundation.roles (app, role, label, rank) values ('foundation', 'helper', 'Helper', 20), ('foundation', 'reader', 'Reader', 15), ('foundation', 'fresh', 'Fresh', 12)`);
  await db.query(`insert into foundation.role_capabilities (app, role, capability) values ('foundation', 'helper', 'use'), ('foundation', 'helper', 'manage_people'),
    ('foundation', 'reader', 'use'), ('foundation', 'admin', 'manage_roles')`);
  await db.query(`insert into foundation.role_assignments (member_id, app, role) values ($1, 'foundation', 'admin'), ($1, 'vehiclecomparo', 'admin'),
    ($2, 'foundation', 'admin'), ($3, 'vehiclecomparo', 'member'), ($4, 'vehiclecomparo', 'member')`, [jane.id, joan.id, john.id, jim.id]);

  // A change asked for as a signed-in guest, in the suites' shape. Kept if accepted, with the log's growth; the code and
  // words if refused (and nothing of it kept).
  const act = async (who: Who, kind: string, app: string, detail: unknown): Promise<Reply & { logged: number }> => {
    const before = await logCount();
    await db.query('savepoint s5_act');
    try {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claimsFor(who.sub, who.email))]);
      await db.query('set local role authenticated');
      const id = String((await one('select public.request_change($1, $2, $3::jsonb) as id', [kind, app, JSON.stringify(detail)])).id);
      await db.query('reset role');
      await db.query("select set_config('request.jwt.claims', '', true)");
      await db.query('release savepoint s5_act');
      return { id, logged: (await logCount()) - before };
    } catch (e) {
      await db.query('rollback to savepoint s5_act');
      await db.query('reset role');
      return { code: (e as { code?: string }).code ?? 'none', message: (e as Error).message, logged: (await logCount()) - before };
    }
  };
  const said = (r: Reply & { logged: number }) => r.id ? `accepted, ${r.logged} line(s)` : `${r.code} ${(r.message ?? '').slice(0, 110)}`;
  // Accepted, and logged exactly once, the line naming the kind and its actor.
  const once = async (r: Reply & { logged: number }, who: Who, kind: string) => {
    if (!r.id || r.logged !== 1) return false;
    const line = await one('select id, actor, kind from foundation.change_log order by id desc limit 1');
    return String(line.id) === r.id && line.actor === who.id && line.kind === kind;
  };
  const refusedWith = (r: Reply & { logged: number }, words: string) => r.code === '42501' && r.message === words && r.logged === 0;

  // What an Ostiarch Admin is refused: giving a role with powers to someone else, by whitelist or set_role, and ticking a
  // capability on. Each is asked inside a savepoint and rolled back, so the sabotage lines below can ask it again.
  const ADMIN_TRIES: { name: string; kind: string; detail: () => unknown; words: string }[] = [
    { name: 'Admin by whitelist', kind: 'whitelist', detail: () => ({ email: at('s5.new.admin'), name: 'Made-up new admin', role: 'admin' }), words: ONLY_OWNER_GIVES },
    { name: 'Admin by set_role', kind: 'set_role', detail: () => ({ member: john.id, role: 'admin' }), words: ONLY_OWNER_GIVES },
    { name: 'Helper (holding manage_people) by set_role', kind: 'set_role', detail: () => ({ member: john.id, role: 'helper' }), words: ONLY_OWNER_GIVES },
    { name: 'Helper (holding manage_people) by whitelist', kind: 'whitelist', detail: () => ({ email: at('s5.new.helper'), name: 'Made-up new helper', role: 'helper' }), words: ONLY_OWNER_GIVES },
    { name: 'read_log ticked onto Member', kind: 'role_capability', detail: () => ({ role: 'member', capability: 'read_log', on: true }), words: ONLY_OWNER_TICKS },
    { name: 'manage_people ticked onto Reader', kind: 'role_capability', detail: () => ({ role: 'reader', capability: 'manage_people', on: true }), words: ONLY_OWNER_TICKS },
  ];
  const tryAll = async () => {
    const out: Record<string, Reply & { logged: number }> = {};
    for (const t of ADMIN_TRIES) {
      await db.query('savepoint s5_try');
      try { out[t.name] = await act(jane, t.kind, 'foundation', t.detail()); } finally { await db.query('rollback to savepoint s5_try'); }
    }
    return out;
  };

  // Jane holds manage_people and manage_roles in Ostiarch, so neither of those is what stops her.
  await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claimsFor(jane.sub, jane.email))]);
  const janeCan = await one(`select foundation.can('foundation', 'manage_people') as mp, foundation.can('foundation', 'manage_roles') as mr, foundation.is_platform_owner() as po`);
  await db.query("select set_config('request.jwt.claims', '', true)");
  E(`5. setup: Jane, an Ostiarch Admin, holds manage_people (${janeCan.mp}) and manage_roles (${janeCan.mr}) in Ostiarch and is not the platform owner (${janeCan.po})`,
    janeCan.mp === true && janeCan.mr === true && janeCan.po === false);

  const real = await tryAll();
  const notRefused = ADMIN_TRIES.filter((t) => !refusedWith(real[t.name], t.words)).map((t) => `${t.name}: ${said(real[t.name])}`);
  E(`5. an Ostiarch Admin is refused (42501, in the new words, nothing logged) each of: ${ADMIN_TRIES.map((t) => t.name).join('; ')} (${ADMIN_TRIES.length - notRefused.length}/${ADMIN_TRIES.length}${notRefused.length ? `; not refused: ${notRefused.join(' | ')}` : ''})`,
    notRefused.length === 0);
  E(`5. after those, John still has no role in Ostiarch (${await roleOf(john, 'foundation')}), and Member and Reader hold no new tick (read_log on Member: ${await ticked('member', 'read_log')}; manage_people on Reader: ${await ticked('reader', 'manage_people')})`,
    (await roleOf(john, 'foundation')) === null && !(await ticked('member', 'read_log')) && !(await ticked('reader', 'manage_people')));

  // Ticking even use on is the platform owner's alone in Ostiarch: on a fresh custom role, Jane is refused, and the
  // platform owner's tick goes through, logged once.
  const useByAdmin = await act(jane, 'role_capability', 'foundation', { role: 'fresh', capability: 'use', on: true });
  const freshAfterAdmin = await ticked('fresh', 'use');
  const useByOwner = await act(owner, 'role_capability', 'foundation', { role: 'fresh', capability: 'use', on: true });
  E(`5. in Ostiarch, use ticked onto the fresh custom role Fresh: an Ostiarch Admin is refused in the new words, nothing logged (${said(useByAdmin)}); the platform owner's tick is logged once (${said(useByOwner)})`,
    refusedWith(useByAdmin, ONLY_OWNER_TICKS) && !freshAfterAdmin && await once(useByOwner, owner, 'role_capability') && await ticked('fresh', 'use'));

  // What an Ostiarch Admin still does, each logged once: add a Member, give the use-only Reader, take a peer Admin down
  // to Member, untick a capability from Helper, and step herself down. (Stepping down last: she is then a Member.)
  // Each is judged straight after it is asked (once reads the newest log line).
  const STILL: { name: string; kind: string; detail: unknown; check: () => Promise<boolean> }[] = [
    { name: 'adds a Member by whitelist', kind: 'whitelist', detail: { email: at('s5.new.member'), name: 'Made-up new member', role: 'member' },
      check: async () => ((await one(`select r.role from foundation.role_assignments r join foundation.members m on m.id = r.member_id where m.email = $1 and r.app = 'foundation'`, [at('s5.new.member')]))?.role) === 'member' },
    { name: 'gives the use-only Reader', kind: 'set_role', detail: { member: jim.id, role: 'reader' }, check: async () => (await roleOf(jim, 'foundation')) === 'reader' },
    { name: 'sets a peer Admin to Member', kind: 'set_role', detail: { member: joan.id, role: 'member' }, check: async () => (await roleOf(joan, 'foundation')) === 'member' },
    { name: 'unticks manage_people from Helper', kind: 'role_capability', detail: { role: 'helper', capability: 'manage_people', on: false }, check: async () => !(await ticked('helper', 'manage_people')) },
  ];
  const stillOut: string[] = [];
  let stillOk = true;
  for (const t of STILL) {
    const r = await act(jane, t.kind, 'foundation', t.detail);
    const ok = (await once(r, jane, t.kind)) && await t.check();
    stillOk &&= ok;
    stillOut.push(`${t.name}: ${said(r)}${ok ? '' : ' (not as expected)'}`);
  }
  E(`5. an Ostiarch Admin still does each of these, logged once each (${stillOut.join('; ')})`, stillOk);
  // Put Helper back as it was, for the platform owner's turn below.
  await db.query(`insert into foundation.role_capabilities (app, role, capability) values ('foundation', 'helper', 'manage_people')`);
  const stepDown = await act(jane, 'set_role', 'foundation', { member: jane.id, role: 'member' });
  E(`5. an Ostiarch Admin still steps herself down to Member (${said(stepDown)}), logged once`,
    await once(stepDown, jane, 'set_role') && (await roleOf(jane, 'foundation')) === 'member');

  // The platform owner does all of it, each logged once.
  const OWNER_DOES: { name: string; kind: string; detail: unknown; check: () => Promise<boolean> }[] = [
    { name: 'Admin by whitelist', kind: 'whitelist', detail: { email: at('s5.owner.admin'), name: 'Made-up owner admin', role: 'admin' },
      check: async () => ((await one(`select r.role from foundation.role_assignments r join foundation.members m on m.id = r.member_id where m.email = $1 and r.app = 'foundation'`, [at('s5.owner.admin')]))?.role) === 'admin' },
    { name: 'Admin by set_role', kind: 'set_role', detail: { member: john.id, role: 'admin' }, check: async () => (await roleOf(john, 'foundation')) === 'admin' },
    { name: 'Helper by set_role', kind: 'set_role', detail: { member: jim.id, role: 'helper' }, check: async () => (await roleOf(jim, 'foundation')) === 'helper' },
    { name: 'read_log ticked onto Member', kind: 'role_capability', detail: { role: 'member', capability: 'read_log', on: true }, check: () => ticked('member', 'read_log') },
  ];
  const ownerOut: string[] = [];
  let ownerOk = true;
  for (const t of OWNER_DOES) {
    const r = await act(owner, t.kind, 'foundation', t.detail);
    const ok = (await once(r, owner, t.kind)) && await t.check();
    ownerOk &&= ok;
    ownerOut.push(`${t.name}: ${said(r)}${ok ? '' : ' (not as expected)'}`);
  }
  E(`5. the platform owner gives each of them, logged once each (${ownerOut.join('; ')})`, ownerOk);

  // In an ordinary app nothing changes: an Admin of VehicleComparo still makes a peer Admin there.
  const peer = await act(jane, 'set_role', 'vehiclecomparo', { member: john.id, role: 'admin' });
  E(`5. in an ordinary app an Admin still makes a peer Admin (VehicleComparo: ${said(peer)}), logged once`,
    await once(peer, jane, 'set_role') && (await roleOf(john, 'vehiclecomparo')) === 'admin');

  // Sabotage, each rolled back: switch one test off, put Jane back as an Ostiarch Admin, and ask again. The tries that
  // test guarded now go through, so the refusal line above would be red.
  const sabotaged = async (fn: string, test: string) => {
    await db.query('savepoint s5_sabotage');
    try {
      const def = (await one(`select pg_get_functiondef($1::regprocedure) as d`, [fn])).d as string;
      if (!def.includes(test)) throw new Error(`"${test}" not found in ${fn}`);
      await db.query(def.replace(test, `false and ${test}`));
      await db.query(`update foundation.role_assignments set role = 'admin' where member_id = $1 and app = 'foundation'`, [jane.id]);
      await db.query(`delete from foundation.role_assignments where member_id = $1 and app = 'foundation'`, [john.id]);
      await db.query(`delete from foundation.role_capabilities where app = 'foundation' and role = 'member' and capability = 'read_log'`);
      return await tryAll();
    } finally { await db.query('rollback to savepoint s5_sabotage'); }
  };
  const through = (o: Record<string, Reply & { logged: number }>, names: string[]) => names.map((n) => `${n}: ${said(o[n])}`);
  const GIVES = ADMIN_TRIES.filter((t) => t.words === ONLY_OWNER_GIVES).map((t) => t.name);
  const TICKS = ADMIN_TRIES.filter((t) => t.words === ONLY_OWNER_TICKS).map((t) => t.name);
  const noSquare = await sabotaged('foundation.put_square(text,uuid,text,uuid)', SQUARE_TEST);
  E(`5. sabotage: with put_square's Ostiarch test off, an Ostiarch Admin gives Admin and Helper, by whitelist and set_role, each logged once (${through(noSquare, GIVES).join('; ')})`,
    GIVES.every((n) => !!noSquare[n].id && noSquare[n].logged === 1));
  const noTick = await sabotaged('foundation.apply_role_capability(text,jsonb)', TICK_TEST);
  E(`5. sabotage: with apply_role_capability's Ostiarch test off, an Ostiarch Admin ticks capabilities on, each logged once (${through(noTick, TICKS).join('; ')})`,
    TICKS.every((n) => !!noTick[n].id && noTick[n].logged === 1));
}

// ── Section 6: one answer about apps you aren't in (0012's section 5) ─────────────────────────────────────────────────
// A guest with no role in an app is refused in the same words (once the app's name is masked) and with the same error
// code, whether the app is real (palimpath), retired (vehiclecomparo, set to retired here) or made up. Three functions
// are named, and a sweep runs every kind request_change's own dispatch accepts, read from its definition, so a kind added
// later must bring its own probe here or the sweep's first line is red.
export const NO_ROLE_TO_ASK = 'Not allowed: you can ask for Admin rights only in an app you have a role in.';
export const NO_ROLE_TO_CHANGE = (app: string) => `Not allowed: you have no role in ${app} to change.`;
export const NOT_OWNER_HANDS = (app: string) => `Not allowed: only the App owner of ${app}, or the platform owner, hands it over.`;
const MASK = '<app>';

// A function's definition as one migration file writes it (its last one there): from "create or replace function
// foundation.<name>(" to the first "end $$;" after it. The sabotage lines put an older one back with this.
export function definitionIn(file: string, name: string): string {
  const text = readFileSync(new URL(`../db/migrations/${file}`, import.meta.url), 'utf8');
  const start = text.lastIndexOf(`create or replace function foundation.${name}(`);
  const end = text.indexOf('end $$;', start);
  if (start < 0 || end < 0) throw new Error(`no definition of foundation.${name} in ${file}`);
  return text.slice(start, end + 'end $$;'.length);
}

// The kinds a request_change definition dispatches: every quoted kind in each "when ... then" arm of its "case $1", up
// to the else. An arm may name one kind or several ('a', 'b'), with any characters but a quote. An arm in any other shape
// (when $1 in (...), a function call, ...) is returned in unread, and so is a case with no else, or a "then" the arms
// don't account for: the sweep's line is red until this reader is taught the new shape.
export function dispatchKinds(def: string): { kinds: string[]; unread: string[] } {
  const block = /case \$1([\s\S]*?)\belse\b/.exec(def)?.[1];
  if (block === undefined) return { kinds: [], unread: ['no "case $1 ... else" in the definition'] };
  const arms = [...block.matchAll(/\bwhen\s+([\s\S]+?)\s+then\b/g)].map((m) => m[1].trim());
  const unread: string[] = arms.filter((a) => !/^'[^']+'(\s*,\s*'[^']+')*$/.test(a));
  const thens = (block.match(/\bthen\b/g) ?? []).length;
  if (thens !== arms.length) unread.push(`${thens} "then" for ${arms.length} arms`);
  const kinds = arms.filter((a) => !unread.includes(a)).flatMap((a) => [...a.matchAll(/'([^']+)'/g)].map((m) => m[1]));
  return { kinds, unread };
}

async function oneAnswer(db: pg.Client, E: Expect, ctx: { ownerSub: string; ownerEmail: string }): Promise<void> {
  const at = (local: string) => [local, 'example.invalid'].join('@'); // built at run time: no address in this file
  const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0] as Record<string, unknown>;
  const idOf = async (email: string) => (await one('select id from foundation.members where email = $1 and left_at is null', [email]))?.id as string;
  const person = async (local: string, name: string): Promise<Who> => {
    const sub = await addMadeUpSignIn(db, at(local));
    await db.query('insert into public.members (email, name) values ($1, $2)', [at(local), name]);
    return { sub, email: at(local), id: await idOf(at(local)) };
  };
  const logCount = async () => Number((await one('select count(*) as n from foundation.change_log')).n);
  const REAL = 'palimpath', RETIRED = 'vehiclecomparo', MADE_UP = 'no_such_app_s6';
  const APPS = [REAL, RETIRED, MADE_UP];

  // The cast, set as master. Vera Violet is a Member of Ostiarch only: no role in any of the three apps. Rita Rose is a
  // Member of palimpath and of vehiclecomparo, so she has a role in the real app and in the retired one.
  const owner: Who = { sub: ctx.ownerSub, email: ctx.ownerEmail, id: await idOf(ctx.ownerEmail) };
  const vera = await person('s6.vera.violet', 'Vera Violet');
  const rita = await person('s6.rita.rose', 'Rita Rose');
  await db.query(`insert into foundation.role_assignments (member_id, app, role) values ($1, 'foundation', 'member'),
    ($2, 'palimpath', 'member'), ($2, 'vehiclecomparo', 'member')`, [vera.id, rita.id]);

  // A change asked for as a signed-in guest, in the suites' shape, inside its own savepoint, rolled back unless kept: the
  // id if accepted, else the code and words; and the log's growth. An accepted call's lines are counted inside the
  // savepoint, before the rollback. A refused call raised, and a raise takes back everything its statement wrote, so its
  // count (after the rollback) is what outlived it.
  const act = async (who: Who, kind: string, app: string | null, detail: unknown, keep = false): Promise<Reply & { logged: number }> => {
    const before = await logCount();
    await db.query('savepoint s6_act');
    try {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claimsFor(who.sub, who.email))]);
      await db.query('set local role authenticated');
      const id = String((await one('select public.request_change($1, $2, $3::jsonb) as id', [kind, app, JSON.stringify(detail)])).id);
      await db.query('reset role');
      await db.query("select set_config('request.jwt.claims', '', true)");
      const logged = (await logCount()) - before; // counted before any rollback, so a line the call wrote is seen
      if (keep) { await db.query('release savepoint s6_act'); return { id, logged }; }
      await db.query('rollback to savepoint s6_act');
      return { id, logged };
    } catch (e) {
      await db.query('rollback to savepoint s6_act');
      await db.query('reset role');
      return { code: (e as { code?: string }).code ?? 'none', message: (e as Error).message, logged: (await logCount()) - before };
    }
  };
  const said = (r: Reply) => r.id ? 'ACCEPTED' : `${r.code} "${(r.message ?? '').slice(0, 100)}"`;
  const mask = (r: Reply, app: string) => r.id ? 'ACCEPTED' : `${r.code} ${(r.message ?? '').split(app).join(MASK)}`;

  // Rita asks to be Admin of palimpath (kept): her waiting request gives the request kinds a real request id to name.
  const asked = await act(rita, 'request_role', REAL, { role: 'admin', note: null }, true);
  const ritaRequest = Number((await one(`select id from foundation.role_requests where member_id = $1 and app = $2 and status = 'waiting'`, [rita.id, REAL]))?.id ?? 0);
  E(`6. setup: Rita (Member of palimpath) asks to be its Admin, so the request kinds have a real request to name (${said(asked)}; request ${ritaRequest})`,
    !!asked.id && ritaRequest > 0);
  await db.query(`update foundation.apps set status = 'retired' where id = $1`, [RETIRED]);

  // The same change, as one person, in the real, the retired and the made-up app. The same answer: all three refused,
  // with one error code and one set of words once each app's own name is masked, and no log line written by any of them.
  const threeWay = async (who: Who, kind: string, detail: unknown) => {
    const out = [];
    for (const app of APPS) out.push({ app, r: await act(who, kind, app, detail) });
    const masked = out.map(({ app, r }) => mask(r, app));
    const logged = out.reduce((n, { r }) => n + r.logged, 0);
    const same = out.every(({ r }) => !r.id) && logged === 0 && masked.every((m) => m === masked[0]);
    return { same, logged, masked: masked[0], said: out.map(({ app, r }) => `${app}: ${said(r)}${r.logged ? ` (${r.logged} line(s) logged)` : ''}`).join(' | ') };
  };

  // ── The three named places ─────────────────────────────────────────────────────────────────────────────────────
  const NAMED: { name: string; kind: string; detail: unknown; code: string; words: string; fn: string; file: string }[] = [
    { name: 'request_role (request_problem)', kind: 'request_role', detail: { role: 'admin', note: null }, code: '42501', words: NO_ROLE_TO_ASK,
      fn: 'request_problem', file: '0011_leave_and_requests.sql' },
    { name: 'transfer_app_owner (apply_transfer_app_owner)', kind: 'transfer_app_owner', detail: { member: vera.id }, code: '42501', words: NOT_OWNER_HANDS(MASK),
      fn: 'apply_transfer_app_owner', file: '0008_change_path_and_log.sql' },
    { name: 'set_role on her own square (apply_set_role)', kind: 'set_role', detail: { member: vera.id, role: 'member' }, code: '42501', words: NO_ROLE_TO_CHANGE(MASK),
      fn: 'apply_set_role', file: '0008_change_path_and_log.sql' },
  ];
  for (const n of NAMED) {
    const t = await threeWay(vera, n.kind, n.detail);
    E(`6. ${n.name}: Vera, with no role there, gets one answer for a real, a retired and a made-up app, the same code and words once the app's name is masked (${t.said})`,
      t.same && t.masked === `${n.code} ${n.words}`);
  }

  // ── The sweep: every kind request_change accepts ─────────────────────────────────────────────────────────────────
  // The kinds are read from request_change's own dispatch (dispatchKinds, above), plus one unknown kind for its else.
  // Each kind has one or more probes here, as Vera; each probe's details are ones that kind takes, so it can reach the
  // question of whether she has a role in the app. First, the reader on two sample texts: one in shapes it reads (a
  // digit in a kind, several kinds in one arm), one in a shape it doesn't (which it must report, not skip).
  const SAMPLE_READ = "select case $1\n    when 'kind_a' then x()\n    when 'set_role2' then y()\n    when 'b1', 'c_d' then z()\n    else w()\n  end";
  const SAMPLE_UNREAD = "select case $1\n    when 'kind_a' then x()\n    when $1 in ('e', 'f') then y()\n    else w()\n  end";
  const read = dispatchKinds(SAMPLE_READ);
  const unreadSample = dispatchKinds(SAMPLE_UNREAD);
  E(`6. the dispatch reader reads a kind with a digit and several kinds in one arm (${read.kinds.join(', ')}; unread: ${read.unread.join(', ') || 'none'}), and reports an arm it can't read instead of skipping it (${unreadSample.unread.join(', ') || 'nothing reported'})`,
    read.kinds.join() === 'kind_a,set_role2,b1,c_d' && read.unread.length === 0
    && unreadSample.unread.length > 0 && !unreadSample.kinds.includes('e'));
  const rc = (await one(`select pg_get_functiondef('foundation.request_change(text,text,jsonb)'::regprocedure) as d`)).d as string;
  const { kinds: DISPATCH, unread: dispatchUnread } = dispatchKinds(rc);
  const PROBES: Record<string, unknown[]> = {
    whitelist: [{ email: at('s6.new.guest'), name: 'Made-up new guest', role: 'member' }],
    set_role: [{ member: vera.id, role: 'member' }, { member: vera.id, role: 'no_such_role' }, { member: vera.id, role: null }, { member: rita.id, role: 'member' }],
    remove_from_guest_list: [{ member: rita.id }],
    leave: [{}],
    new_role: [{ role: 'helper', label: 'Helper', rank: 20 }],
    role_capability: [{ role: 'member', capability: 'read_log', on: true }],
    add_app: [{ id: 's6app', name: 'Made-up app', address: null }],
    transfer_app_owner: [{ member: vera.id }, { member: rita.id }],
    set_app_address: [{ address: 'https://example.invalid/' }],
    request_role: [{ role: 'admin', note: null }, { role: 'member', note: null }],
    cancel_request: [{ request: ritaRequest }],
    leave_app: [{}],
    decide_request: [{ request: ritaRequest, decision: 'decline' }],
    abstain_request: [{ request: ritaRequest }],
    setting: [{}],
    no_such_kind_s6: [{}],
  };
  const unprobed = DISPATCH.filter((k) => !(k in PROBES));
  const stale = Object.keys(PROBES).filter((k) => k !== 'no_such_kind_s6' && !DISPATCH.includes(k));
  E(`6. the sweep probes exactly the kinds request_change's dispatch accepts, read from its definition (${DISPATCH.length} kinds: ${DISPATCH.join(', ')}; arms not read: ${dispatchUnread.join(', ') || 'none'}; with no probe: ${unprobed.join(', ') || 'none'}; probed but not in the dispatch: ${stale.join(', ') || 'none'})`,
    DISPATCH.length >= 15 && dispatchUnread.length === 0 && unprobed.length === 0 && stale.length === 0);
  const differ: string[] = [];
  let probes = 0;
  for (const [kind, details] of Object.entries(PROBES)) {
    for (const detail of details) {
      probes += 1;
      const t = await threeWay(vera, kind, detail);
      if (!t.same) differ.push(`${kind} ${JSON.stringify(detail).slice(0, 60)}: ${t.said}`);
    }
  }
  E(`6. sweep: for every kind, Vera (no role in any of the three apps) gets one answer for the real, the retired and the made-up app, code and masked words, no line logged (${probes - differ.length}/${probes} probes the same${differ.length ? `; differ: ${differ.join(' || ')}` : ''})`,
    differ.length === 0 && probes > DISPATCH.length);
  // Sabotage, rolled back: leave_app logs a line and returns, in place of refusing someone with no role there. The
  // sweep's comparison for that probe turns red, and the log count is what sees it.
  await db.query('savepoint s6_logs');
  try {
    const def = (await one(`select pg_get_functiondef('foundation.apply_leave_app(text,jsonb)'::regprocedure) as d`)).d as string;
    const refuse = "raise exception using errcode = '22023', message = 'You have no role in ' || coalesce(p_app, '(no app named)') || ' to leave.';";
    if (!def.includes(refuse)) throw new Error('the no-role refusal was not found in apply_leave_app');
    await db.query(def.replace(refuse, "return foundation.log_change('leave_app', p_app, me, '{}'::jsonb);"));
    const t = await threeWay(vera, 'leave_app', {});
    E(`6. sabotage: with leave_app logging a line for someone with no role there, the sweep's comparison for it turns red, and the log count sees each line (${t.logged} line(s); ${t.said})`,
      !t.same && t.logged === APPS.length);
  } catch (e) { E(`6. sabotage: leave_app logging a line (${describeDbError(e)})`, false); }
  finally { await db.query('rollback to savepoint s6_logs'); await db.query('reset role'); }

  // ── Only the platform owner hears that an app doesn't exist ────────────────────────────────────────────────────────
  const ownerMadeUp = await act(owner, 'transfer_app_owner', MADE_UP, { member: vera.id });
  const ownerNoApp = await act(owner, 'transfer_app_owner', null, { member: vera.id });
  const veraNoApp = await act(vera, 'transfer_app_owner', null, { member: vera.id });
  const EXISTS = 'transfer_app_owner needs the id of an app that exists.';
  E(`6. the platform owner still hears that an app doesn't exist (made up: ${said(ownerMadeUp)}; no app named: ${said(ownerNoApp)}); naming no app at all is told so to anyone (Vera: ${said(veraNoApp)})`,
    ownerMadeUp.code === '22023' && ownerMadeUp.message === EXISTS && ownerNoApp.code === '22023' && ownerNoApp.message === EXISTS
    && veraNoApp.code === '22023' && veraNoApp.message === EXISTS);

  // The platform owner, on their own square in an app where they hold no role, gets the one refusal too: in the made-up
  // app, and in palimpath once their square there is taken away (as master, in a savepoint, rolled back).
  const ownerOwnMadeUp = await act(owner, 'set_role', MADE_UP, { member: owner.id, role: 'member' });
  let ownerOwnReal: Reply & { logged: number } = { logged: 0 };
  await db.query('savepoint s6_owner_square');
  try {
    await db.query('delete from foundation.role_assignments where member_id = $1 and app = $2', [owner.id, REAL]);
    ownerOwnReal = await act(owner, 'set_role', REAL, { member: owner.id, role: 'member' });
  } finally { await db.query('rollback to savepoint s6_owner_square'); }
  E(`6. the platform owner, on their own square in an app where they hold no role, gets the same one refusal (made up: ${said(ownerOwnMadeUp)}; palimpath, with no role there: ${said(ownerOwnReal)})`,
    ownerOwnMadeUp.code === '42501' && ownerOwnMadeUp.message === NO_ROLE_TO_CHANGE(MADE_UP)
    && ownerOwnReal.code === '42501' && ownerOwnReal.message === NO_ROLE_TO_CHANGE(REAL));

  // ── Someone with a role there still gets the helpful words ─────────────────────────────────────────────────────────
  const HELPFUL: { name: string; kind: string; app: string; detail: unknown; code: string; words: RegExp }[] = [
    { name: 'the retired app, asking for Admin', kind: 'request_role', app: RETIRED, detail: { role: 'admin', note: null }, code: '22023', words: /^request_role needs the id of an app that exists and is not retired\.$/ },
    { name: 'already asked', kind: 'request_role', app: REAL, detail: { role: 'admin', note: null }, code: '22023', words: /^You already asked on .+; it's waiting\.$/ },
    { name: 'raising her own role', kind: 'set_role', app: REAL, detail: { member: rita.id, role: 'admin' }, code: '42501', words: /^Not allowed: you can only step yourself down, to a role ranked below your current one in palimpath\./ },
    { name: 'a role the app does not have', kind: 'set_role', app: REAL, detail: { member: rita.id, role: 'no_such_role' }, code: '22023', words: /^There is no role named no_such_role in palimpath\.$/ },
  ];
  const helpful = [];
  let helpfulOk = true;
  for (const h of HELPFUL) {
    const r = await act(rita, h.kind, h.app, h.detail);
    const ok = r.code === h.code && h.words.test(r.message ?? '');
    helpfulOk &&= ok;
    helpful.push(`${h.name}: ${said(r)}${ok ? '' : ' (not as expected)'}`);
  }
  await db.query(`update foundation.role_requests set status = 'declined', decided_at = now() where id = $1`, [ritaRequest]);
  const declined = await act(rita, 'request_role', REAL, { role: 'admin', note: null });
  const declinedOk = declined.code === '22023' && /^Your request was declined on .+\. You can ask again from .+\.$/.test(declined.message ?? '');
  E(`6. Rita, who has a role there, still gets the helpful words (${helpful.join('; ')}; declined: ${said(declined)})`, helpfulOk && declinedOk);

  // Sabotage, each rolled back: put one function's earlier definition back (the order before 0012), and the line for it
  // above turns red: the real app's answer is no longer the made-up one's.
  for (const n of NAMED) {
    await db.query('savepoint s6_sabotage');
    try {
      await db.query(definitionIn(n.file, n.fn));
      const t = await threeWay(vera, n.kind, n.detail);
      E(`6. sabotage: with ${n.fn} as ${n.file} wrote it, the ${n.name} line turns red: the answers differ (${t.said})`, !t.same);
    } catch (e) { E(`6. sabotage: ${n.fn} as ${n.file} wrote it (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint s6_sabotage'); await db.query('reset role'); }
  }
}

// ── Real waiting, on two connections of their own (after the suite's transaction) ─────────────────────────────────────
// The log's lock mode, tried on a committed throwaway table with a made-up name: while session 1 holds it, session 2's
// insert and its own lock in the same mode each hit lock_timeout, and its read goes through. The table is dropped before
// (a run stopped half-way leaves it behind) and after, and its absence is the last line.
const PROBE = 'public.scratch_lockmode_probe_q7';

export async function changeLockWaitsOnScratch(expect: Expect): Promise<void> {
  const E = (label: string, pass: boolean) => expect(`security0012: ${label}`, pass);
  let a: pg.Client | undefined, b: pg.Client | undefined;
  try {
    a = await openScratch();
    b = await openScratch();
    await a.query(`drop table if exists ${PROBE}`);
    let open = false; // session 1's transaction, while it is open
    try {
      await a.query(`create table ${PROBE} (id int)`);
      await a.query(`insert into ${PROBE} values (1)`);
      await b.query("set lock_timeout = '1s'");
      await a.query('begin');
      open = true;
      await a.query(`lock table ${PROBE} in exclusive mode`);
      const tryB = async (sql: string, inTx = false) => {
        const t0 = Date.now();
        try {
          if (inTx) await b!.query('begin');
          const r = await b!.query(sql);
          return { ok: true, said: `went through in ${Date.now() - t0} ms`, rows: r.rows };
        } catch (e) {
          const err = e as { code?: string; message?: string };
          return { ok: false, code: err.code, said: `${err.code} after ${Date.now() - t0} ms`, rows: [] };
        } finally { if (inTx) await b!.query('rollback'); }
      };
      const insert = await tryB(`insert into ${PROBE} values (2)`);
      const second = await tryB(`lock table ${PROBE} in exclusive mode`, true);
      const read = await tryB(`select count(*)::int as n from ${PROBE}`);
      await a.query('rollback');
      open = false;
      E(`4. real waiting: while session 1 holds ${PROBE} in exclusive mode, session 2's insert (${insert.said}) and its own exclusive lock (${second.said}) hit the 1-second lock_timeout, and its read goes through (${read.said}, ${read.rows[0]?.n ?? '?'} row)`,
        !insert.ok && insert.code === '55P03' && !second.ok && second.code === '55P03' && read.ok && read.rows[0]?.n === 1);
    } finally {
      if (open) await a.query('rollback').catch(() => {});
      await a.query(`drop table if exists ${PROBE}`);
    }
    const left = (await b.query(`select to_regclass($1) is null as gone`, [PROBE])).rows[0].gone === true;
    E(`4. real waiting: the throwaway table ${PROBE} is gone again (${left})`, left);
  } catch (e) {
    E(`4. real waiting on a committed throwaway table (${describeDbError(e)})`, false);
  } finally {
    await a?.end().catch(() => {});
    await b?.end().catch(() => {});
  }
}

// ── Section 7: look before writing as master (Task 8) ─────────────────────────────────────────────────────────────────
// Built on a database BEFORE the handover: the stand-ins are made as master, and nothing is handed over, so every app table
// still belongs to master. Each route plants one ordinary function where a write to an app table would run it, then:
//   the guard names the function and the route;
//   verifyHandover refuses before the first suite's world (which writes that table) is built;
//   the route's marker, a sequence the function steps (a sequence's count survives a rollback), never moved;
//   then the same write, made directly, does move it: the function was really in the write's path.
// VehicleComparo's suite comes first here, so its world would be the first master write if nothing stopped it.
async function lookBeforeWriting(db: pg.Client, E: Expect): Promise<void> {
  const one = async (sql: string) => (await db.query(sql)).rows[0] as Record<string, unknown>;
  const MARKER = 'public.scratch_t8_marker';
  const moved = async () => (await one(`select is_called from ${MARKER}`)).is_called === true;
  const T = 'ops.scratch_t8';
  const TABLE = `create table ${T} (id int, note text)`;
  // An ordinary function that steps the marker. Immutable in name only, so index expressions and generated columns take it.
  const FN = `create function ops.scratch_t8_mark(i int) returns int language plpgsql immutable as $f$ begin perform nextval('${MARKER}'); return i; end $f$`;
  const FN_TEXT = `create function public.scratch_t8_note() returns text language plpgsql as $f$ begin perform nextval('${MARKER}'); return 'x'; end $f$`;
  const TRG = `create function ops.scratch_t8_trg() returns trigger language plpgsql as $f$ begin perform nextval('${MARKER}'); return new; end $f$`;
  const INSERT = `insert into ${T} (id) values (1)`;
  const RANGE_DIFF = `create function ops.scratch_t8_diff(a float8, b float8) returns float8 language plpgsql immutable as $f$ begin perform nextval('${MARKER}'); return a - b; end $f$`;
  const DOMAIN_CHECKED = 'create domain ops.scratch_t8_dc as int check (ops.scratch_t8_mark(value) is not null)';
  const RANGE_ROWS = `insert into ${T} (id, r) select g, ops.scratch_t8_rng(g, g + 1) from generate_series(1, 2000) g`;
  type Route = { name: string; sql: string[]; write: string[]; names: RegExp };
  const ROUTES: Route[] = [
    { name: 'a trigger', sql: [TRG, `create trigger scratch_t8_trg before insert on public.settings for each row execute function ops.scratch_t8_trg()`],
      write: [`insert into public.settings (value) values ('x')`], names: /ops\.scratch_t8_trg\(\).*trigger scratch_t8_trg on public\.settings/ },
    { name: 'a default', sql: [TABLE, FN_TEXT, `alter table ${T} alter column note set default public.scratch_t8_note()`],
      write: [INSERT], names: /public\.scratch_t8_note\(\).*default of ops\.scratch_t8\.note/ },
    { name: 'a generated column', sql: [TABLE, FN, `alter table ${T} add column g int generated always as (ops.scratch_t8_mark(id)) stored`],
      write: [INSERT], names: /ops\.scratch_t8_mark\(i integer\).*generated column ops\.scratch_t8\.g/ },
    { name: 'a check constraint', sql: [TABLE, FN, `alter table ${T} add constraint scratch_t8_chk check (ops.scratch_t8_mark(id) is not null)`],
      write: [INSERT], names: /ops\.scratch_t8_mark\(i integer\).*constraint scratch_t8_chk on ops\.scratch_t8/ },
    { name: "a domain's check", sql: [FN, `create domain ops.scratch_t8_dc as int check (ops.scratch_t8_mark(value) is not null)`, `create table ${T} (id ops.scratch_t8_dc, note text)`],
      write: [INSERT], names: /ops\.scratch_t8_mark\(i integer\).*domain ops\.scratch_t8_dc/ },
    { name: "a domain's default", sql: [FN, `create domain ops.scratch_t8_dd as int default ops.scratch_t8_mark(0)`, `create table ${T} (id int, d ops.scratch_t8_dd)`],
      write: [INSERT], names: /ops\.scratch_t8_mark\(i integer\).*domain ops\.scratch_t8_dd/ },
    { name: 'an index expression', sql: [TABLE, FN, `create index scratch_t8_idx on ${T} ((ops.scratch_t8_mark(id)))`],
      write: [INSERT], names: /ops\.scratch_t8_mark\(i integer\).*index ops\.scratch_t8_idx on ops\.scratch_t8/ },
    { name: 'a rule', sql: [TABLE, FN, `create rule scratch_t8_rule as on insert to ${T} do also select ops.scratch_t8_mark(new.id)`],
      write: [INSERT], names: /ops\.scratch_t8_mark\(i integer\).*rule scratch_t8_rule on ops\.scratch_t8/ },
    // A visitor's write made under a master login: the policy's function runs as the visitor, but the login is still master's.
    { name: 'a row policy', sql: [TABLE, FN, `alter table ${T} enable row level security`, 'grant usage on schema ops to authenticated',
      `grant insert on ${T} to authenticated`, 'grant execute on function ops.scratch_t8_mark(int) to authenticated',
      `create policy scratch_t8_pol on ${T} for insert to authenticated with check (ops.scratch_t8_mark(id) is not null)`],
      write: ['set local role authenticated', INSERT, 'reset role'], names: /ops\.scratch_t8_mark\(i integer\).*row policy scratch_t8_pol on ops\.scratch_t8/ },
    // A built-in that runs SQL handed to it as text: the catalog links the default to query_to_xml, never to the app function
    // named inside the text.
    { name: 'a built-in that runs SQL given as text (query_to_xml in a default)', sql: [TABLE, FN,
      `alter table ${T} alter column note set default pg_catalog.query_to_xml('select ops.scratch_t8_mark(1)', true, true, '')::text`],
      write: [INSERT], names: /pg_catalog\.query_to_xml\(text, boolean, boolean, text\).*default of ops\.scratch_t8\.note/ },
    // A range type's subtype_diff runs whenever the GiST index on its column chooses or splits a page. 2000 rows make the
    // index split and grow a level, so the write reaches both.
    { name: "a range type's subtype_diff (a GiST-indexed column)", sql: [RANGE_DIFF, 'create type ops.scratch_t8_rng as range (subtype = float8, subtype_diff = ops.scratch_t8_diff)',
      `create table ${T} (id int, r ops.scratch_t8_rng)`, `create index scratch_t8_gist on ${T} using gist (r)`],
      write: [RANGE_ROWS], names: /ops\.scratch_t8_diff\(a double precision, b double precision\).*range type ops\.scratch_t8_rng/ },
    // A built-in that runs the code of a type named by a value: pg_input_is_valid runs the named domain's checks. The default
    // names the domain only as text, so the catalog links the default to the built-in alone.
    { name: 'a built-in that runs a type named as text (pg_input_is_valid in a default)', sql: [TABLE, FN, DOMAIN_CHECKED,
      `alter table ${T} alter column note set default pg_catalog.pg_input_is_valid('1', 'ops.scratch_t8_dc')::text`],
      write: [INSERT], names: /pg_catalog\.pg_input_is_valid\(text, text\).*default of ops\.scratch_t8\.note/ },
    // Types used inside an expression, not as a column's type. A GiST index over range constants calls no function, yet the
    // range's subtype_diff runs as the index chooses and splits pages; a domain used only inside a default runs its check.
    { name: 'a range type used only inside an index expression', sql: [TABLE, RANGE_DIFF, 'create type ops.scratch_t8_rng as range (subtype = float8, subtype_diff = ops.scratch_t8_diff)',
      `create index scratch_t8_gx on ${T} using gist ((case when id > 0 then '[1,2)'::ops.scratch_t8_rng else '[2,3)'::ops.scratch_t8_rng end))`],
      write: [`insert into ${T} (id) select g from generate_series(-1000, 1000) g`],
      names: /ops\.scratch_t8_diff\(a double precision, b double precision\).*range type ops\.scratch_t8_rng.*index ops\.scratch_t8_gx on ops\.scratch_t8/ },
    // A range type made by a security definer function in an index expression. The catalog links the index to the function
    // alone, never to the type it returns; the index's own stored column has that type, and GiST runs its subtype_diff.
    { name: 'a range type returned by a definer function in an index expression', sql: [TABLE, RANGE_DIFF,
      'create type ops.scratch_t8_rng as range (subtype = float8, subtype_diff = ops.scratch_t8_diff)',
      "create function ops.scratch_t8_mk(i int) returns ops.scratch_t8_rng language plpgsql immutable security definer set search_path = '' as $f$ begin return ops.scratch_t8_rng(i, i + 1); end $f$",
      `create index scratch_t8_mx on ${T} using gist ((ops.scratch_t8_mk(id)))`],
      write: [`insert into ${T} (id) select g from generate_series(1, 2000) g`],
      names: /ops\.scratch_t8_diff\(a double precision, b double precision\).*range type ops\.scratch_t8_rng.*used by index ops\.scratch_t8_mx on ops\.scratch_t8/ },
    { name: 'a domain used only inside a default', sql: [TABLE, FN, DOMAIN_CHECKED,
      `alter table ${T} alter column note set default ((('1'::ops.scratch_t8_dc))::int)::text`],
      write: [INSERT], names: /ops\.scratch_t8_mark\(i integer\).*domain ops\.scratch_t8_dc.*default of ops\.scratch_t8\.note/ },
  ];
  const people = (app: string) => ({ owner: `t8-${app}-owner`, admin: `t8-${app}-admin`, member: `t8-${app}-member`, stranger: `t8-${app}-stranger` }); // never reached: the guard comes first
  const suites = (write: string[]): HandoverSuite[] => [
    { owner: 'vehiclecomparo', people: people('vc'), world: async (d) => { for (const q of write) await d.query(q); }, probes: [{ name: 't8 vc', visitor: 'server', sql: 'select 1 as r' }] },
    FOUNDATION_SUITE,
    { owner: 'palimpath', people: people('pp'), world: async () => {}, probes: [{ name: 't8 pp', visitor: 'server', sql: 'select 1 as r' }] },
  ];
  const path = (await one('show search_path')).search_path as string;
  const handover = async (write: string[]): Promise<string> => {
    const { map } = await loadOwnership(db);
    await db.query("set local search_path = ''");
    try { await verifyHandover(db, { map, suites: suites(write), showValues: true }); return 'not refused'; }
    catch (e) { return describeDbError(e); }
    finally { await db.query("select set_config('search_path', $1, true)", [path]); await db.query('reset role'); }
  };
  // Plants `sql` in a fresh savepoint with a fresh marker; `then` runs the checks; all rolled back.
  const planted = async (label: string, sql: string[], then: () => Promise<void>) => {
    await db.query('savepoint s7_route');
    try {
      await db.query(`create sequence ${MARKER}`);
      await db.query(`grant usage on sequence ${MARKER} to authenticated`);
      for (const q of sql) await db.query(q);
      await then();
    } catch (e) { E(`7. ${label} (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint s7_route'); await db.query('reset role'); }
  };

  await standIns(db);
  // A clean scratch, before the handover: nothing to refuse.
  const clean = await invokerCodeReachable(db);
  E(`7. before the handover, a clean scratch (with the stand-ins) has no ordinary function an app table would run (${clean.join(' | ') || 'none'})`, clean.length === 0);

  // Each built-in the guard refuses is named by a signature that exists here (a typo would drop it in silence).
  const unknown = (await db.query(`select s from unnest($1::text[]) s where to_regprocedure(s) is null`, [BUILTINS_THAT_RUN_TEXT])).rows.map((r) => r.s as string);
  E(`7. every built-in the guard refuses exists by that signature (${BUILTINS_THAT_RUN_TEXT.length} named; unknown: ${unknown.join(', ') || 'none'})`, unknown.length === 0 && BUILTINS_THAT_RUN_TEXT.length > 0);

  for (const r of ROUTES) {
    await planted(r.name, r.sql, async () => {
      const owner = (await one(`select pg_get_userbyid(c.relowner) as o from pg_class c where c.oid = '${r.name === 'a trigger' ? 'public.settings' : T}'::regclass`)).o;
      E(`7. ${r.name}: before the handover the trapped table still belongs to master, so who owns it would say nothing (${owner})`, owner === (await one('select current_user as u')).u);
      const found = await invokerCodeReachable(db);
      E(`7. ${r.name}: the guard names the function and the route (${found.join(' | ') || 'nothing found'})`, found.length === 1 && r.names.test(found[0]));
      const said = await handover(r.write);
      E(`7. ${r.name}: verifyHandover refuses before the first world, naming it (${said.slice(0, 260)})`, /^handover refused, nothing written: /.test(said) && r.names.test(said));
      E(`7. ${r.name}: the trap's marker never moved`, !(await moved()));
      for (const q of r.write) await db.query(q);
      E(`7. ${r.name}: control, the same write made directly moves the marker (the trap was really in its path)`, await moved());
    });
  }

  // Sabotage, one per fix round 1 route: the guard's own query, with that fix taken out, no longer sees the route.
  //   query_to_xml: the list of refused built-ins emptied.  The range type: the type link narrowed back to domains only.
  const params = async () => invokerCodeParams(db);
  const routeOf = (prefix: string) => ROUTES.find((r) => r.name.startsWith(prefix))!;
  const withoutFix = async (sql: string, p: unknown[]) => ((await db.query(sql, p)).rows as { line: string }[]).map((r) => r.line);
  const NARROWED = INVOKER_CODE_SQL.replace('where true -- every type a column uses', "where d.typtype = 'd' -- every type a column uses");
  const q2x = routeOf('a built-in that runs SQL');
  await planted('sabotage, the refused built-ins emptied', q2x.sql, async () => {
    const p = await params();
    const off = await withoutFix(INVOKER_CODE_SQL, [...p.slice(0, 6), []]);
    E(`7. sabotage, the refused built-ins emptied: the query_to_xml default is no longer seen (${off.join(' | ') || 'nothing found'})`, !off.some((l) => q2x.names.test(l)));
    E(`7. ...and with the list in place it is (control)`, (await invokerCodeReachable(db)).some((l) => q2x.names.test(l)));
  });
  const rng = routeOf("a range type's subtype_diff");
  await planted('sabotage, the type link narrowed to domains', rng.sql, async () => {
    E(`7. sabotage, the type link narrowed to domains: the query changed`, NARROWED !== INVOKER_CODE_SQL);
    const off = await withoutFix(NARROWED, await params());
    E(`7. sabotage, the type link narrowed to domains: the range type's subtype_diff is no longer seen (${off.join(' | ') || 'nothing found'})`, !off.some((l) => rng.names.test(l)));
    E(`7. ...and with every column type linked it is (control)`, (await invokerCodeReachable(db)).some((l) => rng.names.test(l)));
  });

  // Fix round 2's two: the named built-in list emptied, and the types a route's expression uses no longer followed.
  const piv = routeOf('a built-in that runs a type named as text');
  await planted('sabotage, the refused built-ins emptied (pg_input_is_valid)', piv.sql, async () => {
    const off = await withoutFix(INVOKER_CODE_SQL, [...(await params()).slice(0, 6), []]);
    E(`7. sabotage, the refused built-ins emptied: the pg_input_is_valid default is no longer seen (${off.join(' | ') || 'nothing found'})`, !off.some((l) => piv.names.test(l)));
    E(`7. ...and with the list in place it is (control)`, (await invokerCodeReachable(db)).some((l) => piv.names.test(l)));
  });
  const UNSEEDED = INVOKER_CODE_SQL.replace("where true -- every type a route's expression uses", "where false -- every type a route's expression uses");
  // An index's stored expression columns (fix round 3) also find a type used inside an index expression, so both are off here.
  const TYPES_OFF = UNSEEDED.replace('where true -- every type an index expression column stores', 'where false -- every type an index expression column stores');
  for (const prefix of ['a range type used only inside an index expression', 'a domain used only inside a default']) {
    const r = routeOf(prefix);
    await planted(`sabotage, expression types not followed (${prefix})`, r.sql, async () => {
      E(`7. sabotage, expression types not followed: the query changed`, UNSEEDED !== INVOKER_CODE_SQL);
      const off = await withoutFix(TYPES_OFF, await params());
      E(`7. sabotage, expression types not followed: ${prefix} is no longer seen (${off.join(' | ') || 'nothing found'})`, !off.some((l) => r.names.test(l)));
      E(`7. ...and with them followed it is (control: ${prefix})`, (await invokerCodeReachable(db)).some((l) => r.names.test(l)));
    });
  }

  // Fix round 3: an index's stored expression columns are followed on their own, not only through the expression's links.
  // With the expression seed off, the stored columns alone still find the definer-made range; with both off, nothing does.
  const NO_INDEX_COLS = INVOKER_CODE_SQL.replace('where true -- every type an index expression column stores', 'where false -- every type an index expression column stores');
  const NEITHER = UNSEEDED.replace('where true -- every type an index expression column stores', 'where false -- every type an index expression column stores');
  const mk = routeOf('a range type returned by a definer function');
  await planted('sabotage, index expression columns not followed', mk.sql, async () => {
    E(`7. sabotage, index expression columns not followed: the query changed`, NO_INDEX_COLS !== INVOKER_CODE_SQL && NEITHER !== UNSEEDED);
    const alone = await withoutFix(UNSEEDED, await params());
    E(`7. with the expression's links not followed, the index's stored column alone still finds the definer-made range`, alone.some((l) => mk.names.test(l)));
    const off = await withoutFix(NEITHER, await params());
    E(`7. sabotage, with neither followed the definer-made range is no longer seen (${off.join(' | ') || 'nothing found'})`, !off.some((l) => mk.names.test(l)));
    E(`7. ...and with them followed it is (control: the definer-made range)`, (await invokerCodeReachable(db)).some((l) => mk.names.test(l)));
  });

  // Sabotage: an app-owned operator in a check constraint. Postgres links the constraint to the operator, not to the function
  // behind it, so the function routes alone would pass it. Any operator an app owns is refused outright.
  await planted('an app-owned operator in a check constraint', [FN.replace('scratch_t8_mark(i int) returns int', 'scratch_t8_op(a int, b int) returns boolean').replace('return i;', 'return true;'),
    'create operator ops.=== (leftarg = int, rightarg = int, function = ops.scratch_t8_op)',
    `create table ${T} (id int, note text, constraint scratch_t8_opchk check (id operator(ops.===) 0))`], async () => {
    const linked = (await one(`select count(*)::int as n from pg_depend d join pg_constraint c on c.oid = d.objid and d.classid = 'pg_constraint'::regclass
      where c.conname = 'scratch_t8_opchk' and d.refclassid = 'pg_proc'::regclass and d.refobjid = 'ops.scratch_t8_op(int, int)'::regprocedure`)).n;
    E(`7. sabotage, an app-owned operator: the check constraint holds no catalog link to the function behind it (${linked} links)`, linked === 0);
    const found = await invokerCodeReachable(db);
    E(`7. sabotage, an app-owned operator in a check constraint: refused, naming the operator (${found.join(' | ') || 'nothing found'})`, found.some((l) => /operator ops\.===\(integer, integer\)/.test(l)));
    const said = await handover([INSERT]);
    E(`7. sabotage, an app-owned operator: verifyHandover refuses, naming it (${said.slice(0, 260)})`, /^handover refused, nothing written: /.test(said) && /operator ops\.===/.test(said));
    E(`7. sabotage, an app-owned operator: the trap's marker never moved`, !(await moved()));
    await db.query(INSERT);
    E(`7. sabotage, an app-owned operator: control, a direct write moves the marker`, await moved());
  });
  // Casts and aggregates an app owns are refused outright too (neither app has one).
  await planted('an app-owned cast', [`create type ops.scratch_t8_ty as enum ('a')`,
    `create function ops.scratch_t8_cast(ops.scratch_t8_ty) returns int language sql immutable as $f$ select 1 $f$`,
    'create cast (ops.scratch_t8_ty as int) with function ops.scratch_t8_cast(ops.scratch_t8_ty)'], async () => {
    const found = await invokerCodeReachable(db);
    E(`7. an app-owned cast is refused outright, naming it (${found.join(' | ') || 'nothing found'})`, found.length === 1 && /cast from ops\.scratch_t8_ty to integer/.test(found[0]));
  });
  await planted('an app-owned aggregate', ['create aggregate ops.scratch_t8_agg(int) (sfunc = int4pl, stype = int)'], async () => {
    const found = await invokerCodeReachable(db);
    E(`7. an app-owned aggregate is refused outright, naming it (${found.join(' | ') || 'nothing found'})`, found.length === 1 && /aggregate ops\.scratch_t8_agg\(integer\)/.test(found[0]));
  });
  // Excluded: a security definer function in the same place is not refused (it runs as its owner, not as master).
  await planted('a security definer trigger function', [TRG.replace('language plpgsql as', "language plpgsql security definer set search_path = '' as"),
    `create trigger scratch_t8_trg before insert on public.settings for each row execute function ops.scratch_t8_trg()`], async () => {
    const found = await invokerCodeReachable(db);
    E(`7. a security definer trigger function on an app table is not refused (${found.join(' | ') || 'none'})`, found.length === 0);
  });
}
