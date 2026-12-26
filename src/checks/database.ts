// Database checks every app's preflight runs (spec §6.3, §7). Each runs inside a transaction that the CALLER
// rolls back; anything a check tries happens in a savepoint and is undone. Visitors are simulated the way the
// apps already do it: switch to the API role and set made-up sign-in claims. Nothing found is ever an email
// printed back — only counts and yes/no.
// These run as master with the database's usual search path. So each of Postgres's own functions that takes any type, or is
// asked with another type than the one it takes, is written with its schema (test/checks-own-functions.test.ts).
import type pg from 'pg';
import { type CheckResult, lineCollector } from './types';
import { newerVersion } from '../version';
import { claimsFor } from '../db/claims';
import { compareSignInFunctions } from '../db/sign-in-functions';
import { PUBLIC_WRAPPERS, stringRunProblems, unicodeNamesUsed, writeDoorwaysNamed } from '../db/fence';

// SUNSET(leaving-supabase): the visitors are Supabase's API roles, signed in through request.jwt.claims (register entry 6).
type Visitor = { role: string; claims: Record<string, unknown> };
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
    // The original error's code is the answer; a failing rollback (a broken connection) must not replace it.
    await db.query('rollback to savepoint fcheck').catch(() => {});
    return { err: (e as { code?: string }).code ?? '?' };
  }
}

// Runs fn as `role` (a quoted role name; null when the session already is the right role) inside a savepoint. On
// success fn's work is kept and the role is stepped out of (reset role, release). On failure the savepoint is
// rolled back and the ORIGINAL error reaches the caller. A plain "reset role" in a finally would itself fail in the
// aborted transaction ("current transaction is aborted") and hide the real error; a rollback to a savepoint is the
// one command Postgres allows there, and if even that fails, the original error is still the one thrown.
export async function asRole<T>(db: { query: (sql: string) => Promise<unknown> }, role: string | null, fn: () => Promise<T>): Promise<T> {
  await db.query('savepoint as_role');
  let result: T;
  try {
    if (role) await db.query(`set local role ${role}`);
    result = await fn();
  } catch (e) {
    await db.query('rollback to savepoint as_role').catch(() => {});
    throw e;
  }
  if (role) await db.query('reset role');
  await db.query('release savepoint as_role');
  return result;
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
  const dbMajor = Number(major(installed)), appMajor = Number(major(appVersion));
  const upgrade = dbMajor > appMajor ? `: upgrade this app's tekkster-foundation to v${installed}`
    : dbMajor < appMajor ? ': the app is on a newer major version, so run npm run db:foundation' : '';
  c.expect(`the database's foundation major version (${installed}) matches this app's (${appVersion})${upgrade}`, dbMajor === appMajor);
  c.expect(`the database's foundation (${installed}) is at least this app's (${appVersion})${newerVersion(appVersion, installed) ? ': run npm run db:foundation' : ''}`, !newerVersion(appVersion, installed));
  return c.result('foundation database version');
}

