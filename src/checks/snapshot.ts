// The before-and-after behaviour snapshot (migration-safety design §7, Review Focus 1). The worst failure of the
// handover is a privileged function that silently returns nothing once its owner is a limited role (row rules now
// apply to it). So: ask every security-definer function the same questions, as every kind of visitor, before the
// handover and after it, and compare the answers. Reads AND writes: each probe runs in a savepoint that is rolled
// back, so a write probe leaves nothing behind. Answers are compared as canonical JSON; an error is compared by its
// SQLSTATE code (and, for the foundation's own raise, P0001, its message too; other messages may name an owner).
// Nothing here prints an address, and the made-up people must be example.com addresses (addMadeUpSignIn refuses others).
import type pg from 'pg';
import { type CheckResult, lineCollector } from './types';
import { ADOPTED_PUBLIC, PUBLIC_WRAPPERS } from '../db/fence';
import { claimsFor } from '../db/claims';
import { addMadeUpSignIn } from '../db/scratch';

export type Visitor = 'owner' | 'admin' | 'member' | 'stranger' | 'anon' | 'server';
// sql: one statement, or several run in order; the answer is the rows of the LAST one. A statement may be
// `reset role` (continue as the database's master) or `set local role {tableOwner}` (as the guest list's owner,
// whoever that is at the time: before the handover master, after it foundation_owner).
// Placeholders: {owner}/{admin}/{member}/{stranger} = that person's address; {ownerId}.. = member ID; {ownerSub}.. = sign-in ID;
// {tableOwner} = the current owner of foundation.members; {role} = the database role the visitor is (authenticated, anon or service_role).
export interface Probe {
  name: string; visitor: Visitor; sql: string | string[];
  covers?: string[];          // definer functions it exercises that its text doesn't name (trigger functions): 'schema.name'
  onlyIfExists?: string;      // skipped when this function (e.g. 'public.is_member()') doesn't exist on the database
  world?: string[];           // run first in the probe's own savepoint, as master, before the visitor is set: the part of
                              // the made-up world that would lock visitors out if it lasted the whole suite (N1)
}
export interface SnapshotPeople { owner: string; admin: string; member: string; stranger: string }

const PERSON = ['owner', 'admin', 'member', 'stranger'] as const;
const VISITORS: Visitor[] = ['owner', 'admin', 'member', 'stranger', 'anon', 'server'];

// ── The probes ─────────────────────────────────────────────────────────────────────────────────────────
const each = (fn: string, sql: string | string[], extra: Partial<Probe> = {}): Probe[] =>
  VISITORS.map((v) => ({ name: `${fn} as ${v}`, visitor: v, sql, ...extra }));
// The foundation's own schema is closed to visitors (only the owner role and the apps' owners may call it), so those
// functions are asked as the guest list's owner (master before the handover, foundation_owner after) with each
// visitor's sign-in claims in place: a definer function's body runs as ITS owner whoever calls it.
const eachAsOwner = (fn: string, sql: string | string[], extra: Partial<Probe> = {}): Probe[] =>
  VISITORS.map((v) => ({ name: `${fn} as ${v}`, visitor: v, sql: ['set local role {tableOwner}', ...(Array.isArray(sql) ? sql : [sql])], ...extra }));
const EVENT = (who: string) => `'{"user": {"email": "{${who}}", "app_metadata": {"provider": "google"}}}'::jsonb`;
const ASK_AS_OWNER = ['set local role {tableOwner}'];
const SIGN_INS = (who: string) => `select (select count(*) from auth.users where id = '{${who}Sub}') as accounts, (select count(*) from auth.identities where user_id = '{${who}Sub}') as logins`;

