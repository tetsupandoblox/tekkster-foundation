// Block closing of the scratch suite (foundation 0.8.2): the two rights CLOSING_SQL (src/db/roles.ts) takes back, and that they
// stay taken back. Run from scripts/test-scratch.ts on 0001-0014, inside the suite's one transaction; everything here is rolled
// back in its own savepoint before it returns.
//   1. A first install: before the handover, setup gives VehicleComparo's owner create on public, and the handover goes through.
//   2. The migration-safety check's two lines: red while a right is held, saying what to do; green after the closing.
//   3. After the closing an app login makes nothing in public and nothing temporary, and nobody of ours makes anything in
//      extensions, the other schema on the API's path. With the right given back, each of the same statements goes through:
//      so it is the right that decides.
//   4. The closing run twice, and setup run again, leave both rights taken back.
//   5. A change asked for as the API asks for it still goes through, and is logged once.
//   6. After an undo, setup gives create on public back, so that a second handover goes through; the closing takes it back again.
// The page's own SQL (step C2) and live's order, closing then 0012, are in scripts/scratch-phase1.ts.
// SUNSET(leaving-supabase): visitors are Supabase's anon and authenticated roles, the server its service_role (register entry 6).
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { claimsFor, CLOSING_SQL, describeDbError, handoverSql, loadOwnership, setupSql, undoSql } from '../src/db/index';
import { checkMigrationSafety } from '../src/checks/migration-safety';
import { standIns } from './scratch-roles';

type Expect = (label: string, pass: boolean) => void;

const OURS = ['foundation', 'palimpath', 'vehiclecomparo'].flatMap((o) => [`${o}_owner`, `${o}_deploy`]);
const VISITORS = ['anon', 'authenticated', 'service_role', 'authenticator'];
const CREATE_LINE = /may create in public/;
const TEMPORARY_LINE = /may make temporary objects/;
export const GIVE_CREATE = 'grant create on schema public to vehiclecomparo_owner';
export const GIVE_TEMPORARY = 'grant temporary on database postgres to public';

// Who holds what on this database and on public, as sets (their order in the list carries no meaning).
export async function rightsNow(db: pg.Client): Promise<string> {
  return JSON.stringify((await db.query(`select (select array_agg(x::text order by x::text) from pg_database d, unnest(d.datacl) x where d.datname = current_database()) as db,
    (select array_agg(x::text order by x::text) from pg_namespace n, unnest(n.nspacl) x where n.nspname = 'public') as public`)).rows[0]);
}
// Which of the two rights are held: VehicleComparo's owner in public, and everyone's temporary objects.
export async function doorsOpen(db: pg.Client): Promise<string> {
  const r = (await db.query(`select has_schema_privilege('vehiclecomparo_owner', 'public', 'CREATE') as c, has_database_privilege('public', current_database(), 'TEMPORARY') as t`)).rows[0];
  return `${r.c ? 'create' : ''}${r.c && r.t ? ' and ' : ''}${r.t ? 'temporary' : ''}` || 'none';
}