// Member IDs, the guest list in foundation, the names-only directory, who-am-I, and both bouncers (§7, §15.4).
// `member` is a real (or, on scratch, made-up) signed-in guest: their sign-in user ID and verified email.
//
// Forward compatible (§6.3 rules 2 and 4): pass opts.appVersion, the foundation version the app installed.
// When the DATABASE is newer than that, a newer foundation may legitimately have added things, so the items
// that demand an exact shape relax: the directory must still hold id and name and never an email-like column,
// and "nothing else is open" is left to the newer app's own preflight (and says so).
export async function checkFoundationIdentity(db: pg.Client, member: { userId: string; email: string }, opts: { appVersion?: string } = {}): Promise<CheckResult> {
  const c = lineCollector();
  const name = 'identity (member IDs, directory, who am I)';
  const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0] ?? {};
  const email = member.email.trim().toLowerCase();
  const me: Visitor = { role: 'authenticated', claims: claimsFor(member.userId, email) };
  const stranger: Visitor = { role: 'authenticated', claims: claimsFor('00000000-0000-4000-8000-00000000dead', 'stranger@example.com') };
  const anon: Visitor = { role: 'anon', claims: {} };
  // Someone who edited their sign-in token's email to the member's: identity must come from the provider-verified
  // address, never from the token.
  const impostor: Visitor = { role: 'authenticated', claims: claimsFor('00000000-0000-4000-8000-00000000dead', email) };
  const installed = (await one("select to_regclass('foundation.installed') is not null as ok")).ok
    ? ((await one('select version from foundation.installed')).version as string | undefined) : undefined;
  const dbIsNewer = !!(opts.appVersion && installed && newerVersion(installed, opts.appVersion));
  // The check's own writes to the guest list (the made-up guests below, and their leaving) run as the guest list's owner,
  // the way the snapshot asks it ({tableOwner}). From 0.8.2 (0012) the master that runs the checks holds no right to change
  // the list: it had that only through the server's rights (service_role), which 0012 takes away, and it no longer owns the
  // list after the handover. Before the handover the master still owns it, and runs these as itself (null: no step).
  // Stepping in gives no role any right.
  const listOwner = await one(`select pg_catalog.quote_ident(pg_get_userbyid(c.relowner)::pg_catalog.text) as o, pg_get_userbyid(c.relowner) = current_user as mine
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'foundation' and c.relname = 'members'`);
  const ownerRole = listOwner.o && !listOwner.mine ? (listOwner.o as string) : null;

  // 1. The guest list is a table in foundation, and every guest has a member ID.
  const t = await one(`select c.relkind from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'foundation' and c.relname = 'members'`);
  if (t.relkind !== 'r') { c.expect('foundation.members is a table (run npm run db:foundation)', false); return c.result(name); }
  const col = await one(`select data_type, is_nullable from information_schema.columns where table_schema = 'foundation' and table_name = 'members' and column_name = 'id'`);
  const unique = (await one(`select exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indrelid = 'foundation.members'::regclass and i.indisunique and i.indnkeyatts = 1 and a.attname = 'id') as ok`)).ok;
  // Former guests (0.3.0) have no email and are hidden from the view and the directory: count current guests.
  const hasLeft = (await one(`select exists (select 1 from information_schema.columns where table_schema = 'foundation' and table_name = 'members' and column_name = 'left_at') as ok`)).ok === true;
  const n = Number((await one(`select count(*) as n from foundation.members${hasLeft ? ' where left_at is null' : ''}`)).n);
  const missing = Number((await one('select count(*) filter (where id is null) as m from foundation.members')).m);
  c.expect(`foundation.members has a member ID column (uuid, never empty, unique): ${col.data_type ?? 'missing'}, ${col.is_nullable === 'NO' ? 'not null' : 'nullable'}, ${unique ? 'unique' : 'not unique'}`, col.data_type === 'uuid' && col.is_nullable === 'NO' && unique === true);
  c.expect(`${n} guest(s) on the list, every row with a member ID (${missing} missing)`, n >= 1 && missing === 0);

  // 1b. Former guests (0.3.0): the member ID is the key, and a former guest has no email.
  if (!hasLeft) c.expect('the guest list knows former guests (none yet: run npm run db:foundation)', false);
  else {
    const key = (await one(`select pg_catalog.string_agg(a.attname, ',') as pk from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
      where i.indrelid = 'foundation.members'::regclass and i.indisprimary`)).pk;
    c.expect(`the guest list's key is the member ID (${key ?? 'none'})`, key === 'id');
    // M8 (0.5.0): checked at its source. Counting former guests with an email could never fail while the database
    // rule refuses them; the rule itself is what must be there.
    const f = await one(`select count(*) filter (where left_at is not null) as former,
      (select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'foundation.members'::regclass and conname = 'former_guest_shape') as rule
      from foundation.members`);
    const shape = String(f.rule ?? '').toLowerCase().replace(/[\s()]/g, '');
    c.expect(`former guests can never have an email (the database rule former_guest_shape is in place; ${Number(f.former)} former guest(s))`,
      shape === 'checkleft_atisnull=emailisnotnull');
    // M4 (0.5.0): a member ID can't be changed. Tried on a real row inside a savepoint that is always undone.
    let idMsg = '';
    await db.query('savepoint fixedid');
    // Tried on a made-up guest that nothing points at. On a real row, the database's own link checks (which run
    // first) refuse with their words whenever another record points at that guest; a former guest would meet
    // the frozen rule first. Either way the line would test something other than this rule.
    try {
      // As the list's owner (above): as the master, from 0.8.2, the insert itself would be refused, with other words.
      if (ownerRole) await db.query(`set local role ${ownerRole}`);
      const made = (await db.query(`insert into public.members (email, name) values ('id-fixed-check@example.com', 'x') returning id`)).rows[0].id;
      await db.query('update foundation.members set id = gen_random_uuid() where id = $1', [made]);
    }
    catch (e) { idMsg = (e as Error).message; }
    await db.query('rollback to savepoint fixedid');
    c.expect(`a member ID can't be changed (tried, and ${idMsg ? 'refused' : 'NOT refused'})`, /member ID can't be changed/.test(idMsg));
    // The dormant gamer name (0.5.0): nobody may read or write it yet, not even the server.
    const gamer = await one(`select to_regclass('foundation.member_gamer_names') is not null as present,
      (select count(*) from pg_catalog.unnest(array['anon', 'authenticated', 'service_role']) r, pg_catalog.unnest(array['select', 'insert', 'update', 'delete']) p
        where to_regclass('foundation.member_gamer_names') is not null and pg_catalog.has_table_privilege(r, 'foundation.member_gamer_names', p)) as open`);
    c.expect(`nobody can read or write gamer names yet: visitors, signed-in people and the server hold no rights (${gamer.present ? `${Number(gamer.open)} open` : 'table missing'})`,
      gamer.present === true && Number(gamer.open) === 0);
    // Who invited whom. From 0.4.0 the email stamp is gone and the member ID is the only record. Before that,
    // every email-like stamp needs its member ID (a script's "seed" names no person, so it has none).
    const emailStamp = (await one(`select exists (select 1 from information_schema.columns where table_schema = 'foundation' and table_name = 'members' and column_name = 'added_by') as ok`)).ok === true;
    if (!emailStamp) c.expect('who invited each guest is recorded by member ID only (the email stamp is gone)', true);
    else {
      const inv = await one(`select count(*) filter (where position('@' in added_by) > 1) as invited,
        count(*) filter (where position('@' in added_by) > 1 and added_by_member is null) as missing from foundation.members`);
      c.expect(`who invited each guest is recorded by member ID (${Number(inv.invited) - Number(inv.missing)}/${Number(inv.invited)})`, Number(inv.missing) === 0);
    }
    // Three steps in a savepoint that is always undone: one statement couldn't see its own new guest.
    let leftOk = false;
    const signIns = [-1, -1];
    await db.query('savepoint fleave');
    try {
      // The made-up guest is added, and leaves, as the list's owner (above): leave_guest_list runs with its caller's rights.
      // The sign-in records are counted as the master, which may read them.
      const id = (await asRole(db, ownerRole, () => db.query(`insert into public.members (email, name) values ('leave-check@example.com', 'x') returning id`))).rows[0].id;
      // This made-up guest has no sign-in record, so leaving must delete none: a count that drops means
      // leaving deletes other people's.
      // Accounts AND logins: since 0.5.0 leaving may delete logins too (auth.identities).
      signIns[0] = Number((await db.query('select (select count(*) from auth.users) + (select count(*) from auth.identities) as n')).rows[0].n);
      const ok = (await asRole(db, ownerRole, () => db.query('select public.leave_guest_list($1) as ok', [id]))).rows[0].ok;
      signIns[1] = Number((await db.query('select (select count(*) from auth.users) + (select count(*) from auth.identities) as n')).rows[0].n);
      const after = (await db.query(`select (select count(*) from public.members where id = $1)::int as listed,
        (select count(*) from foundation.members where id = $1 and email is null and left_at is not null)::int as former`, [id])).rows[0];
      leftOk = ok === true && after.listed === 0 && after.former === 1 && signIns[1] === signIns[0];
    } catch { leftOk = false; }
    await db.query('rollback to savepoint fleave');
    c.expect(`leaving works through public.leave_guest_list (a made-up guest: kept as a former guest, gone from the list), and deletes no one else's sign-in record (${signIns[0]} → ${signIns[1]})`, leftOk);
  }

  // 2. public.members is now a see-through view, and the table under it has row-level security on.
  const v = await one(`select c.relkind, coalesce('security_invoker=true' = any(c.reloptions), false) as invoker from pg_class c
    where c.oid = to_regclass('public.members')`);
  const rls = (await one("select relrowsecurity as on from pg_class where oid = 'foundation.members'::regclass")).on;
  const viewN = v.relkind ? Number((await one('select count(*) as n from public.members')).n) : -1;
  c.expect(`public.members is a security_invoker view showing the same ${n} guest(s), and foundation.members has row-level security on`, v.relkind === 'v' && v.invoker === true && viewN === n && rls === true);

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

  // 4. A stranger is nobody, and so is an impostor carrying the member's email in an edited token.
  const smm = rowsOf(await as(db, stranger, 'select * from public.my_member()'));
  const sdir = rowsOf(await as(db, stranger, 'select * from public.member_directory()'));
  c.expect('a stranger gets no row from my_member() and none from the directory', smm?.length === 0 && sdir?.length === 0);
  // 4b. The guest list is private (0.4.0, §7.2): an email is seen only by its owner and by the people who
  //     manage the list. Since 0007 that means the platform owner (every current guest) and anyone with
  //     manage_people in an app the guest has a role in (may_read_member). Its one read rule says exactly that; a
  //     stranger reads no row. The lines below still use 0.4.0's simpler expectation: an owner or admin (by the
  //     members.role copy) reads every current guest, anyone else only their own row. That holds for the platform
  //     owner; an Admin reads every guest only while every guest has a role in an app they manage. (A plain member
  //     reading only their own row is proven with a made-up guest in the foundation's scratch test and the apps' rehearsals.)
  const readRules = (await db.query(`select polname, pg_get_expr(polqual, polrelid) as rule from pg_policy
    where polrelid = 'foundation.members'::regclass and polcmd in ('r', '*') and polpermissive`)).rows as { polname: string; rule: string | null }[];
  const oneRule = readRules.length === 1 && /may_read_member\(email\)/.test(readRules[0].rule ?? '')
    && (dbIsNewer || readRules[0].polname === 'members_read_self_or_managers');
  c.expect(`the guest list has one read rule: yourself, or you manage the list (${readRules.map((r) => r.polname).join(', ') || 'none'})`, oneRule);
  // No row, or refused with "permission denied" (42501). Any other error is not a refusal.
  const sR = await as(db, stranger, 'select count(*)::int as n from public.members');
  const sOk = ('rows' in sR && sR.rows[0]?.n === 0) || ('err' in sR && sR.err === '42501');
  c.expect(`a stranger reads no row of the guest list (${'rows' in sR ? sR.rows[0]?.n : `refused: ${sR.err}`})`, sOk);
  const myRole = (await one('select role from foundation.members where email = $1', [email])).role as string | undefined;
  const manages = myRole === 'owner' || myRole === 'admin';
  const mRead = rowsOf(await as(db, me, 'select email from public.members'));
  c.expect(manages
    ? `the member (${myRole}) reads every current guest (${mRead?.length ?? 'refused'}/${n})`
    : `the member (${myRole ?? 'not listed'}) reads only their own row (${mRead?.length ?? 'refused'})`,
    manages ? mRead?.length === n : mRead?.length === 1 && mRead[0].email === email);

  const ice = rowsOf(await as(db, impostor, 'select public.current_email() as e'));
  const imm = rowsOf(await as(db, impostor, 'select * from public.my_member()'));
  c.expect("an impostor with the member's email in an edited token is nobody (current_email() empty, no my_member() row)", ice?.length === 1 && ice[0].e === null && imm?.length === 0);

  // 4c. The sign-in rule (0.9.0): only a session that began with a provider sign-in is recognised, and the two sign-in
  //     functions are this version's own. An older database has the rule of its own version, so there is nothing to judge.
  //     A newer one may hold a newer rule: its own app's preflight compares that.
  const from090 = !!installed && !newerVersion('0.9.0', installed);
  const notYet = ': not judged yet: the database is older than 0.9.0';
  const judged = from090 && !dbIsNewer; // for the lines that ask about this version's own functions
  const unjudged = judged ? '' : !from090 ? notYet : `: not judged here (the database's foundation ${installed} is newer than this app's ${opts.appVersion})`;
  const isNobody = async (claims: Record<string, unknown>) => {
    const v: Visitor = { role: 'authenticated', claims };
    const e = rowsOf(await as(db, v, 'select public.current_email() as e')), m = rowsOf(await as(db, v, 'select * from public.my_member()'));
    return e?.length === 1 && e[0].e === null && m?.length === 0;
  };
  const byOtp = "who am I: a member whose session didn't begin with a provider sign-in is nobody";
  c.expect(from090 ? byOtp : `${byOtp}${notYet}`, !from090 || await isNobody(claimsFor(member.userId, email, ['otp'])));
  const unsaid = "who am I: a member whose session doesn't say how it began is nobody";
  c.expect(from090 ? unsaid : `${unsaid}${notYet}`, !from090 || await isNobody({ ...me.claims, amr: undefined }));
  const signIn = judged ? await compareSignInFunctions(db) : { changed: [], missing: [] };
  const wrong = [...(signIn.missing.length ? [`missing: ${signIn.missing.join(', ')}`] : []), ...(signIn.changed.length ? [`these differ: ${signIn.changed.join(', ')}`] : [])];
  c.expect(`the two sign-in functions are exactly this version's${unjudged}${wrong.length ? ` (${wrong.join('; ')})` : ''}`, wrong.length === 0);

  // 5. Signed-out visitors can't even ask, and can't use schema foundation.
  const amm = await as(db, anon, 'select * from public.my_member()');
  const adir = await as(db, anon, 'select * from public.member_directory()');
  const anonUsage = (await one("select pg_catalog.has_schema_privilege('anon', 'foundation', 'usage') as ok")).ok;
  // Refused means "permission denied" (42501). Any other error (a function that broke, say) is not a refusal.
  const refused = (r: Rows) => 'err' in r && r.err === '42501';
  c.expect('a signed-out visitor is refused by my_member() and the directory (permission denied), and has no use of schema foundation', refused(amm) && refused(adir) && anonUsage === false);

  // 6. The directory shows names only. Exactly id, name — or, on a newer database, at least those and never
  //    anything email-like.
  const shape = (await one(`select pg_get_function_result('public.member_directory()'::regprocedure) as r`)).r as string | undefined;
  const dir = rowsOf(await as(db, me, 'select * from public.member_directory()'));
  const shapeOk = dbIsNewer
    ? !!shape && shape.startsWith('TABLE(id uuid, name text') && !/mail|phone|contact/i.test(shape)
    : shape === 'TABLE(id uuid, name text)';
  c.expect(`the directory's columns are ${dbIsNewer ? 'at least id, name, and nothing email-like' : 'exactly id, name'} (${shape ?? 'missing'}), and a member sees all ${n}`, shapeOk && dir?.length === n);

  // 7. A guest added through the view gets a member ID from the table's default. (Run as the table owner, so
  //    outside the row rules: the admin page's own path through RLS and the guard is the app's rules check.)
  const added = rowsOf(await as(db, ownerRole ? { role: ownerRole, claims: {} } : null, `insert into public.members (email, name) values ('id-check@example.com', 'x') returning id`));
  c.expect('a guest added through public.members gets a member ID from the table default', !!added?.[0]?.id);

  // 7b. Who may reach the guest list by privilege. From 0.8.2 (0012) the server (service_role) holds no right on it, table or
  //     view, column rights included: it reads and changes guests only through the foundation's functions. Before 0.8.2 it
  //     read and changed the list through the view (0002), so that is what an older database is held to. Signed-out
  //     visitors (anon) nowhere, on the view or the table, at every version.
  //     MAINTAIN is new in Postgres 17. has_table_privilege refuses the word before 17, so it is asked for only where the
  //     server knows it.
  const ALL = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER',
    ...((await one("select current_setting('server_version_num')::int >= 170000 as ok")).ok === true ? ['MAINTAIN'] : [])];
  if (installed && !newerVersion('0.8.2', installed)) {
    const serverHas = (await db.query(`select p || ' on ' || t as h from pg_catalog.unnest(array['foundation.members', 'public.members']) t, pg_catalog.unnest($1::text[]) p
      where pg_catalog.has_table_privilege('service_role', t, p) or (p in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') and pg_catalog.has_any_column_privilege('service_role', t, p)) order by t, p`, [ALL])).rows.map((r) => `service_role ${r.h}`);
    c.expect(`the server (service_role) holds no right on the guest list, table or view${serverHas.length ? ` (it holds: ${serverHas.join(', ')})` : ''}`, serverHas.length === 0);
  } else {
    const PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];
    const server = (await db.query(`select pg_catalog.has_table_privilege('service_role', 'public.members', p) as ok from pg_catalog.unnest($1::text[]) with ordinality u(p, i) order by i`, [PRIVS])).rows.map((r) => r.ok === true);
    c.expect(`the server (service_role) may read and change the guest list through public.members (${PRIVS.filter((_, i) => server[i]).length}/4)`, server.every(Boolean));
  }
  const anonHas = (await db.query(`select p from pg_catalog.unnest($1::text[]) p
    where pg_catalog.has_table_privilege('anon', 'foundation.members', p) or pg_catalog.has_table_privilege('anon', 'public.members', p)`, [ALL])).rows.map((r) => r.p);
  c.expect(`signed-out visitors hold no privilege on the guest list, table or view${anonHas.length ? `: they hold ${anonHas.join(', ')}` : ''}`, anonHas.length === 0);
  // 7c. From 0.7.0 (0008: the change path exists) the guest list changes only through request_change: signed-in people
  //     and visitors hold no right to add, change or remove a guest, on the table or the view, column rights included.
  //     Before 0008 the apps' own rules still decided, so there is nothing to judge.
  if ((await one("select to_regprocedure('foundation.request_change(text, text, jsonb)') is not null as ok")).ok === true) {
    const side = (await db.query(`select r || ' ' || p || ' on ' || t as h from pg_catalog.unnest(array['public', 'anon', 'authenticated']) r,
        pg_catalog.unnest(array['foundation.members', 'public.members']) t, pg_catalog.unnest($1::text[]) p
      where pg_catalog.has_table_privilege(r, t, p) or (p in ('INSERT', 'UPDATE', 'REFERENCES') and pg_catalog.has_any_column_privilege(r, t, p)) order by 1`, [ALL.filter((p) => p !== 'SELECT')])).rows.map((r) => r.h as string);
    c.expect(`signed-in people and visitors may not add, change or remove guests directly: only request_change does${side.length ? ` (they hold: ${side.join(', ')})` : ''}`, side.length === 0);
  }

  // 8. Both bouncers admit a guest and refuse a stranger; the sign-in system may run the foundation one. From 0.9.0 (0014)
  //    they also refuse a listed address that doesn't come with a Google sign-in. (A newer database may count
  //    more providers: its own app's preflight asks.)
  const letIn: string[] = [];
  for (const fn of ['public.hook_before_user_created', 'foundation.hook_before_user_created']) {
    // Asked as the role that may run it: the session's own role while it owns the function (before the handover), and
    // the function's owner role after (the master that runs the checks no longer owns it, and holds no right to run it).
    // Asking as the owner is faithful only while the function runs with its owner's rights whoever calls it
    // (security definer): so that is asserted on the same line, or "passes as owner, fails as the sign-in service" could hide.
    const owner = (await one(`select pg_catalog.quote_ident(pg_get_userbyid(p.proowner)::pg_catalog.text) as o, pg_get_userbyid(p.proowner) = current_user as mine, p.prosecdef as definer from pg_proc p where p.oid = to_regprocedure($1)`, [`${fn}(jsonb)`]));
    const asOwner: Visitor | null = owner.o && !owner.mine ? { role: owner.o as string, claims: {} } : null;
    const ask = async (e: string, provider: string | undefined) => rowsOf(await as(db, asOwner, `select ${fn}($1::jsonb) as v`, [JSON.stringify({ user: { email: e, app_metadata: { provider } } })]))?.[0]?.v as Record<string, any> | undefined;
    const turnedAway = (v: Record<string, any> | undefined) => v?.error?.http_code === 403 && /guest list/i.test(v.error.message ?? '');
    const guest = await ask(email, 'google'), out = await ask('stranger@example.com', 'google');
    c.expect(`${fn} admits a guest and refuses a stranger ("guest list"), and runs with its owner's rights (security definer: ${owner.definer === true ? 'yes' : 'NO'})`,
      owner.definer === true && JSON.stringify(guest) === '{}' && turnedAway(out));
    if (judged) for (const provider of ['email', 'azure', undefined])
      if (!turnedAway(await ask(email, provider))) letIn.push(`${fn}, ${provider ?? 'no provider'}`);
  }
  c.expect(`both bouncers refuse a listed address without a Google sign-in${unjudged}${letIn.length ? ` (not refused: ${letIn.join('; ')})` : ''}`, letIn.length === 0);
  // SUNSET(leaving-supabase): probes supabase_auth_admin, Supabase's sign-in service account (register entry 7).
  const auth = await one(`select pg_catalog.has_schema_privilege('supabase_auth_admin', 'foundation', 'usage') as u,
    pg_catalog.has_table_privilege('supabase_auth_admin', 'foundation.members', 'select') as s,
    pg_catalog.has_function_privilege('supabase_auth_admin', 'foundation.hook_before_user_created(jsonb)', 'execute') as x,
    case when to_regprocedure('public.hook_before_user_created(jsonb)') is null then true
         else pg_catalog.has_function_privilege('supabase_auth_admin', to_regprocedure('public.hook_before_user_created(jsonb)'), 'execute') end as p`);
  c.expect(`the sign-in system may run the foundation bouncer and the public one (usage, read the list, execute, public hook's execute: ${auth.p === true ? 'yes' : 'NO'})`, auth.u === true && auth.s === true && auth.x === true && auth.p === true);

  // 9. Nothing else in foundation is open to visitors: no privilege of any kind.
  const openTables = dbIsNewer ? [] : (await db.query(`select distinct c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    cross join pg_catalog.unnest($1::text[]) p
    where n.nspname = 'foundation' and c.relkind in ('r', 'v', 'm', 'p') and c.relname <> 'members'
      and (pg_catalog.has_table_privilege('authenticated', c.oid, p) or pg_catalog.has_table_privilege('anon', c.oid, p))`, [ALL])).rows.map((r) => r.relname);
  const openFns = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'foundation' and p.prosecdef
      and (pg_catalog.has_function_privilege('anon', p.oid, 'execute') or pg_catalog.has_function_privilege('authenticated', p.oid, 'execute'))`)).rows.map((r) => r.proname);
  const others = Number((await one(`select count(*) as n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'foundation' and c.relkind in ('r', 'v', 'm', 'p') and c.relname <> 'members'`)).n);
  c.expect(dbIsNewer
    ? `nothing else in foundation is open to visitors: not judged here (the database's foundation ${installed} is newer than this app's ${opts.appVersion}; the newer app's preflight checks it)`
    : `nothing else in foundation is open to visitors (${others} other tables checked, every privilege)${openTables.length ? `: open: ${openTables.join(', ')}` : ''}`, openTables.length === 0);
  // Only functions that run with their OWNER's rights (security definer) can give a visitor more than they have.
  // One exception, for signed-in people only: may_read_member, the guest list's read rule (a rule on the list
  // can't look the caller up on the list itself). It answers only whether the caller may see a row.
  const ruleForAnon = (await one(`select coalesce(pg_catalog.has_function_privilege('anon', to_regprocedure('foundation.may_read_member(text)'), 'execute'), false) as ok`)).ok === true;
  const open = openFns.filter((f) => !(f === 'may_read_member' && !ruleForAnon));
  c.expect(`no foundation function with its owner's rights runs for visitors directly, except the guest list's read rule for signed-in people${open.length ? `: open: ${open.join(', ')}` : ''}`, open.length === 0);

  // 10. App code and the change path (0.8.2). What an app writes after the gate, or what reaches the database some other
  //     way, is read here, in the database itself.
  for (const l of await appCodeLines(db)) c.expect(l.label, l.pass);
  return c.result(name);
}