// The made-up world's "signed-in visitors may write the guest list" rule. It still names service_role, which holds no right
// to use it. (An app's own rules would decide who may; here none do, so the foundation's triggers and definer functions are
// what is under test.) Made
// inside each probe's own savepoint, as the guest list's owner, never once for the whole suite (final re-review N1):
// create policy takes Postgres's strongest lock on the guest list, kept until its savepoint is rolled back, and every
// signed-in visitor of both sites waits on that lock. Per probe it is held for one probe, then released.
export const WORLD_RULE = ['set local role {tableOwner}', 'create policy snapshot_world_all on foundation.members for all to authenticated, service_role using (true) with check (true)', 'reset role'];

const PROBES_WITHOUT_WORLD: Probe[] = [
  // READS: every definer function, as each visitor.
  ...eachAsOwner('foundation.current_email()', 'select foundation.current_email() as e'),
  ...each('public.current_email()', 'select public.current_email() as e'),
  ...eachAsOwner('foundation.is_member()', 'select foundation.is_member() as m'),
  ...eachAsOwner('foundation.my_member()', 'select email, name, role from foundation.my_member()'),
  ...each('public.my_member()', 'select email, name, role from public.my_member()'),
  ...eachAsOwner('foundation.directory()', 'select name from foundation.directory() order by name'),
  ...each('public.member_directory()', 'select name from public.member_directory() order by name'),
  ...eachAsOwner('foundation.may_read_member(member)', `select foundation.may_read_member('{member}') as m`),
  ...eachAsOwner('foundation.may_read_member(stranger)', `select foundation.may_read_member('{stranger}') as m`),
  // SUNSET(leaving-supabase): the hook is run AS THE GUEST LIST'S OWNER ROLE, not as supabase_auth_admin, because master cannot impersonate supabase_auth_admin on Supabase (register entry 7).
  ...eachAsOwner('foundation.hook_before_user_created(member)', `select foundation.hook_before_user_created(${EVENT('member')}) as h`),
  ...eachAsOwner('foundation.hook_before_user_created(stranger)', `select foundation.hook_before_user_created(${EVENT('stranger')}) as h`),
  ...eachAsOwner('public.hook_before_user_created(stranger)', `select public.hook_before_user_created(${EVENT('stranger')}) as h`),
  // The world's own "everyone may read" rule (snapshot_world_all) is OR'd with the real one (members_read_self_or_managers)
  // and would hide it, so it is dropped inside the probe (rolled back with it): what is left is the real path, the
  // signed-in visitor -> the rule -> may_read_member (a definer function) -> current_email.
  ...each('guest list read (public.members)', ['set local role {tableOwner}', 'drop policy snapshot_world_all on foundation.members',
    'set local role {role}', 'select email, name, role from public.members order by email']),
  // The rights themselves (a drifted ACL would show in the diff, not just as a refusal somewhere downstream).
  { name: 'the sign-in service may run foundation.hook_before_user_created', visitor: 'server',
    sql: ['reset role', `select pg_catalog.has_function_privilege('supabase_auth_admin', 'foundation.hook_before_user_created(jsonb)', 'execute') as may`] },
  { name: 'the sign-in service may run public.hook_before_user_created', visitor: 'server',
    sql: ['reset role', `select pg_catalog.has_function_privilege('supabase_auth_admin', 'public.hook_before_user_created(jsonb)', 'execute') as may`] },
  { name: 'signed-in visitors may run foundation.may_read_member', visitor: 'server',
    sql: ['reset role', `select pg_catalog.has_function_privilege('authenticated', 'foundation.may_read_member(text)', 'execute') as may`] },
  ...eachAsOwner('foundation.add_former_guest()', ['select foundation.add_former_guest() is not null as made',
    'select count(*) filter (where email is null and left_at is not null) as former_guests from foundation.members']),
  ...eachAsOwner('foundation.add_former_guest(id)', `select id = '00000000-0000-4000-8000-00000000f0f0'::uuid as kept from foundation.add_former_guest('00000000-0000-4000-8000-00000000f0f0') as id`),
  ...eachAsOwner('foundation.leave_guest_list(admin)', `select foundation.leave_guest_list('{adminId}'::uuid) as left`, { covers: ['foundation.forget_sign_in', 'foundation.forget_gamer_name'] }),
  ...each('public.leave_guest_list(admin)', `select public.leave_guest_list('{adminId}'::uuid) as left`, { covers: ['foundation.forget_sign_in', 'foundation.forget_gamer_name'] }),
  ...eachAsOwner('foundation_signin.my_verified_email()', 'select foundation_signin.my_verified_email() as e'),
  ...eachAsOwner('foundation_signin.forget_sign_in_records(member)', `select foundation_signin.forget_sign_in_records('{memberId}'::uuid, '{member}')`),
  ...eachAsOwner('foundation_signin.forget_sign_in_records(former guest, no such address)', `select foundation_signin.forget_sign_in_records('{formerId}'::uuid, 'nobody-here@scratch-test.example.com') as r`),
  // The adopted guest-list functions (VehicleComparo-born): skipped where they don't exist.
  ...['is_member', 'can_administer', 'can_manage_admins'].flatMap((f) =>
    each(`public.${f}()`, `select public.${f}() as r`, { onlyIfExists: `public.${f}()` })),

  // WRITES, each rolled back; the state after is read as master.
  { name: 'a guest added by the server (the stamp)', visitor: 'server',
    sql: [`insert into public.members (email, name, added_by_member) values ('{stranger}', 'Added', '{ownerId}')`, 'reset role',
      `select name, role, added_by_member = '{ownerId}'::uuid as stamped_by_owner from foundation.members where email = '{stranger}'`], covers: ['foundation.stamp_added_by_member'] },
  { name: 'a guest added as the table owner (the stamp, trigger path)', visitor: 'server',
    sql: [...ASK_AS_OWNER, `insert into foundation.members (email, name, added_by_member) values ('{stranger}', 'Added', '{adminId}')`, 'reset role',
      `select name, added_by_member = '{adminId}'::uuid as stamped_by_admin from foundation.members where email = '{stranger}'`], covers: ['foundation.stamp_added_by_member'] },
  { name: 'a guest added by a signed-in owner (the stamp)', visitor: 'owner',
    sql: [`insert into public.members (email, name, added_by_member) values ('{stranger}', 'Added', '{adminId}')`, 'reset role',
      `select name, added_by_member = '{ownerId}'::uuid as stamped_by_owner from foundation.members where email = '{stranger}'`], covers: ['foundation.stamp_added_by_member'] },
  { name: 'a member changing another guest (the guard)', visitor: 'member',
    sql: [`update public.members set name = 'Hijacked' where email = '{admin}'`, 'reset role', `select name from foundation.members where email = '{admin}'`] },
  { name: 'a member changing their own role', visitor: 'member',
    sql: [`update public.members set role = 'owner' where email = '{member}'`, 'reset role', `select role from foundation.members where email = '{member}'`] },
  { name: 'a second owner', visitor: 'server',
    sql: [`update public.members set role = 'owner' where email = '{member}'`, 'reset role', `select count(*) filter (where role = 'owner') as owners from foundation.members`] },
  { name: 'ownership handed over', visitor: 'server',
    sql: [`update public.members set role = 'member' where email = '{owner}'`, `update public.members set role = 'owner' where email = '{member}'`, 'reset role',
      `select email, role from foundation.members where left_at is null order by email`] },
  { name: 'someone leaving, as the guest list owner (their sign-in records and logins go, no one else\'s)', visitor: 'server',
    sql: [...ASK_AS_OWNER, `select foundation.leave_guest_list('{memberId}'::uuid) as left`, 'reset role',
      `select (select count(*) from foundation.members where id = '{memberId}' and email is null and name = 'Former guest' and left_at is not null) as now_former,
        (select count(*) from foundation.member_gamer_names where member_id = '{memberId}') as gamer_names_left,
        (select count(*) from auth.users where id = '{memberSub}') as member_accounts,
        (select count(*) from auth.identities where user_id = '{memberSub}') as member_logins,
        (select count(*) from auth.users where id in ('{ownerSub}', '{adminSub}', '{strangerSub}')) as others_accounts,
        (select count(*) from auth.identities where user_id in ('{ownerSub}', '{adminSub}', '{strangerSub}')) as others_logins`],
    covers: ['foundation.forget_sign_in', 'foundation.forget_gamer_name', 'foundation_signin.forget_sign_in_records'] },
  { name: 'someone leaving, as themselves through the public door', visitor: 'member',
    sql: [`select public.leave_guest_list('{memberId}'::uuid) as left`, 'reset role', SIGN_INS('member'), ], covers: ['foundation.forget_sign_in'] },
  { name: 'a stranger making the owner leave (no app rule here to stop it)', visitor: 'stranger',
    sql: [`select public.leave_guest_list('{ownerId}'::uuid) as left`, 'reset role', SIGN_INS('owner')], covers: ['foundation.forget_sign_in'] },
  { name: 'someone leaving whose only login is the leaver\'s: the account goes too, no one else\'s', visitor: 'server',
    sql: [...ASK_AS_OWNER, `select foundation.leave_guest_list('{adminId}'::uuid) as left`, 'reset role',
      `select (select count(*) from auth.users where id = '{adminSub}') as admin_accounts, (select count(*) from auth.identities where user_id = '{adminSub}') as admin_logins,
        (select count(*) from auth.users where id in ('{ownerSub}', '{memberSub}', '{strangerSub}')) as others_accounts,
        (select count(*) from auth.identities where user_id in ('{ownerSub}', '{memberSub}', '{strangerSub}')) as others_logins`],
    covers: ['foundation.forget_sign_in', 'foundation_signin.forget_sign_in_records'] },
  { name: 'the gamer name rules: one is kept', visitor: 'server',
    sql: [...ASK_AS_OWNER, `insert into foundation.member_gamer_names (member_id, gamer_name) values ('{adminId}', 'Nyanchan')`, 'reset role',
      `select count(*) as n from foundation.member_gamer_names`] },
  { name: 'the gamer name rules: the same name twice (ignoring capitals and spaces)', visitor: 'server',
    sql: [...ASK_AS_OWNER, `insert into foundation.member_gamer_names (member_id, gamer_name) values ('{adminId}', 'Nyanchan')`,
      `insert into foundation.member_gamer_names (member_id, gamer_name) values ('{ownerId}', ' nyanchan ')`] },
  { name: 'the gamer name rules: a blank name', visitor: 'server',
    sql: [...ASK_AS_OWNER, `insert into foundation.member_gamer_names (member_id, gamer_name) values ('{adminId}', '   ')`] },
  { name: 'the gamer name rules: not for a former guest', visitor: 'server',
    sql: [...ASK_AS_OWNER, `insert into foundation.member_gamer_names (member_id, gamer_name) values ('{formerId}', 'Ghost')`] },
  { name: 'a member ID never changes', visitor: 'server',
    sql: [...ASK_AS_OWNER, `update foundation.members set id = gen_random_uuid() where email = '{admin}'`] },
  { name: 'a former guest is frozen', visitor: 'server',
    sql: [...ASK_AS_OWNER, `update foundation.members set name = 'Revived' where id = '{formerId}'`] },
  { name: 'a former guest made for history', visitor: 'server',
    sql: [...ASK_AS_OWNER, `select foundation.add_former_guest() is not null as made`, 'reset role', `select count(*) filter (where email is null and left_at is not null) as former_guests from foundation.members`] },
];
export const FOUNDATION_PROBES: Probe[] = PROBES_WITHOUT_WORLD.map((p) => ({ ...p, world: WORLD_RULE }));

