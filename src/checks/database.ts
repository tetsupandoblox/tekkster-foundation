// Database checks every app's preflight runs (spec §6.3, §7). Each runs inside a transaction that the CALLER
// rolls back; anything a check tries happens in a savepoint and is undone. Visitors are simulated the way the
// apps already do it: switch to the API role and set made-up sign-in claims. Nothing found is ever an email
// printed back — only counts and yes/no.
import type pg from 'pg';
import { type CheckResult, lineCollector } from './types';
import { newerVersion } from '../db/migrate';

type Visitor = { role: 'authenticated' | 'anon'; claims: Record<string, unknown> };
type Rows = { rows: Record<string, unknown>[] } | { err: string };

async function as(db: pg.Client, v: Visitor | null, sql: string, params: unknown[] = []): Promise<Rows> {
  await db.query('savepoint fcheck');
  try {
    if (v) {
      await db.query(`set local role ${v.role}`);
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(v.claims)]);
    }
    const r = await db.query(sql, params);
    await db.query('rollback to savepoint fcheck');
    return { rows: r.rows };
  } catch (e) {
    await db.query('rollback to savepoint fcheck');
    return { err: (e as { code?: string }).code ?? '?' };
  }
}
const rowsOf = (r: Rows) => ('rows' in r ? r.rows : null);

// The database's foundation version against the version this app installed (§6.3 rule 4).
export async function checkFoundationDatabase(db: pg.Client, appVersion: string): Promise<CheckResult> {
  const c = lineCollector();
  const has = (await db.query("select to_regclass('foundation.installed') is not null as ok")).rows[0].ok as boolean;
  const installed = has ? ((await db.query('select version from foundation.installed')).rows[0]?.version as string | undefined) : undefined;
  if (!installed) {
    c.expect(`the database has a foundation version (none yet: run npm run db:foundation)`, false);
    return c.result('foundation database version');
  }
  const major = (v: string) => v.split('.')[0];
  c.expect(`the database's foundation major version (${installed}) matches this app's (${appVersion})`, major(installed) === major(appVersion));
  c.expect(`the database's foundation (${installed}) is at least this app's (${appVersion})${newerVersion(appVersion, installed) ? ': run npm run db:foundation' : ''}`, !newerVersion(appVersion, installed));
  return c.result('foundation database version');
}