// ── App code and the change path (0.8.2) ─────────────────────────────────────────────────────────────────────────────
// "App code" is any object owned by an app's roles: <app id>_owner or <app id>_deploy, for each app in foundation.apps
// except the foundation itself. Each object's text is read as the database shows it (the pg_get_* functions), with the
// gate's own rules (writeDoorwaysNamed, stringRunProblems), so a live line and the gate agree on what counts.
//
// Before an app's handover its objects still belong to master, where nothing tells them from the foundation's own: the
// lines name that app as "not judged yet" rather than passing in silence, with how many objects in its schemas are not
// handed over yet. An app counts as handed over once its owner role owns a schema (the handover gives each app its
// schemas). Anything an app role already owns is judged either way. A U&"…" name in any object's text is reported on
// the first line, as the gate's rule 11 refuses it: its escapes could spell a doorway.
//
// Where the text comes from, each by its own pg_get_* function:
//   functions and procedures   pg_get_functiondef (it shows begin atomic bodies too, where prosrc is empty; it fails on
//                              aggregates, which are skipped)
//   triggers                   pg_get_triggerdef (their when condition and the function they run)
//   partition keys             pg_get_partkeydef
//   policies                   pg_get_expr of using and with check
//   defaults, generated columns pg_get_expr of pg_attrdef
//   constraints                pg_get_constraintdef (a table's, and a domain's)
//   domains                    their default, pg_get_expr
//   indexes                    pg_get_indexdef (expressions and partial-index conditions)
//   rules and views            pg_get_ruledef (a view is its _RETURN rule)
// Names spelled out in full, schema included, whatever the session's search path (a regprocedure or regclass drops the
// schema when it is on the path): public.request_change(text, text, text).
const FUNCTION_NAME = `pg_catalog.format('%I.%I(%s)', n.nspname, p.proname, oidvectortypes(p.proargtypes))`;
const APP_ROLES_SQL = `select a.id, r.oid as role, r.rolname from foundation.apps a
  cross join lateral pg_catalog.unnest(array[a.id || '_owner', a.id || '_deploy']) n(name) join pg_roles r on r.rolname = n.name
  where a.id <> 'foundation'`;
