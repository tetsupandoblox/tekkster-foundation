// Block guestlist11b of the scratch suite (Ostiarch phase 1, Task 11b): the guest list changes only through the logged
// change path. Live, the guest list is VehicleComparo's old table, adopted by the foundation (0001 moved it). It came with
// Supabase's default rights for signed-in people and VehicleComparo's three write rules (its 0002_access.sql:68-70:
// members_insert, members_update, members_delete, each "public.can_administer()"). After 0007, can_administer() is true for a
// foundation Admin, who could then add a guest, change any guest's email or name, or delete a guest outright: no
// request_change, no log line. A fresh scratch database has none of that, so this block puts the leftovers back first
// (as they were live before phase 1), then applies 0007-0014 over them, and proves the side door is shut while the real doors still work.
// Since 0.8.2 it also puts back the server's four rights on the table (VehicleComparo's 0004 gave them, live), and proves 0012
// takes every right on the guest list from the server.
// Run from scripts/test-scratch.ts on 0001-0006, inside the suite's one transaction; everything here is rolled back in its
// own savepoint before it returns. Made-up people only, with .invalid addresses built at run time.
// SUNSET(leaving-supabase): visitors are Supabase's authenticated role, signed in through request.jwt.claims (register entry 6).
import type pg from 'pg';
import { addMadeUpSignIn, applyFoundationMigrations, claimsFor, describeDbError } from '../src/db/index';
import { checkFoundationIdentity } from '../src/checks/index';

type Expect = (label: string, pass: boolean) => void;
type Who = { label: string; sub: string; email: string };
type Outcome = { rows?: number; code?: string; message?: string };

// VehicleComparo's three write rules, as live has them (moved onto foundation.members with the table).
export const LEGACY_WRITE_RULES = ['members_insert', 'members_update', 'members_delete'];

// The server's rights on the table, as live has them (VehicleComparo's 0004 gave them; read 20 Dec 2026): exactly these four,
// given by the table's owner. Through the view (0002) it holds the same four.
export const LIVE_SERVER_RIGHTS = ['DELETE', 'INSERT', 'SELECT', 'UPDATE'];

// Puts back what the adopted live table carries: Supabase's default rights for signed-in people on the table, and
// VehicleComparo's three write rules with a stand-in for its can_administer() (its 0008_owner_role.sql:37-41, the same
// body: an owner or admin by members.role). As master, inside the caller's savepoint.
export const legacySideDoorSql = [
  `create or replace function public.can_administer() returns boolean language sql stable security definer set search_path = '' as $f$
     select exists (select 1 from foundation.members m where m.email = foundation.current_email() and m.role in ('admin', 'owner')) $f$`,
  'grant execute on function public.can_administer() to authenticated',
  'grant all on foundation.members to authenticated',
  'grant select, insert, update, delete on foundation.members to service_role',
  'create policy members_insert on foundation.members for insert to authenticated with check (public.can_administer())',
  'create policy members_update on foundation.members for update to authenticated using (public.can_administer()) with check (public.can_administer())',
  'create policy members_delete on foundation.members for delete to authenticated using (public.can_administer())',
  // VehicleComparo's guard (its 0008_owner_role.sql:69-119, null-safe by 0016), moved onto foundation.members with the table
  // and named members_guard (its 0006_hardening.sql:57). Rules a-c fire whenever someone is signed in. Stand-in body: the same
  // three rules (a: nobody removes, demotes or re-addresses themselves; b: nobody touches an owner; c: only the owner makes or
  // removes admins). Without the flag VehicleComparo's own hand-over sets, which nothing foundation-side ever sets.
  `create or replace function public.guard_members() returns trigger language plpgsql security definer set search_path = '' as $f$
   declare
     me text := foundation.current_email();
     old_role text; new_role text; old_email text; readdressed boolean := false;
   begin
     if tg_op <> 'INSERT' then old_role := old.role; old_email := old.email; end if;
     if tg_op <> 'DELETE' then new_role := new.role; end if;
     if tg_op = 'UPDATE' then readdressed := new.email is distinct from old.email; end if;
     if me is not null and coalesce(current_setting('vehiclecomparo.transfer', true), '') <> 'on' then
       if old_email = me and (tg_op = 'DELETE' or readdressed or new_role is distinct from old_role) then
         raise exception 'You can''t remove or demote yourself (the old guard).';
       end if;
       if (old_role = 'owner' and (new_role is distinct from 'owner' or readdressed)) or (new_role = 'owner' and old_role is distinct from 'owner') then
         raise exception 'The owner can''t be removed, demoted or replaced (the old guard).';
       end if;
       if old_role is distinct from new_role and (old_role = 'admin' or new_role = 'admin')
          and not exists (select 1 from foundation.members m where m.email = me and m.role = 'owner') then
         raise exception 'Only the owner can make or remove admins (the old guard).';
       end if;
     end if;
     if tg_op = 'DELETE' then return old; end if;
     return new;
   end $f$`,
  'create trigger members_guard before insert or update or delete on foundation.members for each row execute function public.guard_members()',
];