// ── The made-up world ──────────────────────────────────────────────────────────────────────────────────
// Four made-up people, each signed in with a verified Google login; the owner, admin and member are on the guest
// list (the stranger signed in but is not); the member has a second login on a different address and a gamer name;
// one former guest exists; and the guest list is writable by signed-in visitors, as an app's would be (the grants here;
// the rule that lets them, WORLD_RULE, is made inside each foundation probe). The server (service_role) is given nothing on
// it: from foundation 0.8.2 (0012) it holds no right on the guest list, as live, so the world must not hand one back. Call it once, inside a
// transaction that is always rolled back. Nothing here locks the guest list against visitors: grants take no lock on
// the table, inserts and the update take the same lock every visitor's write does (checked on scratch, 10 Dec 2026).
export async function addSnapshotWorld(db: pg.Client, people: SnapshotPeople): Promise<void> {
  // What an app does on its own: lets signed-in visitors write the guest list.
  await db.query('grant insert, update, delete on foundation.members to authenticated');
  const subs: Record<string, string> = {};
  for (const p of PERSON) subs[p] = await addMadeUpSignIn(db, people[p]);
  // From 0007 on, members.role is a read-only copy of the person's foundation square (an insert may only say "member"), so
  // the owner and the admin are given their squares instead, and the copy follows. Before 0007 the role is written directly.
  const hasSquares = (await db.query(`select to_regclass('foundation.role_assignments') is not null as t`)).rows[0].t as boolean;
  for (const [p, role] of [['owner', 'owner'], ['admin', 'admin'], ['member', 'member']] as const)
    await db.query(`insert into foundation.members (email, name, role) values ($1, $2, $3)`, [people[p], `Made-up ${p}`, hasSquares ? 'member' : role]);
  if (hasSquares) {
    // One App owner per app (the unique index): this world has one owner, its own, so any other is set aside in this world.
    await db.query(`delete from foundation.role_assignments where app = 'foundation' and role = 'app_owner'`);
    // The member holds a square too: an Admin reads the guest-list rows of people who have a role in an app the Admin manages.
    for (const [p, role] of [['owner', 'app_owner'], ['admin', 'admin'], ['member', 'member']] as const)
      await db.query(`insert into foundation.role_assignments (member_id, app, role) select id, 'foundation', $2 from foundation.members where email = $1`, [people[p], role]);
  }
  const memberId = (await db.query('select id from foundation.members where email = $1', [people.member])).rows[0].id as string;
  await db.query(`insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values ($1, $2, $3, 'azure', now(), now() + interval '1 hour', now())`,
    ['made-up-second-' + subs.member, subs.member, JSON.stringify({ sub: 'made-up-second-' + subs.member, email: 'second-' + people.member, email_verified: true })]);
  await db.query(`insert into foundation.member_gamer_names (member_id, gamer_name) values ($1, 'Made-up gamer')`, [memberId]);
  await db.query('select foundation.add_former_guest()');
}