const APP_CODE_SQL = `with app as (${APP_ROLES_SQL}),
rel as (select c.oid, c.relkind, pg_catalog.format('%I.%I', n.nspname, c.relname) as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relowner in (select role from app))
select kind, name, text from (
  select case p.prokind when 'p' then 'procedure' else 'function' end as kind, ${FUNCTION_NAME} as name, pg_get_functiondef(p.oid) as text
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.proowner in (select role from app) and p.prokind <> 'a'
  union all select 'trigger', pg_catalog.format('%I on %s', t.tgname, rel.name), pg_get_triggerdef(t.oid) from pg_trigger t join rel on rel.oid = t.tgrelid where not t.tgisinternal
  union all select 'partition key', rel.name, pg_get_partkeydef(rel.oid) from rel where rel.relkind = 'p'
  union all select 'policy', pg_catalog.format('%I on %s', pol.polname, rel.name), pg_catalog.concat_ws(' ', pg_get_expr(pol.polqual, pol.polrelid), pg_get_expr(pol.polwithcheck, pol.polrelid))
    from pg_policy pol join rel on rel.oid = pol.polrelid
  union all select case when a.attgenerated <> '' then 'generated column' else 'default' end, pg_catalog.format('%s.%I', rel.name, a.attname), pg_get_expr(d.adbin, d.adrelid)
    from pg_attrdef d join rel on rel.oid = d.adrelid join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
  union all select 'constraint', pg_catalog.format('%I on %s', con.conname, rel.name), pg_get_constraintdef(con.oid) from pg_constraint con join rel on rel.oid = con.conrelid
  union all select 'domain', pg_catalog.format('%I.%I', n.nspname, ty.typname), pg_catalog.concat_ws(' ', pg_get_expr(ty.typdefaultbin, 0),
      (select pg_catalog.string_agg(pg_get_constraintdef(con.oid), ' ') from pg_constraint con where con.contypid = ty.oid))
    from pg_type ty join pg_namespace n on n.oid = ty.typnamespace where ty.typtype = 'd' and ty.typowner in (select role from app)
  union all select 'index', pg_catalog.format('%I on %s', ic.relname, rel.name), pg_get_indexdef(i.indexrelid) from pg_index i join rel on rel.oid = i.indrelid join pg_class ic on ic.oid = i.indexrelid
  union all select case when rw.rulename = '_RETURN' then 'view' else 'rule' end, case when rw.rulename = '_RETURN' then rel.name else pg_catalog.format('%I on %s', rw.rulename, rel.name) end,
      pg_get_ruledef(rw.oid) from pg_rewrite rw join rel on rel.oid = rw.ev_class
) x where text is not null order by kind, name`;