export async function guestList11b(db: pg.Client, expect: Expect, ctx: { ownerSub: string; ownerEmail: string; version: string }): Promise<void> {
  const E = (label: string, pass: boolean) => expect(`guestlist11b: ${label}`, pass);
  await db.query('savepoint guestlist11b');
  try {
    const at = (local: string) => [local, 'example.invalid'].join('@'); // built at run time: no address in this file
    const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0] as Record<string, unknown>;
    for (const s of legacySideDoorSql) await db.query(s);
    // A fresh scratch view carries Supabase's "every right" for the server on top of 0002's four; live's carries only the four.
    await db.query('revoke truncate, references, trigger, maintain on public.members from service_role');
    const leftovers = Number((await one(`select count(*) as n from pg_policy where polrelid = 'foundation.members'::regclass and polname = any($1)`, [LEGACY_WRITE_RULES])).n);
    E(`the adopted table's leftovers are in place before 0007-0011, as live had them: VehicleComparo's three write rules (${leftovers}/3) and every right for signed-in people`,
      leftovers === 3 && (await one(`select has_table_privilege('authenticated', 'foundation.members', 'insert,update,delete') as ok`)).ok === true);
    // The server's rights, read from each object's own list: exactly live's four, on the table and the view, each given by that
    // object's owner (whoever owns it at this point of the suite), so the owner's own run of 0012 can take them back.
    const serverAcl = (await db.query(`select c.relnamespace::regnamespace::text || '.' || c.relname || ': ' || string_agg(a.privilege_type, ',' order by a.privilege_type)
          || case when bool_and(a.grantor = c.relowner) then '' else ' (given by someone else)' end as l
        from pg_class c cross join lateral aclexplode(c.relacl) a
       where c.oid = any (array['foundation.members', 'public.members']::regclass[]) and a.grantee = 'service_role'::regrole
       group by c.oid, c.relnamespace, c.relname order by 1`)).rows.map((r) => r.l as string);
    const want = ['foundation.members', 'public.members'].map((t) => `${t}: ${LIVE_SERVER_RIGHTS.join(',')}`);
    E(`as live, the server (service_role) holds exactly select, insert, update and delete on the table and the view, each given by its owner (${serverAcl.join('; ') || 'none'})`,
      serverAcl.join('|') === want.join('|'));
    // A right given by someone other than the table's owner survives the owner's revoke: 0008 must then stop, naming it,
    // with nothing applied. Rehearsed with a made-up grantor that holds insert with grant option.
    await db.query('savepoint other_grantor');
    let stopped = '';
    try {
      await db.query('create role side_granter nologin');
      await db.query('grant usage on schema foundation to side_granter');
      await db.query('grant insert on foundation.members to side_granter with grant option');
      await db.query('grant side_granter to current_user');
      await db.query('set local role side_granter');
      await db.query('grant insert on foundation.members to authenticated');
      await db.query('reset role');
      await applyFoundationMigrations(db, { version: ctx.version, mode: 'caller' });
    } catch (e) { stopped = (e as Error).message; }
    finally { await db.query('rollback to savepoint other_grantor'); await db.query('reset role'); }
    E(`a right on the guest list given by someone other than its owner makes 0008 stop, naming it, rather than leave the door open (${stopped.replace(/^.*?foundation 0008: /, '').slice(0, 220) || 'NOT stopped'})`,
      /0008_change_path_and_log\.sql/.test(stopped) && /still held/.test(stopped) && /authenticated INSERT on foundation\.members/.test(stopped));
    // The same for the server (0.8.2): a read on the table given to service_role by someone other than its owner makes 0012 stop,
    // naming it, with nothing applied; and so does a read on one column only. (0008 passes both: it asks only about visitors
    // and signed-in people.)
    for (const [what, right] of [['a right on the guest list', 'select'], ['a right on one column of the guest list', 'select (email)']]) {
      await db.query('savepoint other_grantor_server');
      let stoppedServer = '';
      try {
        await db.query('create role side_granter nologin');
        await db.query('grant usage on schema foundation to side_granter');
        await db.query(`grant ${right} on foundation.members to side_granter with grant option`);
        await db.query('grant side_granter to current_user');
        await db.query('set local role side_granter');
        await db.query(`grant ${right} on foundation.members to service_role`);
        await db.query('reset role');
        await applyFoundationMigrations(db, { version: ctx.version, mode: 'caller' });
      } catch (e) { stoppedServer = (e as Error).message; }
      finally { await db.query('rollback to savepoint other_grantor_server'); await db.query('reset role'); }
      E(`${what} given to the server by someone other than its owner makes 0012 stop, naming it, rather than leave the door open (${stoppedServer.replace(/^.*?foundation 0012: /, '').slice(0, 220) || 'NOT stopped'})`,
        /0012_close_the_doors\.sql/.test(stoppedServer) && /still held/.test(stoppedServer) && /service_role SELECT on foundation\.members/.test(stoppedServer));
    }
    // A column right given by the owner (on top of the table's four) must be gone after 0012 too: "all" takes column rights with it.
    await db.query('grant select (email), update (name) on foundation.members to service_role');
    const applied = await applyFoundationMigrations(db, { version: ctx.version, mode: 'caller' });
    // Since foundation 0.7.1 the run applies 0010 too (app addresses), and since 0.8.1 0011 (requests, leaving one app):
    // neither changes anything this block looks at. Since 0.8.2, 0012, which takes the server's rights on the guest list. Since 0.9.0,
    // 0014 (the sign-up hook), which this block doesn't look at.
    E(`0007 to 0014 apply over them (${applied.applied.join(', ') || 'none'})`, applied.applied.length === 7 && applied.applied.at(-1) === '0014_new_accounts_from_google.sql');

    // ── The people ──────────────────────────────────────────────────────────────────────────────────────────────
    const owner: Who = { label: 'the owner', sub: ctx.ownerSub, email: ctx.ownerEmail };
    const JOAN = at('joan.anderson'), JOHN = at('john.smith'), JANE = at('jane.doe'), YURI = at('yuri.yellow');
    const joan: Who = { label: 'Joan (Admin of the foundation)', sub: await addMadeUpSignIn(db, JOAN), email: JOAN };
    const john: Who = { label: 'John (a plain guest)', sub: await addMadeUpSignIn(db, JOHN), email: JOHN };
    const idOf = async (email: string) => (await one('select id from foundation.members where email = $1 and left_at is null', [email]))?.id as string;
    const logCount = async () => Number((await one('select count(*) as n from foundation.change_log')).n);
    const lastLine = async () => one('select kind, app, actor, subject, detail from foundation.change_log order by id desc limit 1');
    // As a signed-in visitor: one statement in a savepoint that is always rolled back. Rows changed, or the refusal.
    const as = async (who: Who, sql: string, params: unknown[] = [], role = 'authenticated'): Promise<Outcome> => {
      await db.query('savepoint as_visitor');
      try {
        await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claimsFor(who.sub, who.email))]);
        await db.query(`set local role ${role}`);
        return { rows: (await db.query(sql, params)).rowCount ?? 0 };
      } catch (e) { return { code: (e as { code?: string }).code ?? 'none', message: (e as Error).message }; }
      finally { await db.query('rollback to savepoint as_visitor'); await db.query('reset role'); await db.query("select set_config('request.jwt.claims', '', true)"); }
    };
    // A change through the one path, kept.
    const change = async (who: Who, kind: string, app: string | null, detail: unknown) => {
      await db.query('savepoint chg');
      try {
        await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claimsFor(who.sub, who.email))]);
        await db.query('set local role authenticated');
        const id = (await one('select public.request_change($1, $2, $3::jsonb) as id', [kind, app, JSON.stringify(detail)])).id as string;
        await db.query('release savepoint chg');
        return id;
      } catch (e) { await db.query('rollback to savepoint chg'); throw e; }
      finally { await db.query('reset role'); await db.query("select set_config('request.jwt.claims', '', true)"); }
    };

    // The legitimate door, positively: the owner whitelists Joan into the foundation as Admin, John into VehicleComparo and
    // Jane into the foundation as Members. Each is accepted and logged; Joan's copy of her foundation role then reads "admin".
    // Jane holds a foundation square, so Joan (manage_people there) may read her row: the leftover rules could then reach it.
    const before = await logCount();
    let joanLine: Record<string, unknown> = {};
    try {
      await change(owner, 'whitelist', 'foundation', { email: JOAN, name: 'Joan Anderson', role: 'admin' });
      joanLine = await lastLine();
      await change(owner, 'whitelist', 'vehiclecomparo', { email: JOHN, name: 'John Smith', role: 'member' });
      await change(owner, 'whitelist', 'foundation', { email: JANE, name: 'Jane Doe', role: 'member' });
    } catch (e) {
      E(`whitelisting through request_change still works (${describeDbError(e)})`, false);
      return;
    }
    const joanId = await idOf(JOAN), johnId = await idOf(JOHN), janeId = await idOf(JANE);
    const joanCopy = (await one('select role from foundation.members where id = $1', [joanId])).role;
    E(`whitelisting through request_change still works and is logged: three people, three lines (log ${before} → ${await logCount()}; Joan's line: ${joanLine.kind} ${joanLine.app}; her members.role copy: ${joanCopy})`,
      (await logCount()) === before + 3 && joanLine.kind === 'whitelist' && joanLine.app === 'foundation' && joanLine.subject === joanId && joanCopy === 'admin' && !!johnId && !!janeId);
    // A whitelisted person with no square, made as master (the table editor's way): a row nothing points at, so a delete
    // would not be stopped by a foreign key. This is the maintenance path, positively.
    const yuriId = (await one(`insert into public.members (email, name) values ($1, 'Yuri Yellow') returning id`, [YURI])).id as string;

    // Control: the leftover rule really would let Joan through (can_administer() is true for her), and she holds manage_people
    // in the foundation but not manage_guest_list. So a refusal below is the door being shut, not Joan being nobody.
    const ctlAsJoan = await (async () => {
      await db.query('savepoint ctl');
      try {
        await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claimsFor(joan.sub, joan.email))]);
        return await one(`select public.can_administer() as adm, foundation.can('foundation', 'manage_people') as mp, foundation.can('foundation', 'manage_guest_list') as mgl`);
      } finally { await db.query('rollback to savepoint ctl'); await db.query("select set_config('request.jwt.claims', '', true)"); }
    })();
    E(`control: Joan passes the leftover rule (can_administer: ${ctlAsJoan.adm}) and has manage_people in the foundation (${ctlAsJoan.mp}) but not manage_guest_list (${ctlAsJoan.mgl})`,
      ctlAsJoan.adm === true && ctlAsJoan.mp === true && ctlAsJoan.mgl === false);

    // ── The side door: every direct write, on the table and through the view, is refused (42501, permission denied) ──
    // Pinned to 42501 "permission denied": the right itself is gone, so no row rule is even consulted. (Zero rows would mean a
    // rule said no while the right was still there: not what this task promises.)
    const writes = (t: string): [string, string, unknown[]][] => [
      [`add a guest (${t})`, `insert into ${t} (email, name) values ($1, 'Made-up Side Door')`, [at('side.door')]],
      [`change Jane's email (${t})`, `update ${t} set email = $1 where id = $2`, [at('hijacked'), janeId]],
      [`change Jane's name (${t})`, `update ${t} set name = 'Renamed' where id = $1`, [janeId]],
      [`delete Jane outright (${t})`, `delete from ${t} where id = $1`, [janeId]],
      [`delete Yuri (no square) outright (${t})`, `delete from ${t} where id = $1`, [yuriId]],
    ];
    const ALL = [...writes('foundation.members'), ...writes('public.members')];
    for (const who of [joan, john]) {
      const wrong: string[] = [];
      for (const [label, sql, params] of ALL) {
        const r = await as(who, sql, params);
        if (!(r.code === '42501' && /permission denied/.test(r.message ?? ''))) wrong.push(`${label}: ${r.code ? `${r.code} ${(r.message ?? '').slice(0, 60)}` : `${r.rows} row(s) written`}`);
      }
      E(`${who.label} can't write the guest list directly: add, change an email, change a name, delete (someone with a square, someone without), on the table and through the view, each refused 42501 permission denied, before any row rule is asked (${ALL.length - wrong.length}/${ALL.length}${wrong.length ? `; wrong: ${wrong.join('; ')}` : ''})`, wrong.length === 0);
    }

    // ── Who holds what, read from the catalog ───────────────────────────────────────────────────────────────────
    const rules = (await db.query(`select polname from pg_policy where polrelid = 'foundation.members'::regclass and polcmd <> 'r' order by polname`)).rows.map((r) => r.polname as string);
    E(`no write rule is left on foundation.members: VehicleComparo's three are dropped and only the read rule remains (write rules: ${rules.join(', ') || 'none'})`, rules.length === 0);
    // MAINTAIN is new in Postgres 17: Supabase's "every right" for signed-in people carries it.
    const held = (await db.query(`select r || ' ' || p || ' on ' || t as h from unnest(array['public', 'anon', 'authenticated', 'service_role']) r, unnest(array['foundation.members', 'public.members']) t,
        unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) p
      where has_table_privilege(r, t, p) or (p in ('INSERT', 'UPDATE', 'REFERENCES') and has_any_column_privilege(r, t, p)) order by 1`)).rows.map((r) => r.h as string);
    E(`visitors, signed-in people and the server hold no right to change the guest list, on the table or the view, column rights included (${held.join(', ') || 'none'})`, held.length === 0);
    const kept = (await db.query(`select r || ' ' || p || ' on ' || t as h from (values ('authenticated', 'foundation.members', 'SELECT'), ('authenticated', 'public.members', 'SELECT')) v (r, t, p)
      where not has_table_privilege(r, t, p)`)).rows.map((r) => r.h as string);
    const serverColumns = (await one(`select string_agg(p, ',') as h from unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) p
      where has_any_column_privilege('service_role', 'foundation.members', p) or has_any_column_privilege('service_role', 'public.members', p)`)).h;
    E(`the column rights the owner gave the server (select on email, update on name) are gone too, with every other column right (${serverColumns ?? 'none'})`, serverColumns === null);
    E(`what stays: signed-in people still read (their own row, by the read rule) (missing: ${kept.join(', ') || 'none'})`, kept.length === 0);

    // ── The other real doors still work ─────────────────────────────────────────────────────────────────────────
    // Joan, a foundation Admin, whitelists someone into the foundation through the change path: accepted and logged.
    const n1 = await logCount();
    let viaPath = '';
    try { await change(joan, 'whitelist', 'foundation', { email: at('via.path'), name: 'Made-up Via Path', role: 'member' }); } catch (e) { viaPath = describeDbError(e); }
    const viaLine = await lastLine();
    E(`Joan adds a guest the right way, through request_change (manage_people in the foundation): accepted, one log line naming her (${viaPath || `log ${n1} → ${await logCount()}`})`,
      !viaPath && (await logCount()) === n1 + 1 && viaLine.kind === 'whitelist' && viaLine.actor === joanId);
    // John leaves through the change path: logged, his row a former guest, his name kept in history.
    const n2 = await logCount();
    let left = '';
    try { await change(john, 'leave', null, {}); } catch (e) { left = describeDbError(e); }
    const johnRow = await one('select email, name, former_name, left_at is not null as gone from foundation.members where id = $1', [johnId]);
    E(`John leaves through request_change('leave'): one log line, a former guest, his name kept as former_name (${left || `log ${n2} → ${await logCount()}; ${johnRow.name}, kept: ${johnRow.former_name}`})`,
      !left && (await logCount()) === n2 + 1 && johnRow.gone === true && johnRow.email === null && johnRow.former_name === 'John Smith');
    // K1: VehicleComparo's guard sits on the table live and refuses these when someone is signed in (not master). 0008 retires it.
    // Each is tried in its own savepoint (kept state would spoil the next), as the signed-in person, never as master.
    const tryKept = async (who: Who, kind: string, app: string | null, detail: unknown, rowOf: string) => {
      await db.query('savepoint k1');
      const n = await logCount();
      try {
        await change(who, kind, app, detail);
        const line = await lastLine();
        const row = await one('select left_at is not null as gone, role from foundation.members where id = $1', [rowOf]);
        return { ok: true as const, logged: (await logCount()) === n + 1, line, row: row as Record<string, unknown> };
      } catch (e) { return { ok: false as const, err: describeDbError(e) }; }
      finally { await db.query('rollback to savepoint k1'); }
    };
    // (the plain Member leave is John's, above; here an Admin leaves)
    const joanLeaves = await tryKept(joan, 'leave', null, {}, joanId);
    E(`signed in, Joan (a foundation Admin) leaves through request_change('leave'): accepted, one log line, a former guest (${joanLeaves.ok ? `logged ${joanLeaves.logged}, gone ${joanLeaves.row?.gone}` : joanLeaves.err})`,
      joanLeaves.ok && joanLeaves.logged && joanLeaves.row?.gone === true && joanLeaves.line.kind === 'leave');
    const joanSteps = await tryKept(joan, 'set_role', 'foundation', { member: joanId, role: 'member' }, joanId);
    E(`signed in, Joan steps herself down in the foundation (Admin to Member): accepted, logged, her members.role copy reads member (${joanSteps.ok ? `logged ${joanSteps.logged}, copy ${joanSteps.row?.role}` : joanSteps.err})`,
      joanSteps.ok && joanSteps.logged && joanSteps.row?.role === 'member' && joanSteps.line.kind === 'set_role');
    const handOver = await tryKept(owner, 'transfer_app_owner', 'foundation', { member: joanId }, joanId);
    const handedCopy = handOver.ok ? handOver.row?.role : null;
    E(`signed in, the platform owner hands the foundation to Joan through transfer_app_owner: accepted, logged, Joan's copy reads owner (${handOver.ok ? `logged ${handOver.logged}; copy ${handedCopy}` : handOver.err})`,
      handOver.ok && handOver.logged && handedCopy === 'owner' && handOver.line.kind === 'transfer_app_owner');
    const guardLeft = Number((await one(`select count(*) as n from pg_trigger where tgrelid = 'foundation.members'::regclass and tgname = 'members_guard' and not tgisinternal`)).n);
    E(`VehicleComparo's old guard (members_guard) is gone from the guest list after 0008: request_change's own rules replace it (${guardLeft} left)`, guardLeft === 0);

    // The maintenance path (master, as the dashboard's table editor and the Mac scripts): add, rename, remove a guest with no square.
    let maint = '';
    await db.query('savepoint maint');
    try {
      const m = (await one(`insert into public.members (email, name) values ($1, 'Made-up Maintenance') returning id`, [at('maintenance')])).id as string;
      const renamed = (await db.query(`update foundation.members set name = 'Made-up Maintenance, renamed' where id = $1`, [m])).rowCount;
      const removed = (await db.query('delete from public.members where id = $1', [m])).rowCount;
      if (renamed !== 1 || removed !== 1) maint = `renamed ${renamed}, removed ${removed}`;
      await db.query('release savepoint maint');
    } catch (e) { maint = describeDbError(e); await db.query('rollback to savepoint maint'); }
    E(`the owner's maintenance path (master) still adds, renames and removes a guest directly (${maint || 'all three'})`, !maint);

    // ── The published identity check says it too, and goes red when a right comes back ─────────────────────────
    const lineOf = (lines: string[]) => lines.find((l) => /may not add, change or remove guests directly/.test(l)) ?? 'no such line';
    const green = await checkFoundationIdentity(db, { userId: ctx.ownerSub, email: ctx.ownerEmail }, { appVersion: ctx.version });
    E(`the identity check's line on direct guest-list writes is green (${lineOf(green.lines).slice(0, 140)})`, /^✅/.test(lineOf(green.lines)));
    await db.query('savepoint regrant');
    try {
      await db.query('grant update on public.members to authenticated');
      const red = await checkFoundationIdentity(db, { userId: ctx.ownerSub, email: ctx.ownerEmail }, { appVersion: ctx.version });
      E(`...and red once signed-in people get update on the view back (${lineOf(red.lines).slice(0, 160)})`, /^❌/.test(lineOf(red.lines)) && /authenticated UPDATE on public\.members/.test(lineOf(red.lines)));
    } finally { await db.query('rollback to savepoint regrant'); }
  } catch (e) {
    expect(`guestlist11b (${describeDbError(e)})`, false);
  } finally {
    await db.query('rollback to savepoint guestlist11b');
  }
}