// ── Taking a snapshot ──────────────────────────────────────────────────────────────────────────────────
function canonical(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]));
  return v;
}

export async function snapshot(db: pg.Client, probes: Probe[], people: SnapshotPeople): Promise<Record<string, unknown>> {
  const names = new Set<string>();
  for (const p of probes) { if (names.has(p.name)) throw new Error(`two probes are named "${p.name}"`); names.add(p.name); }
  for (const p of PERSON) if (/['{}\\]/.test(people[p])) throw new Error('made-up addresses may not contain quotes or braces');
  // Who is who, as master: sign-in IDs and member IDs become labels in the answers, so random IDs never differ.
  const subs: Record<string, string> = {}, ids: Record<string, string> = {}, labels: Record<string, string> = {};
  for (const p of PERSON) {
    subs[p] = (await db.query('select id from auth.users where email = $1', [people[p]])).rows[0]?.id;
    ids[p] = (await db.query('select id from foundation.members where email = $1', [people[p]])).rows[0]?.id;
    if (subs[p]) labels[subs[p]] = `<${p} sign-in>`;
    if (ids[p]) labels[ids[p]] = `<${p} member>`;
  }
  const formerId = (await db.query('select id from foundation.members where left_at is not null order by id limit 1')).rows[0]?.id as string | undefined;
  if (formerId) labels[formerId] = '<former guest>';
  const tableOwner = (await db.query(`select pg_get_userbyid(relowner) as o from pg_class where oid = 'foundation.members'::regclass`)).rows[0].o as string;
  // SUNSET(leaving-supabase): the visitors are Supabase's API roles, signed in through request.jwt.claims (register entry 6).
  const roleOf = (v: Visitor) => (v === 'anon' ? 'anon' : v === 'server' ? 'service_role' : 'authenticated');
  const fill = (s: string, visitor: Visitor) => s.replace(/\{(owner|admin|member|stranger)(Id|Sub)?\}/g, (_, p, kind) => (kind === 'Id' ? ids[p] : kind === 'Sub' ? subs[p] : people[p as keyof SnapshotPeople]) ?? 'none')
    .replace(/\{formerId\}/g, formerId ?? 'none').replace(/\{role\}/g, roleOf(visitor)).replace(/\{memberId\}/g, ids.member ?? 'none').replace(/\{tableOwner\}/g, tableOwner);

  // Which optional functions exist, asked once (not once per probe).
  const optional = [...new Set(probes.flatMap((p) => (p.onlyIfExists ? [p.onlyIfExists] : [])))];
  const exists = new Set<string>(optional.length
    ? (await db.query('select f, to_regprocedure(f) is not null as e from pg_catalog.unnest($1::text[]) as f', [optional])).rows.filter((r: { e: boolean }) => r.e).map((r: { f: string }) => r.f)
    : []);
  // A literal for the claims (the made-up addresses can't hold a quote, checked above; IDs are UUIDs).
  const literal = (v: string) => `'${v.replace(/'/g, "''")}'`;
  const statement = (sql: string) => sql.trim().replace(/;+\s*$/, '');

  const out: Record<string, unknown> = {};
  for (const probe of probes) {
    if (probe.onlyIfExists && !exists.has(probe.onlyIfExists)) continue;
    // Two round trips per probe (final re-review N1: on live every round trip of the "after" answers is time the
    // moved tables stay locked). The first: savepoint, the probe's world, the visitor's claims and role, then the
    // probe's statements, as one message; Postgres runs them in order and stops at the first error. The answer is
    // the last statement's rows. The second: back to the savepoint, which also lets go of every lock the probe took.
    const claims = probe.visitor === 'anon' ? { role: 'anon' } : probe.visitor === 'server' ? { role: 'service_role' }
      : claimsFor(subs[probe.visitor], people[probe.visitor]);
    const batch = ['savepoint snapshot_probe', ...(probe.world ?? []).map((s) => fill(s, probe.visitor)),
      `select set_config('request.jwt.claims', ${literal(JSON.stringify(claims))}, true)`, `set local role ${roleOf(probe.visitor)}`,
      ...(Array.isArray(probe.sql) ? probe.sql : [probe.sql]).map((s) => fill(s, probe.visitor))].map(statement);
    try {
      const results = await db.query(batch.join('\n;\n'));
      const last = Array.isArray(results) ? results[results.length - 1] : results;
      out[probe.name] = canonical(last.rows ?? []);
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (!code) throw e;     // not the database's answer: a broken connection or a bug here. Never swallow it.
      // Only the foundation's own raise (P0001) is compared by its words too: a permission or row-rule message may
      // name an owner and so legitimately differ, but a raise's text is the foundation's own and must not change.
      out[probe.name] = code === 'P0001' ? { error: code, message: (e as Error).message } : { error: code };
    } finally {
      await db.query('rollback to savepoint snapshot_probe; release savepoint snapshot_probe');
    }
  }
  return JSON.parse(Object.entries(labels).reduce((s, [id, label]) => s.split(id).join(label), JSON.stringify(out)));
}

// What differs, one line per probe, naming it. [] when the answers are identical.
export function snapshotDiff(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  const show = (v: unknown) => (v === undefined ? 'no answer' : JSON.stringify(v)).slice(0, 160);
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
    .filter((k) => JSON.stringify(canonical(before[k])) !== JSON.stringify(canonical(after[k])))
    .map((k) => `${k}: was ${show(before[k])}, now ${show(after[k])}`);
}

// ── Coverage ───────────────────────────────────────────────────────────────────────────────────────────
// Every security-definer function in schema foundation (and its sign-in chokepoints) and among the foundation's
// public names must be named by at least one probe. Adopted names that don't exist on this database are listed,
// not failed (they are an app's own; the app's run has them). Seeing no function at all is red.
export interface Coverage { found: string[]; uncovered: string[]; notFound: string[]; probesRun: number }
export async function snapshotCoverage(db: pg.Client, probes: Probe[], opts: { schemas?: string[]; publicNames?: string[] } = {}): Promise<Coverage> {
  const schemas = opts.schemas ?? ['foundation', 'foundation_signin'];
  const publicNames = opts.publicNames ?? [...PUBLIC_WRAPPERS, ...ADOPTED_PUBLIC];
  const found = (await db.query(`select distinct n.nspname || '.' || p.proname as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where p.prosecdef and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
      and (n.nspname = any($1) or (n.nspname = 'public' and p.proname = any($2))) order by 1`, [schemas, publicNames])).rows.map((r) => r.f as string);
  const named = new Set<string>();
  for (const p of probes) {
    for (const c of p.covers ?? []) named.add(c);
    for (const m of (Array.isArray(p.sql) ? p.sql.join(';') : p.sql).matchAll(/\b(foundation_signin|foundation|public)\.(\w+)\s*\(/g)) named.add(`${m[1]}.${m[2]}`);
  }
  const have = new Set(found);
  const notFound = publicNames.filter((n) => !have.has(`public.${n}`));
  return { found, uncovered: found.filter((f) => !named.has(f)), notFound, probesRun: probes.length };
}

export async function checkSnapshotCoverage(db: pg.Client, probes: Probe[] = FOUNDATION_PROBES, opts: { schemas?: string[]; publicNames?: string[] } = {}): Promise<CheckResult> {
  const c = lineCollector();
  const cov = await snapshotCoverage(db, probes, opts);
  c.expect(`every security-definer function is named by a probe (${cov.found.length - cov.uncovered.length}/${cov.found.length} covered${cov.uncovered.length ? `; not covered: ${cov.uncovered.join(', ')}` : ''})`,
    cov.found.length > 0 && cov.uncovered.length === 0);
  c.expect(`public names not on this database, so not probed (${cov.notFound.length}: ${cov.notFound.join(', ') || 'none'})`, true);
  return c.result('The behaviour snapshot covers every definer function');
}

// ── Does the answer have substance? ────────────────────────────────────────────────────────────────────
// Identical emptiness passes a diff, so the BEFORE answers must be seen to say something. A null or false answer
// is the shape of a function going quietly empty ([{"e":null}], [{"m":false}]), so those are counted apart from
// answers that are really something, and the ones that must be something are anchored by name.
export type AnswerKind = 'substantive' | 'null or false' | 'empty' | 'refused';
export function answerKind(a: unknown): AnswerKind {
  if (a && typeof a === 'object' && !Array.isArray(a) && 'error' in (a as object)) return 'refused';
  if (!Array.isArray(a) || a.length === 0) return 'empty';
  const hollow = a.every((row) => row && typeof row === 'object' && Object.values(row as object).every((v) => v === null || v === false || v === 0 || v === '0'));
  return hollow ? 'null or false' : 'substantive';
}
export function answerCounts(snap: Record<string, unknown>): Record<AnswerKind, number> {
  const n: Record<AnswerKind, number> = { substantive: 0, 'null or false': 0, empty: 0, refused: 0 };
  for (const a of Object.values(snap)) n[answerKind(a)]++;
  return n;
}
// Per-function anchors on the BEFORE answers: [probe name, what the answer must contain, in plain words].
const A = (probe: string, re: RegExp, words: string): [string, RegExp, string] => [probe, re, words];
export const SUBSTANCE_ANCHORS: [string, RegExp, string][] = [
  ...['owner', 'admin', 'member'].map((v) => A(`foundation.is_member() as ${v}`, /^\[\{"m":true\}\]$/, `is_member true for the ${v}`)),
  A('foundation.is_member() as stranger', /^\[\{"m":false\}\]$/, 'is_member false for the stranger'),
  ...['owner', 'admin', 'member'].map((v) => A(`foundation.directory() as ${v}`, /"name":"Made-up admin".*"name":"Made-up member".*"name":"Made-up owner"/, `the directory names the three made-up guests (and maybe others on the same database) to the ${v}`)),
  ...['owner', 'admin', 'member'].map((v) => A(`foundation.may_read_member(member) as ${v}`, /^\[\{"m":true\}\]$/, `may_read_member(member) true for the ${v}`)),
  A('foundation.may_read_member(member) as stranger', /^\[\{"m":false\}\]$/, 'may_read_member(member) false for the stranger'),
  A('foundation.may_read_member(stranger) as stranger', /^\[\{"m":true\}\]$/, 'may_read_member(own address) true for the stranger'),
  A('foundation.hook_before_user_created(member) as server', /^\[\{"h":\{\}\}\]$/, 'the bouncer lets a guest in ({})'),
  A('foundation.hook_before_user_created(stranger) as server', /^\[\{"h":\{"error":\{"http_code":403/, 'the bouncer turns a stranger away (an error object)'),
  A('foundation_signin.my_verified_email() as owner', /^\[\{"e":"snap-owner@/, 'my_verified_email is the owner\'s address for the owner'),
  A('foundation.current_email() as member', /^\[\{"e":"snap-member@/, 'current_email is the member\'s address for the member'),
  // At least two: the world's former guest and the one just made (a live database may already hold real former guests).
  A('foundation.add_former_guest() as server', /"former_guests":"(?:[2-9]|[1-9]\d+)"\}\]$/, 'add_former_guest added a second former guest (an observable effect)'),
  // The real privacy rule (the world's open rule is dropped inside the probe): own row only, or more for owner and admin
  // (before 0007 everyone; from 0007 the owner every guest, an admin the guests with a role in an app they manage).
  // The anchor asks only that owner and admin read at least the three made-up rows.
  A('guest list read (public.members) as member', /^\[\{"email":"snap-member@[^"]+","name":"Made-up member","role":"member"\}\]$/, 'a member reads only their own row'),
  ...['owner', 'admin'].map((v) => A(`guest list read (public.members) as ${v}`, /^\[.*"email":"snap-admin@.*"email":"snap-member@.*"email":"snap-owner@/, `the ${v} reads at least the three made-up rows`)),
  A('guest list read (public.members) as stranger', /^\[\]$/, 'a stranger reads no row'),
  A('the sign-in service may run foundation.hook_before_user_created', /^\[\{"may":true\}\]$/, 'the sign-in service may call the bouncer'),
  A('the sign-in service may run public.hook_before_user_created', /^\[\{"may":true\}\]$/, 'the sign-in service may call the public bouncer'),
  A('signed-in visitors may run foundation.may_read_member', /^\[\{"may":true\}\]$/, 'signed-in visitors may call may_read_member'),
];
// The anchors that do not hold on this snapshot, each in words ([] when all hold).
export function substanceFailures(snap: Record<string, unknown>): string[] {
  return SUBSTANCE_ANCHORS.filter(([name, re]) => !re.test(JSON.stringify(snap[name] ?? 'no answer'))).map(([name, , words]) => `${words} (${name}: ${JSON.stringify(snap[name] ?? 'no answer').slice(0, 90)})`);
}