export async function appCodeLines(db: pg.Client): Promise<{ label: string; pass: boolean }[]> {
  const L1 = 'no app code names a doorway that writes';
  const L2 = 'no app function runs SQL from a string';
  const L3 = "every public function with a doorway's name belongs to the foundation";
  const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0] ?? {};
  if ((await one("select to_regclass('foundation.apps') is not null as ok")).ok !== true) {
    const why = ': not judged yet (there is no app list before foundation 0007: run npm run db:foundation)';
    return [L1, L2, L3].map((l) => ({ label: `${l}${why}`, pass: true }));
  }
  // Each app, whether its handover has happened (its owner role owns a schema), and how many tables, views, sequences,
  // functions and types in its schemas are owned by someone other than its own roles: before the handover, that is
  // what is still waiting for it, so a handover left half done shows as a count that isn't 0.
  const apps = (await db.query(`select a.id, exists (select 1 from pg_namespace s join pg_roles r on r.oid = s.nspowner where r.rolname = a.id || '_owner') as handed,
      (select count(*) from (
          select c.relowner as o from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = any (a.schemas) and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
          union all select p.proowner from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = any (a.schemas)
          union all select t.typowner from pg_type t join pg_namespace s on s.oid = t.typnamespace where s.nspname = any (a.schemas) and t.typtype in ('d', 'e')
        ) x where pg_get_userbyid(x.o) not in (a.id || '_owner', a.id || '_deploy'))::int as not_yet
    from foundation.apps a where a.id <> 'foundation' order by a.id`)).rows as { id: string; handed: boolean; not_yet: number }[];
  const waiting = apps.filter((a) => !a.handed);
  const scope = apps.length === 0 ? ' (no app besides the foundation)'
    : waiting.length ? ` (${waiting.map((a) => `${a.id}: not judged yet, ${a.not_yet} object${a.not_yet === 1 ? '' : 's'} in its schemas not handed over yet`).join('; ')}${waiting.length < apps.length ? `; judged: ${apps.filter((a) => a.handed).map((a) => a.id).join(', ')}` : ''})`
    : ` (${apps.map((a) => a.id).join(', ')})`;
  const objects = (await db.query(APP_CODE_SQL)).rows as { kind: string; name: string; text: string }[];
  const named: string[] = [], runs: string[] = [];
  for (const o of objects) {
    const n = writeDoorwaysNamed(o.text);
    if (n.length) named.push(`${o.kind} ${o.name} names ${n.join(', ')}`);
    // The gate's rule 11: a U&"…" name could spell a doorway in escapes, so it is reported wherever it stands.
    if (unicodeNamesUsed(o.text)) named.push(`${o.kind} ${o.name} uses a U&"…" name (write the name plainly)`);
    if (o.kind !== 'function' && o.kind !== 'procedure') continue;
    // Each reason, up to its explanation in brackets: "uses EXECUTE", "names dblink_exec", "uses language plv8".
    const r = stringRunProblems(o.text).map((p) => p.split(' (')[0]);
    if (r.length) runs.push(`${o.kind} ${o.name} ${r.join(', ')}`);
  }
  // Every public function with a doorway's name, every overload: its owner must be the foundation's owner (whoever owns
  // schema foundation: master before the handover, foundation_owner after).
  const f = await one(`select pg_get_userbyid(nspowner) as owner from pg_namespace where nspname = 'foundation'`);
  const foundationOwner = f.owner as string | undefined;
  const others = (await db.query(`select ${FUNCTION_NAME} as sig, pg_get_userbyid(p.proowner) as owner from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = any ($1::text[])
      and p.proowner is distinct from (select nspowner from pg_namespace where nspname = 'foundation') order by 1`, [PUBLIC_WRAPPERS])).rows
    .map((r) => `${r.sig} belongs to ${r.owner}`);
  const fScope = foundationOwner === 'foundation_owner' ? ` (owner: foundation_owner)`
    : ` (not judged yet: the foundation's objects still belong to ${foundationOwner ?? 'nobody'} until the handover, so only another owner's are reported)`;
  return [
    { label: `${L1}${scope}${named.length ? `: ${named.join('; ')}` : ''}`, pass: named.length === 0 },
    { label: `${L2}${scope}${runs.length ? `: ${runs.join('; ')}` : ''}`, pass: runs.length === 0 },
    { label: `${L3}${fScope}${others.length ? `: ${others.join('; ')}` : ''}`, pass: others.length === 0 },
  ];
}