export async function closing(db: pg.Client, expect: Expect, ctx: { ownerSub: string; ownerEmail: string }): Promise<void> {
  const E = (label: string, pass: boolean) => expect(`closing: ${label}`, pass);
  const run = async (sqls: readonly string[]) => { for (const s of sqls) await db.query(s); };
  const within = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    await db.query(`savepoint ${name}`);
    try { return await fn(); } finally { await db.query(`rollback to savepoint ${name}`); await db.query('reset role'); }
  };
  const safety = async () => {
    const lines = (await checkMigrationSafety(db, (await loadOwnership(db)).map)).lines;
    return { red: lines.filter((l) => l.startsWith('❌')), create: lines.find((l) => CREATE_LINE.test(l)) ?? 'no such line', temporary: lines.find((l) => TEMPORARY_LINE.test(l)) ?? 'no such line' };
  };
  await db.query('savepoint closing');
  try {
    await db.query("set local search_path = ''");
    await standIns(db);
    const { map } = await loadOwnership(db);

    // ── 1. A first install ─────────────────────────────────────────────────────────────────────────────────────────
    await run([...CLOSING_SQL]);
    const shut = await doorsOpen(db);
    await db.query(GIVE_TEMPORARY); // as Postgres makes every new database
    await run(setupSql(map, { standardBridges: true }));
    const fresh = await doorsOpen(db);
    E(`1. before the handover, setup gives vehiclecomparo_owner create on public again (held: ${shut}, then ${fresh}), and takes temporary objects from everyone`, shut === 'none' && fresh === 'create');
    const early = await safety();
    E(`1. the check is green then, and its line says until when (${early.red.length} red; ${early.create.slice(2, 130)})`, early.red.length === 0 && /until the handover/.test(early.create));
    await within('c_no_create', async () => {
      await run([...CLOSING_SQL]);
      let said = '';
      await db.query('savepoint c_try');
      try { await run(handoverSql(map)); } catch (e) { said = (e as { code?: string }).code ?? '?'; await db.query('rollback to savepoint c_try'); }
      E(`1. without that right the handover stops (${said || 'it went through'}), so setup must give it`, said === '42501');
    });
    await run(handoverSql(map));
    const owner = (await db.query(`select pg_get_userbyid(relowner) as o from pg_class where oid = 'public.settings'::regclass`)).rows[0].o as string;
    E(`1. with it the handover goes through (public.settings is ${owner}'s)`, owner === 'vehiclecomparo_owner');

    // ── 2. The check's two lines ────────────────────────────────────────────────────────────────────────────────────
    const open = await safety();
    E(`2. after the handover, with 0012 on, the check is red on exactly its own line while vehiclecomparo_owner may create in public, and says what to do (${open.red.map((l) => l.slice(0, 260)).join(' | ')})`,
      open.red.length === 1 && open.red[0] === open.create && /vehiclecomparo_owner may\. To do: .*step C2/.test(open.create));
    await run([...CLOSING_SQL]);
    const closed = await rightsNow(db);
    const green = await safety();
    E(`2. after the closing the check is green (${green.red.length} red; held: ${await doorsOpen(db)}; ${green.create.slice(2)}; ${green.temporary.slice(2)})`,
      green.red.length === 0 && /^✅/.test(green.create) && /^✅/.test(green.temporary) && (await doorsOpen(db)) === 'none');
    for (const [what, sql, line, names] of [
      ['create on public given back to vehiclecomparo_owner', GIVE_CREATE, 'create', /wrong: vehiclecomparo_owner may/],
      ['create on public given to everyone', 'grant create on schema public to public', 'create', /wrong: everyone \(PUBLIC\) may/],
      ['temporary objects given back to everyone', GIVE_TEMPORARY, 'temporary', /wrong: everyone \(PUBLIC\) may/],
      ['temporary objects given to one deploy login', 'grant temporary on database postgres to vehiclecomparo_deploy', 'temporary', /wrong: vehiclecomparo_deploy may/],
    ] as const) await within('c_sab', async () => {
      await db.query(sql);
      const r = await safety();
      E(`2. sabotage: ${what} turns exactly its own line red, naming who (${r.red.map((l) => l.slice(2, 170)).join(' | ') || 'none'})`, r.red.length === 1 && r.red[0] === r[line] && names.test(r[line]));
    });

    // ── 3. What an app login can no longer make ───────────────────────────────────────────────────────────────────────
    // As vehiclecomparo_owner, the role its deploy login steps into. (A function that stands in for json_agg is one of them.)
    const IN_PUBLIC: Record<string, string[]> = {
      'a function named json_agg': ['create function public.json_agg(bigint) returns json language sql as $f$ select null::json $f$'],
      'any function': ['create function public.scratch_made() returns int language sql as $f$ select 1 $f$'],
      'a new version of its own function': [`create or replace function public.can_set_cap() returns boolean language sql stable security definer set search_path = '' as $f$ select false $f$`],
      'a new name for its own function': ['alter function public.can_set_cap() rename to json_agg'],
      'a function moved in from its own schema': ['create function ops.json_agg(bigint) returns json language sql as $f$ select null::json $f$', 'alter function ops.json_agg(bigint) set schema public'],
      'a type': ['create domain public.scratch_type as int'],
      'a table': ['create table public.scratch_table (id int)'],
    };
    const TEMPORARY: Record<string, string[]> = {
      'a temporary table': ['create temporary table scratch_temporary (id int)'],
      'a temporary type': ['create domain pg_temp.scratch_type as int'],
      'a temporary function': ['create function pg_temp.scratch_made() returns int language sql as $f$ select 1 $f$'],
    };
    const attempts = async (cases: Record<string, string[]>, role: string, first: string[] = []) => {
      const went: string[] = [], other: string[] = [];
      for (const [what, sqls] of Object.entries(cases)) await within('c_attempt', async () => {
        await run(first);
        await db.query(`set local role ${role}`);
        try { await run(sqls); went.push(what); } catch (e) { if ((e as { code?: string }).code !== '42501') other.push(`${what}: ${describeDbError(e).slice(0, 80)}`); }
      });
      return { went, other };
    };
    const n = Object.keys(IN_PUBLIC).length, m = Object.keys(TEMPORARY).length;
    const pub = await attempts(IN_PUBLIC, 'vehiclecomparo_owner');
    E(`3. vehiclecomparo_owner makes, replaces, renames and moves nothing into public: each is refused 42501 (${n - pub.went.length - pub.other.length}/${n}${pub.went.length ? `; went through: ${pub.went.join(', ')}` : ''}${pub.other.length ? `; other: ${pub.other.join('; ')}` : ''})`, pub.went.length + pub.other.length === 0);
    const pubBack = await attempts(IN_PUBLIC, 'vehiclecomparo_owner', [GIVE_CREATE]);
    E(`3. sabotage: with create on public given back, each of them goes through (${pubBack.went.length}/${n}${pubBack.other.length ? `; ${pubBack.other.join('; ')}` : ''})`, pubBack.went.length === n);
    const temp: string[] = [];
    for (const role of [...OURS.filter((r) => r.endsWith('_owner')), 'anon', 'authenticated', 'service_role']) {
      const t = await attempts(TEMPORARY, role);
      if (t.went.length + t.other.length) temp.push(`${role}: ${[...t.went, ...t.other].join(', ')}`);
    }
    E(`3. no owner role, visitor or server makes a temporary table, type or function: each is refused 42501 (${temp.join('; ') || `${m} each, for 6 roles`})`, temp.length === 0);
    const tempBack = await attempts(TEMPORARY, 'vehiclecomparo_owner', [GIVE_TEMPORARY]);
    E(`3. sabotage: with temporary objects given back to everyone, each of them goes through (${tempBack.went.length}/${m}${tempBack.other.length ? `; ${tempBack.other.join('; ')}` : ''})`, tempBack.went.length === m);
    const extensions = (await db.query(`select coalesce(string_agg(r, ', '), 'none') as who from unnest($1::text[]) r where has_schema_privilege(r, 'extensions', 'CREATE')`, [[...OURS, ...VISITORS, 'public']])).rows[0].who as string;
    E(`3. none of ours, no visitor and not the server may create in extensions, the other schema on the API's path (${extensions})`, extensions === 'none');

    // ── 4. Again and again ──────────────────────────────────────────────────────────────────────────────────────────
    await run([...CLOSING_SQL]);
    const twice = await rightsNow(db);
    await run(setupSql(map, { standardBridges: true }));
    await run(setupSql());
    const after = await rightsNow(db);
    E(`4. the closing run twice, and setup run again after it, change nothing: both rights stay taken back (held: ${await doorsOpen(db)}${after === closed ? '' : `; was ${closed}, now ${after}`})`, twice === closed && after === closed && (await doorsOpen(db)) === 'none');

    // ── 5. An ordinary change, as the API asks for it ──────────────────────────────────────────────────────────────────
    await within('c_change', async () => {
      const lines = async () => { await db.query('set local role foundation_owner'); const k = Number((await db.query('select count(*) as n from foundation.change_log')).rows[0].n); await db.query('reset role'); return k; };
      const before = await lines();
      let said = 'accepted';
      await db.query('savepoint c_call');
      try {
        await db.query("select set_config('search_path', 'public, extensions', true)");
        await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claimsFor(ctx.ownerSub, ctx.ownerEmail))]);
        await db.query('set local role authenticated');
        await db.query({ text: readFileSync(new URL('../test/fixtures/api-request-change.sql', import.meta.url), 'utf8').trim(), types: Object.assign([114, 20, 20], { getTypeParser: pg.types.getTypeParser }),
          values: [JSON.stringify({ kind: 'whitelist', app: 'vehiclecomparo', detail: { email: ['closing', 'example.invalid'].join('@'), name: 'Made-up closing', role: 'member' } }), null, 0] } as never);
      } catch (e) { said = describeDbError(e); await db.query('rollback to savepoint c_call'); }
      await db.query('reset role');
      const logged = (await lines()) - before;
      E(`5. after the closing, a change in the API's own shape goes through and is logged once (${said}, ${logged} line(s))`, said === 'accepted' && logged === 1);
    });

    // ── 6. Undo, setup, handover ────────────────────────────────────────────────────────────────────────────────────
    await run(undoSql(map));
    await run(setupSql(map, { standardBridges: true }));
    const undone = await doorsOpen(db);
    await run(handoverSql(map));
    await run([...CLOSING_SQL]);
    E(`6. after an undo setup gives create on public back (held: ${undone}), a second handover goes through, and the closing leaves the same rights as before (held: ${await doorsOpen(db)})`,
      undone === 'create' && (await rightsNow(db)) === closed);
  } catch (e) {
    E(`the block stopped (${describeDbError(e)})`, false);
  } finally {
    await db.query('rollback to savepoint closing');
    await db.query('reset role');
  }
}