// Member IDs, the guest list in foundation, the names-only directory, who-am-I, and both bouncers (§7, §15.4).
// `member` is a real (or, on scratch, made-up) signed-in guest: their sign-in user ID and verified email.
export async function checkFoundationIdentity(db: pg.Client, member: { userId: string; email: string }): Promise<CheckResult> {
  const c = lineCollector();
  const name = 'identity (member IDs, directory, who am I)';
  const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0] ?? {};
  const email = member.email.trim().toLowerCase();
  const me: Visitor = { role: 'authenticated', claims: { sub: member.userId, email } };
  const stranger: Visitor = { role: 'authenticated', claims: { sub: '00000000-0000-4000-8000-00000000dead', email: 'stranger@example.com' } };
  const anon: Visitor = { role: 'anon', claims: {} };

  // 1. The guest list is a table in foundation, and every guest has a member ID.
  const t = await one(`select c.relkind from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'foundation' and c.relname = 'members'`);
  if (t.relkind !== 'r') { c.expect('foundation.members is a table (run npm run db:foundation)', false); return c.result(name); }
  const col = await one(`select data_type, is_nullable from information_schema.columns where table_schema = 'foundation' and table_name = 'members' and column_name = 'id'`);
  const unique = (await one(`select exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indrelid = 'foundation.members'::regclass and i.indisunique and i.indnkeyatts = 1 and a.attname = 'id') as ok`)).ok;
  const n = Number((await one('select count(*) as n from foundation.members')).n);
  const missing = Number((await one('select count(*) filter (where id is null) as m from foundation.members')).m);
  c.expect(`foundation.members has a member ID column (uuid, never empty, unique): ${col.data_type ?? 'missing'}, ${col.is_nullable === 'NO' ? 'not null' : 'nullable'}, ${unique ? 'unique' : 'not unique'}`, col.data_type === 'uuid' && col.is_nullable === 'NO' && unique === true);
  c.expect(`${n} guest(s) on the list, ${n - missing} with a member ID`, n >= 1 && missing === 0);

  // 2. public.members is now a see-through view that respects the table's row rules.
  const v = await one(`select c.relkind, coalesce('security_invoker=true' = any(c.reloptions), false) as invoker from pg_class c
    where c.oid = to_regclass('public.members')`);
  const viewN = v.relkind ? Number((await one('select count(*) as n from public.members')).n) : -1;
  c.expect(`public.members is a view that keeps the row rules (security_invoker), showing the same ${n} guest(s)`, v.relkind === 'v' && v.invoker === true && viewN === n);

  // 3. Old calls still answer, exactly as today's deployed apps make them.
  const fid = (await one('select id from foundation.members where email = $1', [email])).id as string | undefined;
  const ce = rowsOf(await as(db, me, 'select public.current_email() as e'));
  const mm = rowsOf(await as(db, me, 'select * from public.my_member()'));
  // is_member() belongs to the apps (VehicleComparo's, which Palimpath also calls), not to the foundation.
  const hasIsMember = (await one("select to_regprocedure('public.is_member()') is not null as ok")).ok === true;
  const im = hasIsMember ? rowsOf(await as(db, me, 'select public.is_member() as ok')) : null;
  c.expect('who am I: current_email() gives the member\'s verified address', ce?.[0]?.e === email);
  c.expect('who am I: my_member() gives exactly one row, with the member ID from the guest list', mm?.length === 1 && !!fid && mm[0].id === fid);
  if (hasIsMember) c.expect("who am I: the apps' is_member() is true for the member", im?.[0]?.ok === true);
  else c.expect("who am I: no app's is_member() in this database (nothing to keep working)", true);

  // 4. A stranger is nobody.
  const smm = rowsOf(await as(db, stranger, 'select * from public.my_member()'));
  const sdir = rowsOf(await as(db, stranger, 'select * from public.member_directory()'));
  c.expect('a stranger gets no row from my_member() and none from the directory', smm?.length === 0 && sdir?.length === 0);

  // 5. Signed-out visitors can't even ask, and can't use schema foundation.
  const amm = await as(db, anon, 'select * from public.my_member()');
  const adir = await as(db, anon, 'select * from public.member_directory()');
  const anonUsage = (await one("select has_schema_privilege('anon', 'foundation', 'usage') as ok")).ok;
  c.expect('a signed-out visitor is refused by my_member() and the directory, and has no use of schema foundation', 'err' in amm && 'err' in adir && anonUsage === false);

  // 6. The directory shows names only.
  const shape = (await one(`select pg_get_function_result('public.member_directory()'::regprocedure) as r`)).r as string | undefined;
  const dir = rowsOf(await as(db, me, 'select * from public.member_directory()'));
  c.expect(`the directory's columns are exactly id, name (${shape ?? 'missing'}), and a member sees all ${n}`, shape === 'TABLE(id uuid, name text)' && dir?.length === n);

  // 7. A guest added through the view gets a member ID (the admin page adds guests this way).
  const added = rowsOf(await as(db, null, `insert into public.members (email, name) values ('id-check@example.com', 'x') returning id`));
  c.expect('a guest added through public.members gets a member ID', !!added?.[0]?.id);

  // 8. Both bouncers admit a guest and refuse a stranger; the sign-in system may run the foundation one.
  for (const fn of ['public.hook_before_user_created', 'foundation.hook_before_user_created']) {
    const ask = async (e: string) => rowsOf(await as(db, null, `select ${fn}($1::jsonb) as v`, [JSON.stringify({ user: { email: e } })]))?.[0]?.v as Record<string, any> | undefined;
    const guest = await ask(email), out = await ask('stranger@example.com');
    c.expect(`${fn} admits a guest and refuses a stranger ("guest list")`, JSON.stringify(guest) === '{}' && out?.error?.http_code === 403 && /guest list/i.test(out?.error?.message ?? ''));
  }
  const auth = await one(`select has_schema_privilege('supabase_auth_admin', 'foundation', 'usage') as u,
    has_table_privilege('supabase_auth_admin', 'foundation.members', 'select') as s,
    has_function_privilege('supabase_auth_admin', 'foundation.hook_before_user_created(jsonb)', 'execute') as x`);
  c.expect('the sign-in system may run the foundation bouncer (usage, read the list, execute)', auth.u === true && auth.s === true && auth.x === true);

  // 9. Nothing else in foundation is open to visitors.
  const openTables = (await db.query(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'foundation' and c.relkind in ('r', 'v') and c.relname <> 'members'
      and (has_table_privilege('authenticated', c.oid, 'select') or has_table_privilege('anon', c.oid, 'select'))`)).rows.map((r) => r.relname);
  const openFns = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'foundation' and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))`)).rows.map((r) => r.proname);
  const total = Number((await one(`select count(*) as n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'foundation' and c.relkind in ('r', 'v')`)).n);
  c.expect(`nothing else in foundation is open to visitors (${total} tables checked)${openTables.length ? `: open: ${openTables.join(', ')}` : ''}`, openTables.length === 0);
  c.expect(`no foundation function runs for visitors directly${openFns.length ? `: open: ${openFns.join(', ')}` : ''}`, openFns.length === 0);
  return c.result(name);
}
