// Block change0008 of the scratch suite (Ostiarch phase 1, Task 2): the one change path (request_change), the chained,
// tamper-evident change log, and declare(). Run from scripts/test-scratch.ts after 0008 is applied, inside the suite's
// one transaction; everything here is rolled back in its own savepoint before it returns.
// Made-up people only (Jane Doe, John Smith, Joan Anderson), with .invalid addresses built at run time.
// SUNSET(leaving-supabase): visitors are Supabase's authenticated role, signed in through request.jwt.claims (register entry 6).
import { createHash } from 'node:crypto';
import type pg from 'pg';
import { addMadeUpSignIn, describeDbError, handoverSql, openScratch, OWNERS, OWNERSHIP, PUBLIC_WRAPPERS } from '../src/db/index';
import { checkMigrationSafety } from '../src/checks/migration-safety';

type Expect = (label: string, pass: boolean) => void;
type Who = { label: string; sub: string; email: string };
type Reply = { id?: string; code?: string; message?: string };
const ZEROS = '0'.repeat(64);
const LOCK_KEY = "hashtext('foundation.change_log')";
// Messages are shown whole when short, else cut at a word boundary with an ellipsis (never mid-word).
const cut = (s: string, n = 110) => (s.length <= n ? s : `${s.slice(0, Math.max(s.lastIndexOf(' ', n), 1))}…`);

export async function change0008(db: pg.Client, expect: Expect, ctx: { ownerSub: string; ownerEmail: string; version: string }): Promise<void> {
  const E = (label: string, pass: boolean) => expect(`change0008: ${label}`, pass);
  await db.query('savepoint change0008');
  try {
    const at = (local: string) => [local, 'example.invalid'].join('@'); // built at run time: no address in this file
    const JANE = at('jane.doe'), JOHN = at('john.smith'), JOAN = at('joan.anderson'), NEWCOMER = at('new.comer');
    const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0] as Record<string, unknown>;
    const idOf = async (email: string) => (await one('select id from foundation.members where email = $1 and left_at is null', [email]))?.id as string;
    const signUp = async (email: string, name: string) => {
      const sub = await addMadeUpSignIn(db, email);
      await db.query('insert into public.members (email, name) values ($1, $2)', [email, name]);
      return sub;
    };
    const owner: Who = { label: 'the owner', sub: ctx.ownerSub, email: ctx.ownerEmail };
    const jane: Who = { label: 'Jane', sub: await signUp(JANE, 'Jane Doe'), email: JANE };
    const john: Who = { label: 'John', sub: await signUp(JOHN, 'John Smith'), email: JOHN };
    const joan: Who = { label: 'Joan', sub: await signUp(JOAN, 'Joan Anderson'), email: JOAN };
    const newcomerSub = await addMadeUpSignIn(db, NEWCOMER); // signed in, not yet on the guest list
    const stranger: Who = { label: 'a stranger', sub: await addMadeUpSignIn(db, at('stranger')), email: at('stranger') }; // signed in, never on the list
    const ownerId = await idOf(ctx.ownerEmail), janeId = await idOf(JANE), johnId = await idOf(JOHN), joanId = await idOf(JOAN);
    // The starting squares, set as master: Joan Admin of Palimpath only; Jane and John Members of VehicleComparo.
    await db.query(`insert into foundation.role_assignments (member_id, app, role) values ($1, 'palimpath', 'admin'), ($2, 'vehiclecomparo', 'member'), ($3, 'vehiclecomparo', 'member')`,
      [joanId, janeId, johnId]);

    const squaresOf = async (id: string) => ((await one(`select string_agg(app || ':' || role, ',' order by app) as s from foundation.role_assignments where member_id = $1`, [id]))?.s ?? '') as string;
    const logCount = async () => Number((await one('select count(*) as n from foundation.change_log')).n);
    const lastLine = async () => one('select id, actor, kind, app, subject, detail from foundation.change_log order by id desc limit 1');
    // Everything a change could touch, in one fingerprint: "nothing written" means this is unchanged.
    const state = async () => (await one(`select md5(concat_ws('|',
        (select string_agg(x::text, ',' order by x::text) from foundation.role_assignments x),
        (select string_agg(x::text, ',' order by x::text) from foundation.role_capabilities x),
        (select string_agg(x::text, ',' order by x::text) from foundation.roles x),
        (select string_agg(x::text, ',' order by x::text) from foundation.capabilities x),
        (select string_agg(x::text, ',' order by x::text) from foundation.apps x),
        (select string_agg(concat_ws(';', m.id, m.email, m.name, m.role, m.left_at), ',' order by m.id) from foundation.members m))) as h`)).h as string;

    // A change requested as a signed-in visitor, through the public doorway. Kept if accepted; the error's code and
    // words if refused (and then nothing of it is kept).
    const act = async (who: Who, kind: string, app: string | null, detail: unknown): Promise<Reply> => {
      await db.query('savepoint act');
      try {
        await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: who.sub, email: who.email })]);
        await db.query('set local role authenticated');
        const id = (await one('select public.request_change($1, $2, $3::jsonb) as id', [kind, app, JSON.stringify(detail)])).id as string;
        await db.query('reset role');
        await db.query("select set_config('request.jwt.claims', '', true)");
        await db.query('release savepoint act');
        return { id };
      } catch (e) {
        await db.query('rollback to savepoint act');
        return { code: (e as { code?: string }).code ?? 'none', message: (e as Error).message };
      }
    };
    // An accepted change: a log id back, exactly one more log line, and that line names the kind and the actor.
    let kept = 0; // accepted changes this block keeps (the ones tried inside a rolled-back savepoint don't count)
    const accepted = async (who: Who, whoId: string, kind: string, app: string | null, detail: unknown, keep = true) => {
      const before = await logCount();
      const r = await act(who, kind, app, detail);
      const after = await logCount();
      const line = r.id ? await lastLine() : undefined;
      const ok = !!r.id && after === before + 1 && String(line?.id) === r.id && line?.kind === kind && line?.actor === whoId;
      if (ok && keep) kept++;
      return { ok, r, line, words: r.id ? `log ${before} → ${after}` : `refused ${r.code}: ${cut(r.message ?? '', 100)}` };
    };
    // A refusal: SQLSTATE 42501 (or the code given), no address in the words, nothing written, nothing logged.
    const refusal = async (label: string, who: Who, kind: string, app: string | null, detail: unknown, words: RegExp, code = '42501') => {
      const before = { log: await logCount(), state: await state() };
      const r = await act(who, kind, app, detail);
      const after = { log: await logCount(), state: await state() };
      const ok = r.code === code && words.test(r.message ?? '') && !/@/.test(r.message ?? '') && after.log === before.log && after.state === before.state;
      return ok ? '' : `${label}: ${r.id ? `ACCEPTED (log ${r.id})` : `${r.code} "${cut(r.message ?? '', 90)}"`}${after.log !== before.log ? '; logged' : ''}${after.state !== before.state ? '; written' : ''}`;
    };
    const refusals = async (label: string, cases: [string, Who, string, string | null, unknown, RegExp, string?][]) => {
      const wrong: string[] = [];
      for (const [l, who, kind, app, detail, words, code] of cases) { const w = await refusal(l, who, kind, app, detail, words, code); if (w) wrong.push(w); }
      E(`${label} (${cases.length - wrong.length}/${cases.length} refused, nothing written, nothing logged${wrong.length ? `; wrong: ${wrong.join('; ')}` : ''})`, wrong.length === 0);
    };

    const base = await logCount(); // lines already there before this block changes anything
    // A try that is always rolled back: what it changes (and logs) is gone again afterwards.
    const trial = async (fn: () => Promise<void>) => {
      await db.query('savepoint trial');
      try { await fn(); } finally { await db.query('rollback to savepoint trial'); await db.query('release savepoint trial'); }
    };

    // ── Concurrency first, while this transaction holds no lock on the log (Review Focus 3) ───────────────────
    // Writes to the log take one advisory lock until the end of their transaction. Asked FIRST, because once a change
    // here is kept, this transaction holds that lock to its end. A second connection can't see this transaction's
    // uncommitted 0008 at all, so it can't call request_change itself: instead it sees the lock held while a change
    // is open here, and then holds the lock itself while a change here must wait (55P03 under a 1-second lock_timeout).
    let b: pg.Client | undefined;
    await db.query('savepoint concurrency');
    try {
      b = await openScratch();
      await b.query("set lock_timeout = '5s'");
      const pid = Number((await one('select pg_backend_pid() as p')).p);
      const seen = async () => Number((await b!.query(`select count(*) as n from pg_locks where pid = $1 and locktype = 'advisory' and granted and objsubid = 1
          and classid::bigint = ((${LOCK_KEY}::bigint >> 32) & 4294967295) and objid::bigint = (${LOCK_KEY}::bigint & 4294967295)`, [pid])).rows[0].n);
      const idle = await seen();
      await db.query('savepoint open_change');
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: owner.sub, email: owner.email })]);
      await db.query('set local role authenticated');
      await db.query(`select public.request_change('whitelist', 'vehiclecomparo', $1::jsonb)`, [JSON.stringify({ email: at('open.change'), name: 'Made-up Open', role: 'member' })]);
      const during = await seen();
      await db.query('rollback to savepoint open_change');
      const afterRollback = await seen();
      E(`while a request_change is open (uncommitted) here, a second connection sees this one holding the log's lock (before: ${idle}, during: ${during}, after rolling it back: ${afterRollback})`,
        idle === 0 && during === 1 && afterRollback === 0);
      await b.query('begin');
      await b.query(`select pg_advisory_xact_lock(${LOCK_KEY})`);
      const logBefore = await logCount();
      await db.query('savepoint must_wait');
      let waited: Reply = {};
      try {
        await db.query("set local lock_timeout = '1s'");
        await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: owner.sub, email: owner.email })]);
        await db.query('set local role authenticated');
        await db.query(`select public.request_change('whitelist', 'vehiclecomparo', $1::jsonb)`, [JSON.stringify({ email: at('must.wait'), name: 'Made-up Waiter', role: 'member' })]);
        waited = { id: 'went through' };
      } catch (e) { waited = { code: (e as { code?: string }).code, message: (e as Error).message }; }
      await db.query('rollback to savepoint must_wait');
      // A signed-in stranger is refused at once, while the lock is held: they never queue on it (finding 9).
      await db.query('savepoint stranger_wait');
      let strangerAsked: Reply = {};
      try {
        await db.query("set local lock_timeout = '1s'");
        await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: stranger.sub, email: stranger.email })]);
        await db.query('set local role authenticated');
        await db.query(`select public.request_change('whitelist', 'vehiclecomparo', $1::jsonb)`, [JSON.stringify({ email: at('stranger.asks'), name: 'Made-up Asker', role: 'member' })]);
        strangerAsked = { id: 'went through' };
      } catch (e) { strangerAsked = { code: (e as { code?: string }).code, message: (e as Error).message }; }
      await db.query('rollback to savepoint stranger_wait');
      E(`a signed-in stranger (not on the guest list) is refused at once while the log's lock is held, rather than queuing on it (${strangerAsked.code ?? strangerAsked.id}: ${cut(strangerAsked.message ?? '', 90)})`,
        strangerAsked.code === '42501' && /current guest/.test(strangerAsked.message ?? ''));
      await b.query('rollback');
      E(`while the second connection holds the log's lock, a request_change here waits for it rather than racing (${waited.code ?? waited.id}${waited.code ? `: ${cut(describeDbError(waited), 80)}` : ''}); both rolled back (log ${logBefore} → ${await logCount()})`,
        waited.code === '55P03' && (await logCount()) === logBefore);
    } catch (e) {
      E(`the log's lock across two connections (${describeDbError(e)})`, false);
    } finally { await db.query('rollback to savepoint concurrency'); await b?.end().catch(() => {}); }

    // ── Whitelisting (Review Focus 4) ─────────────────────────────────────────────────────────────────────────
    const membersNow = async () => Number((await one('select count(*) as n from foundation.members')).n);
    const w1 = await accepted(joan, joanId, 'whitelist', 'palimpath', { email: NEWCOMER, name: 'Made-up Newcomer', role: 'member' });
    const newcomerId = await idOf(NEWCOMER);
    const newcomer: Who = { label: 'the newcomer', sub: newcomerSub, email: NEWCOMER };
    E(`Joan (Admin of Palimpath) whitelists a new address into Palimpath as Member: accepted, one log line, the person exists with only that square (${w1.words}; ${newcomerId ? await squaresOf(newcomerId) : 'no person'})`,
      w1.ok && !!newcomerId && (await squaresOf(newcomerId)) === 'palimpath:member' && w1.line?.subject === newcomerId);
    const people = await membersNow();
    const w2 = await accepted(joan, joanId, 'whitelist', 'palimpath', { email: `  ${JANE.toUpperCase()} `, name: 'Another Name', role: 'member' });
    const janeName = (await one('select name from foundation.members where id = $1', [janeId])).name;
    E(`Joan whitelists Jane's address (capitals, spaces) already in VehicleComparo: accepted with the same reply shape, the same person now in both apps, no new row, her name untouched (${w2.words}; ${await squaresOf(janeId)}; ${people} → ${await membersNow()} rows)`,
      w2.ok && JSON.stringify(Object.keys(w1.r)) === JSON.stringify(Object.keys(w2.r)) && /^\d+$/.test(w2.r.id ?? '') && w2.line?.subject === janeId
      && (await squaresOf(janeId)) === 'palimpath:member,vehiclecomparo:member' && (await membersNow()) === people && janeName === 'Jane Doe');

    // 0001's check (email = lower(trim(email))) exists only where 0001 made the table: a legacy row may be capitalised, and is found, not duplicated.
    await trial(async () => {
      await db.query(`do $d$ declare c text; begin for c in select conname from pg_constraint where conrelid = 'foundation.members'::regclass and contype = 'c'
        and pg_get_constraintdef(oid) ~ 'lower' loop execute format('alter table foundation.members drop constraint %I', c); end loop; end $d$`);
      const legacyId = (await one('insert into foundation.members (email, name) values ($1, $2) returning id', [at('Larry.Legacy'), 'Larry Legacy'])).id as string;
      const rowsBefore = await membersNow();
      const w3 = await accepted(joan, joanId, 'whitelist', 'palimpath', { email: ` ${at('larry.legacy')} `, name: 'Another Name', role: 'member' }, false);
      E(`Joan whitelists the lower-case address of a legacy capitalised row: the existing person gets the square, no duplicate row, their name untouched (${w3.words}; ${rowsBefore} → ${await membersNow()} rows; ${await squaresOf(legacyId)})`,
        w3.ok && w3.line?.subject === legacyId && (await membersNow()) === rowsBefore && (await squaresOf(legacyId)) === 'palimpath:member'
        && (await one('select name from foundation.members where id = $1', [legacyId])).name === 'Larry Legacy');
    });

    // Two current rows that differ only in capitals: refuse (23505), never pick one; nothing written, nothing logged.
    await trial(async () => {
      await db.query(`do $d$ declare c text; begin for c in select conname from pg_constraint where conrelid = 'foundation.members'::regclass and contype = 'c'
        and pg_get_constraintdef(oid) ~ 'lower' loop execute format('alter table foundation.members drop constraint %I', c); end loop; end $d$`);
      await db.query('insert into foundation.members (email, name) values ($1, $2), ($3, $4)', [at('Dana.Dupe'), 'Dana Dupe', at('dana.dupe'), 'Dana Dupe Again']);
      await refusal('Joan whitelists an address held by two current rows that differ only in capitals', joan, 'whitelist', 'palimpath',
        { email: ` ${at('DANA.dupe')} `, name: 'Another Name', role: 'member' }, /differ only in capitals/, '23505')
        .then((wrong) => E(`Joan whitelists an address matching two current rows that differ only in capitals: refused 23505 with no address in the words, nothing written, nothing logged${wrong ? `; wrong: ${wrong}` : ''}`, !wrong));
    });

    // ── An Admin can't raise anyone's power, their own included (Review Focus 1) ──────────────────────────────
    // (Task 11b, Ruling NN: 'set_role on herself' moved to "Stepping yourself down" below. Was: Joan setting herself to Member was
    // refused, "your own role"; now stepping down to a lower role is allowed, and raising or moving sideways is refused there.)
    await refusals("Joan's attempts beyond an Admin of Palimpath", [
      ['set herself up to Steward-like power: give herself a role ranked above her own', joan, 'set_role', 'palimpath', { member: joanId, role: 'app_owner' }, /App owner|step yourself down/],
      ['set Jane to App owner', joan, 'set_role', 'palimpath', { member: janeId, role: 'app_owner' }, /App owner/],
      ['act in VehicleComparo', joan, 'whitelist', 'vehiclecomparo', { email: at('elsewhere'), name: 'Made-up Elsewhere', role: 'member' }, /this needs manage_people in vehiclecomparo/],
      ['tick a capability on a role', joan, 'role_capability', 'palimpath', { role: 'member', capability: 'read_log', on: true }, /this needs manage_roles in palimpath/],
      ['remove Jane from the guest list', joan, 'remove_from_guest_list', null, { member: janeId }, /this needs manage_guest_list in foundation/],
      ['add an app', joan, 'add_app', null, { id: 'joans_app', name: 'Made-up App', address: null }, /this needs manage_apps in foundation/],
      ['change a setting', joan, 'setting', 'palimpath', {}, /not yet \(design §5\.10\)/],
      ['an unknown kind', joan, 'make_me_owner', 'palimpath', {}, /unknown kind/i],
    ]);
    await refusals("Joan can't touch the App owner, or whitelist anyone as App owner", [
      ["demote the App owner (the owner's square in Palimpath)", joan, 'set_role', 'palimpath', { member: ownerId, role: 'member' }, /App owner/],
      ['take the App owner\'s square away', joan, 'set_role', 'palimpath', { member: ownerId, role: null }, /App owner/],
      ['whitelist a new address as App owner', joan, 'whitelist', 'palimpath', { email: at('would.be.owner'), name: 'Made-up Owner', role: 'app_owner' }, /App owner/],
    ]);
    const missingName = await refusal('whitelist with no name', joan, 'whitelist', 'palimpath', { email: at('nameless'), name: ' ', role: 'member' }, /name/, '22023');
    const missingNameKnown = await refusal("...and the same for an address that's already a guest", joan, 'whitelist', 'palimpath', { email: JOHN, name: ' ', role: 'member' }, /name/, '22023');
    E(`whitelisting checks its details before it looks anyone up, so a known and an unknown address are refused alike (${[missingName, missingNameKnown].filter(Boolean).join('; ') || 'both 22023, nothing written'})`,
      !missingName && !missingNameKnown);

    // ── Roles and their capabilities, by rank ─────────────────────────────────────────────────────────────────
    const steward = await accepted(owner, ownerId, 'new_role', 'palimpath', { role: 'steward', label: 'Steward', rank: 70 });
    E(`the platform owner makes a role in Palimpath (Steward, rank 70): accepted, one log line (${steward.words})`,
      steward.ok && Number((await one(`select count(*) as n from foundation.roles where app = 'palimpath' and role = 'steward' and rank = 70`)).n) === 1);
    // The other half of the rank rule: a role she may not give is also a role she may not take from someone.
    await trial(async () => {
      await db.query(`update foundation.role_assignments set role = 'steward' where member_id = $1 and app = 'palimpath'`, [janeId]);
      await refusals("Joan (Admin, rank 50) can't change or remove someone who holds a role ranked above hers (Jane, Steward, rank 70)", [
        ['move Jane from Steward down to Member', joan, 'set_role', 'palimpath', { member: janeId, role: 'member' }, /ranked above your own/],
        ["take Jane's square away", joan, 'set_role', 'palimpath', { member: janeId, role: null }, /ranked above your own/],
      ]);
    });
    await refusals('a new role at or above, or a role ranked above, the caller', [
      ['a new role ranked 100', owner, 'new_role', 'palimpath', { role: 'second_owner', label: 'Second owner', rank: 100 }, /below/],
      ['Joan gives Jane the Steward role, ranked above her own', joan, 'set_role', 'palimpath', { member: janeId, role: 'steward' }, /ranked above your own/],
    ]);
    const delegated = await accepted(owner, ownerId, 'role_capability', 'palimpath', { role: 'admin', capability: 'manage_roles', on: true });
    E(`the platform owner ticks manage_roles for Palimpath's Admins: accepted, one log line (${delegated.words})`, delegated.ok);
    await refusals('even with manage_roles, Joan works only on roles ranked below her own', [
      ['tick a capability on her own role', joan, 'role_capability', 'palimpath', { role: 'admin', capability: 'read_log', on: false }, /ranked below your own/],
      ['tick a capability on Steward', joan, 'role_capability', 'palimpath', { role: 'steward', capability: 'manage_people', on: true }, /ranked below your own/],
      ['make a role ranked as her own', joan, 'new_role', 'palimpath', { role: 'deputy', label: 'Deputy', rank: 50 }, /below/],
      ["the App owner's row", owner, 'role_capability', 'palimpath', { role: 'app_owner', capability: 'use', on: false }, /App owner/],
      ['an unregistered capability', owner, 'role_capability', 'palimpath', { role: 'member', capability: 'nope', on: true }, /registered/, '22023'],
    ]);
    // manage_guest_list and manage_apps stay the foundation App owner's (final review M3): never ticked onto any role, even by
    // the platform owner, since remove_from_guest_list has no rank guard (such an Admin could remove peer Admins).
    await refusals("the platform owner's own two powers are never ticked onto another role", [
      ["the platform owner ticks manage_guest_list onto foundation's Admin", owner, 'role_capability', 'foundation', { role: 'admin', capability: 'manage_guest_list', on: true }, /stays the App owner's/],
      ["...or manage_apps onto foundation's Member", owner, 'role_capability', 'foundation', { role: 'member', capability: 'manage_apps', on: true }, /stays the App owner's/],
    ]);
    await trial(async () => {
      const off = await accepted(owner, ownerId, 'role_capability', 'foundation', { role: 'admin', capability: 'manage_apps', on: false }, false);
      E(`...untick is still accepted (taking a power away is never asked) (${off.words})`, off.ok);
    });
    await trial(async () => {
      // Sabotage: apply_role_capability without the rule (cut out between its markers): the owner's tick now goes through.
      const def = (await one(`select pg_get_functiondef('foundation.apply_role_capability(text, jsonb)'::regprocedure) as d`)).d as string;
      const cutDef = def.replace(/-- M3 owner-only powers: begin[\s\S]*?-- M3 owner-only powers: end/, '');
      await db.query(cutDef);
      const through = await accepted(owner, ownerId, 'role_capability', 'foundation', { role: 'admin', capability: 'manage_guest_list', on: true }, false);
      const ticked = Number((await one(`select count(*) as n from foundation.role_capabilities where app = 'foundation' and role = 'admin' and capability = 'manage_guest_list'`)).n);
      E(`...sabotage: with that rule cut out of apply_role_capability (${cutDef !== def ? 'cut' : 'NOT cut: markers missing'}), the tick goes through (${through.words}; ticked ${ticked})`,
        cutDef !== def && through.ok && ticked === 1);
    });
    const below = await accepted(joan, joanId, 'role_capability', 'palimpath', { role: 'member', capability: 'read_log', on: true });
    E(`with manage_roles, Joan ticks read_log for Members, ranked below her (${below.words})`, below.ok);
    // Part C (Task 11b), as the owner ruled (C1, fix round 1): the rank rule is "above" only. An Admin gives and takes roles up to
    // her own rank, so she MAY make or unmake a peer Admin; only a role ranked above hers is out of reach. (11b first made it
    // "at or above", like new_role and role_capability; the approved design says "above", so that was put back.)
    const equal = await accepted(joan, joanId, 'set_role', 'palimpath', { member: newcomerId, role: 'admin' });
    E(`Joan (Admin, rank 50) may make the newcomer Admin, her own rank (${equal.words}; newcomer: ${await squaresOf(newcomerId)})`, equal.ok && (await squaresOf(newcomerId)) === 'palimpath:admin');
    await refusals('Joan (Admin, rank 50) gives no role ranked above her own, by set_role or by whitelist', [
      ['give the newcomer Steward, rank 70', joan, 'set_role', 'palimpath', { member: newcomerId, role: 'steward' }, /ranked above your own/],
      ['whitelist a new address straight in as Steward, rank 70', joan, 'whitelist', 'palimpath', { email: at('over.reach'), name: 'Made-up Overreach', role: 'steward' }, /ranked above your own/],
    ]);
    // The log says what a role was before (Task 9 fix, Ruling JJ): from_role, null when there was no square. The hash covers detail.
    const fromRole = (line: Record<string, unknown> | undefined) => JSON.stringify(line?.detail);
    E(`a role change logs the role it had (the newcomer's Member to Admin: ${fromRole(equal.line)})`, fromRole(equal.line) === '{"role":"admin","from_role":"member"}');
    // A first role for someone else, by member ID (final review C1). The directory hands every guest every guest's ID, so a first
    // square by ID would let any Admin pull any guest into her app, and then read their email there. So it is given only to
    // someone the caller may already see (the platform owner; or manage_people in another app the person has a role in).
    // Anyone else is added by typing their email (whitelist), which hides whether they were already a guest.
    // (Task 9's line here, Ruling JJ, had Joan give John a first role; it pinned the hole as intended, and is reversed.)
    await trial(async () => {
      const first = await accepted(owner, ownerId, 'set_role', 'palimpath', { member: johnId, role: 'member' }, false);
      E(`a first role, with no square before, logs from_role null (the platform owner gives John a first role in Palimpath: ${fromRole(first.line)})`, first.ok && fromRole(first.line) === '{"role":"member","from_role":null}');
    });
    await refusals('an Admin gives a first role by member ID only to someone she can already see; anyone else she whitelists by email (C1)', [
      ['Joan (Admin of Palimpath only) gives John (a guest only in VehicleComparo) a first role in Palimpath', joan, 'set_role', 'palimpath', { member: johnId, role: 'member' }, /whitelist them by email/],
      ['...or a first role she could otherwise give, Admin', joan, 'set_role', 'palimpath', { member: johnId, role: 'admin' }, /whitelist them by email/],
    ]);
    await trial(async () => {
      // Joan is made an Admin of VehicleComparo too, as master: she now sees John there, so she may add him to Palimpath by ID.
      await db.query(`insert into foundation.role_assignments (member_id, app, role) values ($1, 'vehiclecomparo', 'admin')`, [joanId]);
      const cross = await accepted(joan, joanId, 'set_role', 'palimpath', { member: johnId, role: 'member' }, false);
      E(`...while an Admin who already sees him through another app (Joan, Admin of VehicleComparo as well) may (${cross.words}; John ${await squaresOf(johnId)}; ${fromRole(cross.line)})`,
        cross.ok && (await squaresOf(johnId)) === 'palimpath:member,vehiclecomparo:member' && fromRole(cross.line) === '{"role":"member","from_role":null}');
    });
    await trial(async () => {
      // Sabotage: apply_set_role without the first-square rule (cut out between its markers). Joan's refused request now goes through,
      // so the rule, not something else, is what refuses it.
      const def = (await one(`select pg_get_functiondef('foundation.apply_set_role(text, jsonb)'::regprocedure) as d`)).d as string;
      const cutDef = def.replace(/-- C1 first-square rule: begin[\s\S]*?-- C1 first-square rule: end/, '');
      await db.query(cutDef);
      const through = await accepted(joan, joanId, 'set_role', 'palimpath', { member: johnId, role: 'member' }, false);
      E(`...sabotage: with the first-square rule cut out of apply_set_role (${cutDef !== def ? 'cut' : 'NOT cut: markers missing'}), Joan's request goes through (${through.words}; John ${await squaresOf(johnId)})`,
        cutDef !== def && through.ok && (await squaresOf(johnId)).includes('palimpath:member'));
    });
    const lower = await accepted(joan, joanId, 'set_role', 'palimpath', { member: newcomerId, role: 'member' });
    E(`a role change logs the role it had (Admin to Member: ${fromRole(lower.line)}), and the chain still verifies (${JSON.stringify(await one('select ok, first_bad from foundation.verify_change_log()'))})`,
      lower.ok && fromRole(lower.line) === '{"role":"member","from_role":"admin"}' && (await one('select ok from foundation.verify_change_log()')).ok === true);
    // An Admin with manage_roles never hands out a capability she doesn't hold herself (finding 3).
    await trial(async () => {
      await db.query(`insert into foundation.capabilities (app, capability, label) values ('palimpath', 'set_ai_cap', 'Set the AI cap')`);
      await db.query(`insert into foundation.role_capabilities (app, role, capability) values ('palimpath', 'app_owner', 'set_ai_cap')`);
      await refusals("Joan (manage_roles, but not set_ai_cap) can't tick set_ai_cap onto Members", [
        ['tick a capability she does not hold', joan, 'role_capability', 'palimpath', { role: 'member', capability: 'set_ai_cap', on: true }, /give a role set_ai_cap in palimpath, because you don't hold it/],
      ]);
      const ticks = async (cap: string) => Number((await one(`select count(*) as n from foundation.role_capabilities where app = 'palimpath' and role = 'member' and capability = $1`, [cap])).n);
      const mine = await accepted(joan, joanId, 'role_capability', 'palimpath', { role: 'member', capability: 'manage_people', on: true }, false);
      await db.query(`insert into foundation.role_capabilities (app, role, capability) values ('palimpath', 'member', 'set_ai_cap')`);
      const away = await accepted(joan, joanId, 'role_capability', 'palimpath', { role: 'member', capability: 'set_ai_cap', on: false }, false);
      const byOwner = await accepted(owner, ownerId, 'role_capability', 'palimpath', { role: 'admin', capability: 'set_ai_cap', on: true }, false);
      E(`...but she may tick one she holds (manage_people), take one away that she doesn't hold (set_ai_cap, off a lower role), and the platform owner ticks any registered one (${mine.words}; ${away.words}; ${byOwner.words})`,
        mine.ok && (await ticks('manage_people')) === 1 && away.ok && (await ticks('set_ai_cap')) === 0 && byOwner.ok);
    });
    const removed = await accepted(owner, ownerId, 'set_role', 'vehiclecomparo', { member: johnId, role: null });
    E(`a null role takes the square away (John in VehicleComparo: ${removed.words}; squares left: ${(await squaresOf(johnId)) || 'none'})`, removed.ok && (await squaresOf(johnId)) === '');
    E(`...and the line says what he had (${fromRole(removed.line)})`, fromRole(removed.line) === '{"role":null,"from_role":"member"}');

    // ── Stepping yourself down (Task 11b, the owner's Ruling NN, 12 Dec) ───────────────────────────────────────
    // A person may change their OWN role in an app only to a role ranked strictly lower there. No capability is needed (it grants
    // nothing, and can't lock anyone out); upward and sideways are refused; an App owner hands over instead; removing your own
    // square is "Leave the guest list". Logged like every change, with from_role.
    await trial(async () => {
      const down = await accepted(joan, joanId, 'set_role', 'palimpath', { member: joanId, role: 'member' }, false);
      E(`Joan (Admin of Palimpath) steps herself down to Member: accepted, one log line naming her as actor and subject, from_role admin (${down.words}; ${fromRole(down.line)}; Joan ${await squaresOf(joanId)})`,
        down.ok && down.line?.subject === joanId && fromRole(down.line) === '{"role":"member","from_role":"admin"}' && (await squaresOf(joanId)) === 'palimpath:member');
    });
    await trial(async () => {
      // A same-rank role, so "sideways" can be asked: Peer, rank 50 like Admin. Made as master.
      await db.query(`insert into foundation.roles (app, role, label, rank) values ('palimpath', 'peer', 'Peer', 50)`);
      await refusals('nobody raises their own role or moves it sideways', [
        ['Jane (Member of VehicleComparo) makes herself Admin', jane, 'set_role', 'vehiclecomparo', { member: janeId, role: 'admin' }, /only step yourself down/],
        ['Joan (Admin of Palimpath) moves herself to Peer, the same rank', joan, 'set_role', 'palimpath', { member: joanId, role: 'peer' }, /only step yourself down/],
        ['Joan moves herself to Steward, ranked above', joan, 'set_role', 'palimpath', { member: joanId, role: 'steward' }, /only step yourself down/],
        ['John (no square in Palimpath) gives himself a role there', john, 'set_role', 'palimpath', { member: johnId, role: 'member' }, /only step yourself down/],
        ['the owner (App owner of VehicleComparo) steps down to Admin', owner, 'set_role', 'vehiclecomparo', { member: ownerId, role: 'admin' }, /App owner can't step down: hand .*over .*transfer_app_owner/],
        ['Joan takes her own Palimpath square away', joan, 'set_role', 'palimpath', { member: joanId, role: null }, /Leave the guest list/],
        ['Jane takes her own VehicleComparo square away', jane, 'set_role', 'vehiclecomparo', { member: janeId, role: null }, /Leave the guest list/],
        ['Joan steps down to a role Palimpath does not have', joan, 'set_role', 'palimpath', { member: joanId, role: 'no_such_role' }, /no role named/, '22023'],
        ['Joan whitelists her own address into Palimpath as Member', joan, 'whitelist', 'palimpath', { email: JOAN, name: 'Joan Anderson', role: 'member' }, /whitelisting never changes your own role/],
      ]);
    });
    await trial(async () => {
      // No capability needed: Jane holds a custom role ranked above Member in VehicleComparo (Reviewer, 20, given as master) and
      // no manage_people anywhere; she may still step down to Member.
      await db.query(`insert into foundation.roles (app, role, label, rank) values ('vehiclecomparo', 'reviewer', 'Reviewer', 20)`);
      await db.query(`insert into foundation.role_capabilities (app, role, capability) values ('vehiclecomparo', 'reviewer', 'use')`); // holds what Member holds
      await db.query(`update foundation.role_assignments set role = 'reviewer' where member_id = $1 and app = 'vehiclecomparo'`, [janeId]);
      const caps = await one(`select foundation.can('vehiclecomparo', 'manage_people') as mp from (select set_config('request.jwt.claims', $1, true)) x`, [JSON.stringify({ sub: jane.sub, email: jane.email })]);
      await db.query("select set_config('request.jwt.claims', '', true)");
      const step = await accepted(jane, janeId, 'set_role', 'vehiclecomparo', { member: janeId, role: 'member' }, false);
      E(`Jane (Reviewer, no manage_people: ${caps.mp}) steps herself down to Member with no extra capability: accepted and logged, from_role reviewer (${step.words}; ${fromRole(step.line)})`,
        caps.mp === false && step.ok && fromRole(step.line) === '{"role":"member","from_role":"reviewer"}' && (await squaresOf(janeId)).split(',').includes('vehiclecomparo:member'));
    });

    // ── You can't give what you don't have (fix round 1, I2) ───────────────────────────────────────────────────
    // Rank and capabilities are independent: the owner may tick a capability onto a lower-ranked role that a higher one lacks.
    // So stepping down, or giving someone a role, must stay inside the caller's own capabilities in that app. Treasurer (rank 20)
    // holds 'audit', which Admin (rank 50) does not; Helper (rank 20) holds only what Member holds. Made as master.
    await trial(async () => {
      await db.query(`insert into foundation.capabilities (app, capability, label) values ('palimpath', 'audit', 'Audit the books')`);
      await db.query(`insert into foundation.role_capabilities (app, role, capability) values ('palimpath', 'app_owner', 'audit')`);
      await db.query(`insert into foundation.roles (app, role, label, rank) values ('palimpath', 'treasurer', 'Treasurer', 20), ('palimpath', 'helper', 'Helper', 20)`);
      await db.query(`insert into foundation.role_capabilities (app, role, capability) values ('palimpath', 'treasurer', 'use'), ('palimpath', 'treasurer', 'audit'), ('palimpath', 'helper', 'use')`);
      const joanAudit = (await one(`select foundation.can('palimpath', 'audit') as a from (select set_config('request.jwt.claims', $1, true)) x`, [JSON.stringify({ sub: joan.sub, email: joan.email })])).a;
      await db.query("select set_config('request.jwt.claims', '', true)");
      E(`control: Joan (Admin of Palimpath) lacks 'audit' (${joanAudit}), which Treasurer, ranked below her, holds`, joanAudit === false);
      // John is given a Palimpath square first, as master, so Joan can see him (a first square by member ID is C1's, above).
      await db.query(`insert into foundation.role_assignments (member_id, app, role) values ($1, 'palimpath', 'member')`, [johnId]);
      await refusals("an Admin can't step down into, or give someone, a lower-ranked role that holds a power she lacks", [
        ['Joan steps down to Treasurer (audit)', joan, 'set_role', 'palimpath', { member: joanId, role: 'treasurer' }, /powers you don't have in palimpath \(audit\)/],
        ['Joan gives John Treasurer (audit)', joan, 'set_role', 'palimpath', { member: johnId, role: 'treasurer' }, /powers you don't have in palimpath \(audit\)/],
        ['Joan whitelists a new address as Treasurer', joan, 'whitelist', 'palimpath', { email: at('would.be.treasurer'), name: 'Made-up Treasurer', role: 'treasurer' }, /powers you don't have in palimpath \(audit\)/],
      ]);
      const toHelper = await accepted(joan, joanId, 'set_role', 'palimpath', { member: johnId, role: 'helper' }, false);
      E(`a role whose powers she holds is fine: Joan gives John Helper, ranked below her and holding only 'use' (${toHelper.words})`, toHelper.ok && (await squaresOf(johnId)).includes('palimpath:helper'));
      // Taking a role away is not asked: Joan removes John's Treasurer square, which she could not have given.
      await db.query(`update foundation.role_assignments set role = 'treasurer' where member_id = $1 and app = 'palimpath'`, [johnId]);
      const takeAway = await accepted(joan, joanId, 'set_role', 'palimpath', { member: johnId, role: null }, false);
      E(`taking a role away is not affected: Joan removes John's Treasurer square, which she could not have given (${takeAway.words}; John ${(await squaresOf(johnId)) || 'none'})`, takeAway.ok && !(await squaresOf(johnId)).includes('palimpath'));
      const selfHelper = await accepted(joan, joanId, 'set_role', 'palimpath', { member: joanId, role: 'helper' }, false);
      E(`...and Joan may step herself down to Helper (${selfHelper.words}; Joan ${await squaresOf(joanId)})`, selfHelper.ok && (await squaresOf(joanId)).includes('palimpath:helper'));
      const byOwner = await accepted(owner, ownerId, 'set_role', 'palimpath', { member: johnId, role: 'treasurer' }, false);
      E(`the platform owner (every capability) gives Treasurer all the same (${byOwner.words}; John ${await squaresOf(johnId)})`, byOwner.ok && (await squaresOf(johnId)).includes('palimpath:treasurer'));
    });
    // Two more cases of "you can't give what you don't have" (final review, 11b-m2), both refused, nothing written or logged.
    await trial(async () => {
      // A retired app: can() says no to everyone there, so stepping down (which asks no capability) meets the subset rule and stops.
      await db.query(`update foundation.apps set status = 'retired' where id = 'palimpath'`);
      await refusals('in a retired app, and for a caller with no square in the app, nothing is given', [
        ['Joan (Admin of Palimpath, now retired) steps herself down to Member', joan, 'set_role', 'palimpath', { member: joanId, role: 'member' }, /powers you don't have in palimpath/],
        ['John (no square in Palimpath) gives himself Member there', john, 'set_role', 'palimpath', { member: johnId, role: 'member' }, /only step yourself down|powers you don't have/],
        ['Jane (no square in foundation) gives herself Member there', jane, 'set_role', 'foundation', { member: janeId, role: 'member' }, /only step yourself down|powers you don't have/],
      ]);
    });

    // ── An Admin of one app does nothing in another (Task 11b, Part C) ─────────────────────────────────────────
    await trial(async () => {
      await db.query(`update foundation.role_assignments set role = 'admin' where member_id = $1 and app = 'vehiclecomparo'`, [janeId]);
      await refusals('Jane, Admin of VehicleComparo (and only a Member of Palimpath), changes nothing in Palimpath', [
        ['whitelist into Palimpath', jane, 'whitelist', 'palimpath', { email: at('cross.app'), name: 'Made-up Cross', role: 'member' }, /this needs manage_people in palimpath/],
        ["set John's role in Palimpath", jane, 'set_role', 'palimpath', { member: johnId, role: 'member' }, /this needs manage_people in palimpath/],
        ['create a role in Palimpath', jane, 'new_role', 'palimpath', { role: 'sneaky', label: 'Sneaky', rank: 5 }, /this needs manage_roles in palimpath/],
        ['change a capability in Palimpath', jane, 'role_capability', 'palimpath', { role: 'member', capability: 'read_log', on: false }, /this needs manage_roles in palimpath/],
      ]);
    });

    // ── App owners and the platform owner (Review Focus 5) ────────────────────────────────────────────────────
    const handed = await accepted(owner, ownerId, 'transfer_app_owner', 'palimpath', { member: joanId });
    E(`the platform owner hands Palimpath to Joan: she is its App owner and the owner its Admin (${handed.words}; Joan ${await squaresOf(joanId)}; owner ${await squaresOf(ownerId)})`,
      handed.ok && (await squaresOf(joanId)) === 'palimpath:app_owner' && (await squaresOf(ownerId)) === 'foundation:app_owner,palimpath:admin,vehiclecomparo:app_owner'
      && handed.line?.subject === joanId);
    await db.query('savepoint second_owner');
    let second = '';
    try { await db.query(`update foundation.role_assignments set role = 'app_owner' where member_id = $1 and app = 'palimpath'`, [janeId]); } catch (e) { second = (e as { code?: string }).code ?? 'none'; }
    await db.query('rollback to savepoint second_owner');
    E(`a second App owner of Palimpath, made directly as master, is refused by the one-App-owner index (${second || 'NOT refused'})`, second === '23505');
    // (Task 11b, Ruling NN: was "nobody demotes themselves", /your own role/. Now an App owner can't step down, only hand over; and
    // nobody removes their own square through set_role. The refusals' words say so.)
    await refusals('an App owner never steps down (they hand over), and only the App owner (or the platform owner) hands an app over', [
      ['the platform owner sets their own role in foundation', owner, 'set_role', 'foundation', { member: ownerId, role: 'admin' }, /App owner can't step down: hand .*over .*transfer_app_owner/],
      // An App owner removing their own square hears the hand-over sentence first (they couldn't leave either, until they hand over).
      ['...or takes their own foundation square away', owner, 'set_role', 'foundation', { member: ownerId, role: null }, /App owner can't step down: hand .*over .*transfer_app_owner/],
      ['Jane hands Palimpath to herself', jane, 'transfer_app_owner', 'palimpath', { member: janeId }, /App owner of palimpath/],
      ['Joan (an App owner) hands over foundation', joan, 'transfer_app_owner', 'foundation', { member: joanId }, /platform owner/],
      ['the platform owner removes Joan, an App owner, from the guest list', owner, 'remove_from_guest_list', null, { member: joanId }, /hand the app over/],
    ]);
    // An app with no App owner (its row removed as master): nobody can claim it, but the platform owner can fill it. The
    // null from "me = old_owner" must read as "not the owner", never as "allowed" (finding 1).
    await trial(async () => {
      await db.query(`delete from foundation.role_assignments where app = 'vehiclecomparo' and role = 'app_owner'`);
      const ownerless = Number((await one(`select count(*) as n from foundation.role_assignments where app = 'vehiclecomparo' and role = 'app_owner'`)).n);
      await refusals(`in an ownerless app (${ownerless} App owners), a plain member or an outsider can't make themselves its App owner`, [
        ['Jane, a Member of VehicleComparo', jane, 'transfer_app_owner', 'vehiclecomparo', { member: janeId }, /only the App owner of vehiclecomparo, or the platform owner/],
        ['Joan, an Admin of Palimpath with no square there', joan, 'transfer_app_owner', 'vehiclecomparo', { member: joanId }, /only the App owner of vehiclecomparo, or the platform owner/],
      ]);
      const filled = await accepted(owner, ownerId, 'transfer_app_owner', 'vehiclecomparo', { member: janeId }, false);
      E(`...while the platform owner may still give it one (${filled.words}; Jane ${await squaresOf(janeId)}; from: ${JSON.stringify(filled.line?.detail)})`,
        filled.ok && (await squaresOf(janeId)) === 'palimpath:member,vehiclecomparo:app_owner' && JSON.stringify(filled.line?.detail) === '{"from":null}');
    });
    // Handing over, positively.
    await trial(async () => {
      const own = await accepted(joan, joanId, 'transfer_app_owner', 'palimpath', { member: janeId }, false);
      E(`an App owner who is not the platform owner (Joan) hands her own app to Jane: Jane is its App owner, Joan its Admin, the line names who it was from (${own.words}; Jane ${await squaresOf(janeId)}; Joan ${await squaresOf(joanId)})`,
        own.ok && (await squaresOf(janeId)) === 'palimpath:app_owner,vehiclecomparo:member' && (await squaresOf(joanId)) === 'palimpath:admin'
        && own.line?.subject === janeId && (own.line?.detail as { from?: string })?.from === joanId);
    });
    // Handing an app over reaches the same hole as a first role (C1): the old App owner becomes its Admin and the new one has a
    // role there, so she could read their email. So a non-platform App owner hands an app only to someone she can already see.
    await trial(async () => {
      // Joan is App owner of Palimpath (handed above, as the platform owner). John is a guest only in VehicleComparo: she can't see him.
      await refusals('an App owner who is not the platform owner hands her app only to someone she can already see (C1, hand-over)', [
        ['Joan hands Palimpath to John, who has no square in any app she manages', joan, 'transfer_app_owner', 'palimpath', { member: johnId }, /hand an app only to someone already in one of your apps/],
      ]);
      // Positive: once John has a square in Palimpath (set as master), she sees him, and the hand-over goes through.
      await db.query(`insert into foundation.role_assignments (member_id, app, role) values ($1, 'palimpath', 'member')`, [johnId]);
      const seen = await accepted(joan, joanId, 'transfer_app_owner', 'palimpath', { member: johnId }, false);
      E(`...while someone who already has a square in her app (John, a Member of Palimpath) may be handed it (${seen.words}; John ${await squaresOf(johnId)}; Joan ${await squaresOf(joanId)})`,
        seen.ok && (await squaresOf(johnId)).split(',').includes('palimpath:app_owner') && (await squaresOf(joanId)) === 'palimpath:admin');
    });
    await trial(async () => {
      // Sabotage: apply_transfer_app_owner without the rule (cut out between its markers). Joan's refused hand-over now goes through.
      const def = (await one(`select pg_get_functiondef('foundation.apply_transfer_app_owner(text, jsonb)'::regprocedure) as d`)).d as string;
      const cutDef = def.replace(/-- C1 hand-over rule: begin[\s\S]*?-- C1 hand-over rule: end/, '');
      await db.query(cutDef);
      const through = await accepted(joan, joanId, 'transfer_app_owner', 'palimpath', { member: johnId }, false);
      E(`...sabotage: with the hand-over rule cut out of apply_transfer_app_owner (${cutDef !== def ? 'cut' : 'NOT cut: markers missing'}), Joan's hand-over to John goes through (${through.words}; John ${await squaresOf(johnId)})`,
        cutDef !== def && through.ok && (await squaresOf(johnId)).includes('palimpath:app_owner'));
    });
    await trial(async () => {
      const roleCopy = async (id: string) => (await one('select role from foundation.members where id = $1', [id])).role as string;
      const copiesBefore = `${await roleCopy(ownerId)}/${await roleCopy(janeId)}`;
      const plat = await accepted(owner, ownerId, 'transfer_app_owner', 'foundation', { member: janeId }, false);
      const copiesAfter = `${await roleCopy(ownerId)}/${await roleCopy(janeId)}`;
      E(`the platform owner hands over the foundation to Jane: she is its App owner, the old owner its Admin, and members.role follows (owner/Jane ${copiesBefore} → ${copiesAfter}; ${plat.words}; Jane ${await squaresOf(janeId)})`,
        plat.ok && copiesBefore === 'owner/member' && copiesAfter === 'admin/owner' && (await squaresOf(janeId)).split(',').includes('foundation:app_owner')
        && (await squaresOf(ownerId)).split(',').includes('foundation:admin'));
    });
    await refusals('handing over an app that does not exist, or none', [
      ['an app id nobody has', owner, 'transfer_app_owner', 'no_such_app', { member: janeId }, /id of an app that exists/, '22023'],
      ['no app at all', owner, 'transfer_app_owner', null, { member: janeId }, /id of an app that exists/, '22023'],
    ]);
    const gone = await accepted(owner, ownerId, 'remove_from_guest_list', null, { member: johnId });
    const johnRow = await one('select email, left_at from foundation.members where id = $1', [johnId]);
    E(`the platform owner removes John from the guest list: one log line, a former guest with no squares (${gone.words}; left: ${johnRow.left_at !== null}; email kept: ${johnRow.email !== null}; squares: ${(await squaresOf(johnId)) || 'none'})`,
      gone.ok && johnRow.left_at !== null && johnRow.email === null && (await squaresOf(johnId)) === '' && gone.line?.subject === johnId);
    const app = await accepted(owner, ownerId, 'add_app', null, { id: 'scratch_app', name: 'Made-up App', address: null });
    const made = await one(`select (select count(*) from foundation.roles where app = 'scratch_app') as roles, (select count(*) from foundation.capabilities where app = 'scratch_app') as caps,
        (select string_agg(role || ':' || capability, ',' order by role, capability) from foundation.role_capabilities where app = 'scratch_app') as ticks,
        (select string_agg(member_id::text || ':' || role, ',') from foundation.role_assignments where app = 'scratch_app') as squares`);
    E(`the platform owner adds an app: its row, three roles, four capabilities, the default ticks, and the owner its App owner (${app.words}; ${made.roles} roles, ${made.caps} capabilities, ${made.ticks})`,
      app.ok && app.line?.app === 'scratch_app' && Number(made.roles) === 3 && Number(made.caps) === 4 && made.squares === `${ownerId}:app_owner`
      && made.ticks === 'admin:manage_people,admin:read_log,admin:use,app_owner:manage_people,app_owner:manage_roles,app_owner:read_log,app_owner:use,member:use');
    const dup = await refusal('an app id already taken', owner, 'add_app', null, { id: 'palimpath', name: 'Again', address: null }, /already/, '22023');
    E(`adding an app whose id is taken is refused, nothing written (${dup || '22023'})`, !dup);

    // ── Leaving through the one path (controller's ruling A) ──────────────────────────────────────────────────
    const left = await accepted(jane, janeId, 'leave', null, {});
    const janeRow = await one('select email, name, left_at from foundation.members where id = $1', [janeId]);
    E(`Jane leaves through request_change('leave'): one log line naming her and no address, her squares gone, her row a former guest (${left.words}; ${JSON.stringify(left.line?.detail)}; squares: ${(await squaresOf(janeId)) || 'none'})`,
      left.ok && left.line?.subject === janeId && JSON.stringify(left.line?.detail) === '{}' && (await squaresOf(janeId)) === ''
      && janeRow.left_at !== null && janeRow.email === null && janeRow.name === 'Former guest');
    await refusals('leaving: the platform owner can\'t, and nobody can name someone else', [
      ['the platform owner leaves', owner, 'leave', null, {}, /hand the app over/],
      ['the newcomer "leaves" naming the owner', newcomer, 'leave', null, { member: ownerId }, /only leave yourself/],
    ]);

    // ── The log (§5.6) ────────────────────────────────────────────────────────────────────────────────────────
    const verify = async () => one('select ok, checked, first_bad from foundation.verify_change_log()');
    const v = await verify(), lines = await logCount();
    E(`verify_change_log() is ok and checked every line: the ${kept} accepted changes above, after the ${base} lines already there (${JSON.stringify(v)}; ${lines} lines)`,
      v.ok === true && Number(v.checked) === lines && lines === base + kept && kept > 0 && v.first_bad === null);
    // The fingerprint, recomputed here from the formula (Global Constraints), not by the database's own function.
    const rows = (await db.query(`select id, prev_hash, hash, to_char(at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') as at_s,
        coalesce(actor::text, '') as actor, kind, coalesce(app, '') as app, coalesce(subject::text, '') as subject, detail::text as detail
      from foundation.change_log order by id`)).rows;
    let prev = ZEROS; const badChain: string[] = [];
    for (const r of rows) {
      const want = createHash('sha256').update([prev, r.id, r.at_s, r.actor, r.kind, r.app, r.subject, r.detail].join('|'), 'utf8').digest('hex');
      if (r.prev_hash !== prev || r.hash !== want) badChain.push(String(r.id));
      prev = r.hash;
    }
    E(`every line's fingerprint is exactly the formula, recomputed outside the database, chained from 64 zeros (${rows.length - badChain.length}/${rows.length}${badChain.length ? `; wrong: ${badChain.join(', ')}` : ''})`,
      rows.length === lines && rows.length > 0 && badChain.length === 0);
    const leaks = Number((await one(`select count(*) as n from foundation.change_log where detail::text like '%@%'`)).n);
    E(`no line of the log holds an address (${leaks} of ${lines})`, leaks === 0);
    const first = (await one('select min(id) as id from foundation.change_log')).id as string;
    const codeOf = (r: string) => r.split(':')[0];
    const asMaster = async (sql: string) => {
      await db.query('savepoint master_try');
      try { await db.query(sql, sql.includes('$1') ? [first] : []); return 'NOT refused'; }
      catch (e) { return `${(e as { code?: string }).code}: ${(e as Error).message}`; } finally { await db.query('rollback to savepoint master_try'); }
    };
    const edited = await asMaster(`update foundation.change_log set detail = '{}' where id = $1`);
    E(`as master, editing a line is refused by the log's own trigger (${cut(edited, 120)})`, /^42501: .*append-only/.test(edited));
    const deleted = await asMaster('delete from foundation.change_log where id = $1'), truncated = await asMaster('truncate foundation.change_log');
    E(`...and so are deleting and truncating (${codeOf(deleted)} and ${codeOf(truncated)}, by the same trigger)`, /^42501: .*append-only/.test(deleted) && /^42501: .*append-only/.test(truncated));
    await db.query('savepoint tamper');
    try {
      await db.query('alter table foundation.change_log disable trigger change_log_append_only');
      await db.query(`update foundation.change_log set detail = '{}' where id = $1`, [first]);
      const t = await verify();
      E(`with the trigger switched off (for this test only), an edit to line ${first} is found: verify_change_log() says ${JSON.stringify(t)}`, t.ok === false && String(t.first_bad) === String(first) && Number(t.checked) === lines);
    } catch (e) { E(`tampering is found (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint tamper'); }
    // A line removed from the middle, and a broken link whose own fingerprint is still consistent.
    const mid = (await one('select id from foundation.change_log order by id offset $1 limit 1', [Math.floor(lines / 2)])).id as string;
    const after = (await one('select id from foundation.change_log where id > $1 order by id limit 1', [mid])).id as string;
    await trial(async () => {
      await db.query('alter table foundation.change_log disable trigger change_log_append_only');
      await db.query('delete from foundation.change_log where id = $1', [mid]);
      const t = await verify();
      E(`with the trigger switched off, a line deleted from the middle (${mid}) is found at the line after it: ${JSON.stringify(t)}`,
        t.ok === false && String(t.first_bad) === String(after) && Number(t.checked) === lines - 1);
    });
    await trial(async () => {
      await db.query('alter table foundation.change_log disable trigger change_log_append_only');
      await db.query('update foundation.change_log set prev_hash = repeat($2, 64) where id = $1', [mid, 'a']);
      await db.query('update foundation.change_log c set hash = foundation.change_log_hash(c) where c.id = $1', [mid]);
      const selfConsistent = (await one('select c.hash = foundation.change_log_hash(c) as ok from foundation.change_log c where c.id = $1', [mid])).ok;
      const t = await verify();
      E(`with the trigger switched off, a line whose link to the line before was altered, its own fingerprint recomputed to match (self-consistent: ${selfConsistent}), is still found: ${JSON.stringify(t)}`,
        selfConsistent === true && t.ok === false && String(t.first_bad) === String(mid) && Number(t.checked) === lines);
    });

    // ── Who may call what, and the locks on the log ───────────────────────────────────────────────────────────
    const FUNCS = ['foundation.log_change(text,text,uuid,jsonb)', 'foundation.verify_change_log()', 'foundation.request_change(text,text,jsonb)',
      'foundation.declare(text,jsonb)', 'public.request_change(text,text,jsonb)'];
    const ROLES = ['anon', 'authenticated', 'service_role', 'palimpath_owner', 'vehiclecomparo_owner', 'palimpath_deploy', 'vehiclecomparo_deploy'];
    const fn = (await db.query(`select f, (select string_agg(r, ',' order by r) from unnest($2::text[]) r where has_function_privilege(r, f::regprocedure, 'execute')) as who
      from unnest($1::text[]) f order by f`, [FUNCS, ROLES])).rows;
    const who = fn.map((r) => `${r.f}:${r.who ?? ''}`);
    // The deploy logins step into their owner without inheriting its rights (db:roles), so they hold none of these.
    const wantWho = ['foundation.declare(text,jsonb):palimpath_owner,vehiclecomparo_owner', 'foundation.log_change(text,text,uuid,jsonb):',
      'foundation.request_change(text,text,jsonb):', 'foundation.verify_change_log():', 'public.request_change(text,text,jsonb):authenticated'];
    E(`who may call what: request_change's doorway signed-in visitors only; declare each app's owner; log_change, verify_change_log and the inner request_change nobody (${fn.length}/5${who.join('|') === wantWho.join('|') ? '' : `; got ${who.join(' | ')}`})`,
      who.join('|') === wantWho.join('|'));
    const lc = await one(`select p.proacl is not null as set, (select count(*) from aclexplode(p.proacl) a where a.grantee <> p.proowner) as others
      from pg_proc p where p.oid = 'foundation.log_change(text,text,uuid,jsonb)'::regprocedure`);
    E(`log_change is executable by its owner alone: no grant to anyone else, PUBLIC included (${lc.set ? `${lc.others} other grantees` : 'default rights: PUBLIC may run it'})`, lc.set === true && Number(lc.others) === 0);
    const lock = await one(`select c.relrowsecurity and c.relforcerowsecurity as forced,
        (select string_agg(coalesce(pg_get_userbyid(r), 'PUBLIC'), ',') from pg_policy p, unnest(p.polroles) r where p.polrelid = c.oid) as rule_for,
        (select count(*) from pg_policy p where p.polrelid = c.oid) as rules,
        (select string_agg(r, ',') from unnest($1::text[]) r where has_table_privilege(r, c.oid, 'select,insert,update,delete,truncate,references,trigger')) as holders
      from pg_class c where c.oid = 'foundation.change_log'::regclass`, [ROLES]);
    E(`the log has forced row rules, one rule for foundation_owner only, and no rights for visitors, the server or the apps (${JSON.stringify(lock)})`,
      lock.forced === true && Number(lock.rules) === 1 && lock.rule_for === 'foundation_owner' && lock.holders === null);
    // log_change and every apply_ function run with their caller's rights: only these four run with their owner's.
    const NEW_DEFINERS = ['foundation.verify_change_log()', 'foundation.request_change(text,text,jsonb)', 'foundation.declare(text,jsonb)', 'public.request_change(text,text,jsonb)'];
    const definers = await one(`select count(*) filter (where p.prosecdef) as n,
        count(*) filter (where p.prosecdef and not coalesce(p.proconfig @> array['search_path=""'], false)) as loose,
        (select count(*) from pg_proc q where q.pronamespace = 'foundation'::regnamespace and q.prosecdef and not coalesce(q.proconfig @> array['search_path=""'], false)) as loose_anywhere
      from pg_proc p where p.oid = any($1::regprocedure[])`, [NEW_DEFINERS]);
    const unprivileged = Number((await one(`select count(*) as n from pg_proc p where p.pronamespace = 'foundation'::regnamespace and not p.prosecdef
      and (p.proname like 'apply\\_%' or p.proname in ('log_change', 'put_square', 'caller_rank', 'require_capability', 'require_details', 'require_current_guest', 'refuse_change', 'isolation_level', 'require_read_committed'))`)).n);
    // 19 since foundation 0.7.1: 0010 adds apply_set_app_address (the change kind set_app_address), also with its caller's rights.
    // 24 since foundation 0.8.1: 0011 adds five, apply_request_role, apply_cancel_request, apply_leave_app,
    // apply_decide_request and apply_abstain_request, likewise.
    // 0011's other helpers (request_problem, take_request, ...) are not apply_ functions and not on the list: not counted.
    E(`0008's four privileged functions, and every other in foundation, set search_path = ''; log_change and the twenty-three functions behind request_change and declare run with their caller's rights (${Number(definers.n) - Number(definers.loose)}/${definers.n}; ${definers.loose_anywhere} loose anywhere in foundation; ${unprivileged}/24 unprivileged)`,
      Number(definers.n) === NEW_DEFINERS.length && Number(definers.loose) === 0 && Number(definers.loose_anywhere) === 0 && unprivileged === 24);
    const appRow = await one(`select public_objects from foundation.apps where id = 'foundation'`);
    E(`the foundation's apps row lists the new doorway, and equals the ownership map again (${(appRow.public_objects as string[]).includes('request_change')})`,
      JSON.stringify([...(appRow.public_objects as string[])].sort()) === JSON.stringify([...OWNERSHIP.publicObjects.foundation].sort()));

    // ── declare() (§6.2a and the ruling recorded for the owner) ───────────────────────────────────────────────
    const declare = async (role: string | null, app: string, decl: unknown): Promise<{ n?: number; code?: string; message?: string }> => {
      await db.query('savepoint declare');
      try {
        // A signed-in person's claims are present too, so "no actor" is proven rather than merely nobody signed in.
        await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: owner.sub, email: owner.email })]);
        if (role) await db.query(`set local role ${role}`);
        const n = Number((await one('select foundation.declare($1, $2::jsonb) as n', [app, JSON.stringify(decl)])).n);
        await db.query('reset role');
        await db.query("select set_config('request.jwt.claims', '', true)");
        await db.query('release savepoint declare');
        return { n };
      } catch (e) { await db.query('rollback to savepoint declare'); return { code: (e as { code?: string }).code, message: (e as Error).message }; }
    };
    const ticksOf = async (app: string, cap: string) => ((await one(`select string_agg(role, ',' order by role) as r from foundation.role_capabilities where app = $1 and capability = $2`, [app, cap])).r ?? '') as string;
    const logBeforeDeclare = await logCount();
    const d1 = await declare('vehiclecomparo_owner', 'vehiclecomparo', { capabilities: [{ name: 'edit_values', label: 'Edit values', defaultRoles: ['member', 'admin'] }] });
    const declLine = await lastLine();
    E(`as vehiclecomparo_owner, declaring edit_values with default roles Member and Admin adds one name and ticks App owner, Admin and Member; logged once, with no actor (${d1.n ?? `${d1.code} ${d1.message}`}; ${await ticksOf('vehiclecomparo', 'edit_values')}; log ${logBeforeDeclare} → ${await logCount()})`,
      d1.n === 1 && (await ticksOf('vehiclecomparo', 'edit_values')) === 'admin,app_owner,member' && (await logCount()) === logBeforeDeclare + 1
      && declLine.kind === 'declare' && declLine.actor === null && declLine.app === 'vehiclecomparo');
    const d3 = await declare('vehiclecomparo_owner', 'vehiclecomparo', { roles: [{ name: 'reviewer', label: 'Reviewer', rank: 20 }] });
    E(`declaring a role name adds it, holding no capability (${d3.n ?? d3.code})`, d3.n === 1
      && Number((await one(`select count(*) as n from foundation.role_capabilities where app = 'vehiclecomparo' and role = 'reviewer'`)).n) === 0);
    const d2 = await declare('vehiclecomparo_owner', 'vehiclecomparo', { capabilities: [{ name: 'edit_values', label: 'Edit values', defaultRoles: [] }] });
    const d2b = await declare('vehiclecomparo_owner', 'vehiclecomparo', { capabilities: [{ name: 'edit_values', label: 'Edit values', defaultRoles: ['reviewer'] }] });
    E(`declaring edit_values again, with no default roles or naming Reviewer, adds nothing and changes no tick (${d2.n ?? d2.code}, ${d2b.n ?? d2b.code}; ${await ticksOf('vehiclecomparo', 'edit_values')}; log ${await logCount()})`,
      d2.n === 0 && d2b.n === 0 && (await ticksOf('vehiclecomparo', 'edit_values')) === 'admin,app_owner,member' && (await logCount()) === logBeforeDeclare + 2);
    const declRefused: [string, string | null, string, unknown, RegExp][] = [
      ['vehiclecomparo_owner for palimpath', 'vehiclecomparo_owner', 'palimpath', { capabilities: [{ name: 'sneak', label: 'Sneak', defaultRoles: ['member'] }] }, /palimpath_owner/],
      ['a built-in capability (use)', 'vehiclecomparo_owner', 'vehiclecomparo', { capabilities: [{ name: 'use', label: 'Use', defaultRoles: ['member'] }] }, /built-in/],
      ['a built-in role (admin)', 'vehiclecomparo_owner', 'vehiclecomparo', { roles: [{ name: 'admin', label: 'Admin', rank: 99 }] }, /built-in/],
      ['non-empty settings', 'vehiclecomparo_owner', 'vehiclecomparo', { settings: [{ name: 'ai_cap' }] }, /not yet/],
      ['non-empty parts', 'vehiclecomparo_owner', 'vehiclecomparo', { parts: [{ name: 'garage' }] }, /not yet/],
    ];
    const wrongDecl: string[] = [];
    for (const [label, role, a, decl, words] of declRefused) {
      const before = { log: await logCount(), state: await state() };
      const r = await declare(role, a, decl);
      if (!(r.code === '42501' && words.test(r.message ?? '') && (await logCount()) === before.log && (await state()) === before.state)) wrongDecl.push(`${label}: ${r.n ?? `${r.code} ${r.message}`}`);
    }
    E(`declare refuses another app, built-in names, settings and parts, with nothing written or logged (${declRefused.length - wrongDecl.length}/${declRefused.length}${wrongDecl.length ? `; wrong: ${wrongDecl.join('; ')}` : ''})`, wrongDecl.length === 0);

    // ── Only READ COMMITTED (finding 2) ───────────────────────────────────────────────────────────────────────
    // A transaction's level can't be changed once it has run a query, and this suite is one transaction at READ COMMITTED,
    // so the other levels are stood in for: foundation.isolation_level() (the one function the guard asks) is replaced,
    // inside a rolled-back try, to say what REPEATABLE READ and SERIALIZABLE would. A second connection shows those
    // levels really report exactly those words.
    const realLevels: string[] = [];
    const c2 = await openScratch();
    try {
      for (const level of ['repeatable read', 'serializable']) {
        await c2.query(`begin isolation level ${level}`);
        realLevels.push(String((await c2.query(`select current_setting('transaction_isolation') as l`)).rows[0].l));
        await c2.query('rollback');
      }
    } finally { await c2.end(); }
    const here = (await one('select foundation.isolation_level() as l')).l;
    E(`this suite runs at "${here}", and a real REPEATABLE READ and SERIALIZABLE transaction report "${realLevels.join('" and "')}", the words the guard compares`,
      here === 'read committed' && realLevels.join('|') === 'repeatable read|serializable');
    const isoWrong: Record<'request_change' | 'declare' | 'log_change', string[]> = { request_change: [], declare: [], log_change: [] };
    for (const level of realLevels) {
      await trial(async () => {
        await db.query(`create or replace function foundation.isolation_level() returns text language sql stable set search_path = '' as $$ select '${level}'::text $$`);
        const before = { log: await logCount(), state: await state() };
        const unchanged = async () => (await logCount()) === before.log && (await state()) === before.state;
        const r = await act(owner, 'whitelist', 'vehiclecomparo', { email: at('iso.probe'), name: 'Made-up Probe', role: 'member' });
        if (!(r.code === '25001' && /READ COMMITTED/.test(r.message ?? '') && await unchanged())) isoWrong.request_change.push(`${level}: ${r.id ? 'ACCEPTED' : `${r.code} ${cut(r.message ?? '', 60)}`}`);
        // A request that would be refused anyway (Joan may not add apps) is still refused for the level first: stale rights are never consulted.
        const rj = await act(joan, 'add_app', null, { id: 'iso_app', name: 'Made-up App', address: null });
        if (!(rj.code === '25001' && await unchanged())) isoWrong.request_change.push(`${level}, a request refused anyway: ${rj.id ? 'ACCEPTED' : `${rj.code} ${cut(rj.message ?? '', 60)}`}`);
        const d = await declare('vehiclecomparo_owner', 'vehiclecomparo', { capabilities: [{ name: 'iso_probe', label: 'Iso probe', defaultRoles: [] }] });
        if (!(d.code === '25001' && /READ COMMITTED/.test(d.message ?? '') && await unchanged())) isoWrong.declare.push(`${level}: ${d.n !== undefined ? 'ACCEPTED' : `${d.code} ${cut(d.message ?? '', 60)}`}`);
        // ...and a declaration that would add nothing (so would never reach the log) is refused too.
        const dn = await declare('vehiclecomparo_owner', 'vehiclecomparo', { capabilities: [{ name: 'edit_values', label: 'Edit values', defaultRoles: [] }] });
        if (!(dn.code === '25001' && await unchanged())) isoWrong.declare.push(`${level}, one adding nothing: ${dn.n !== undefined ? 'ACCEPTED' : `${dn.code} ${cut(dn.message ?? '', 60)}`}`);
        await db.query('savepoint direct');
        let direct = 'NOT refused';
        try { await db.query(`select foundation.log_change('probe', null, null, '{}')`); } catch (e) { direct = `${(e as { code?: string }).code}`; }
        await db.query('rollback to savepoint direct');
        if (!(direct === '25001' && await unchanged())) isoWrong.log_change.push(`${level}: ${direct}`);
      });
    }
    const wrongText = (k: keyof typeof isoWrong) => (isoWrong[k].length ? `; wrong: ${isoWrong[k].join('; ')}` : '');
    E(`request_change refuses REPEATABLE READ and SERIALIZABLE (25001, "run this at READ COMMITTED"), even a request that would be refused anyway, nothing written, nothing logged (${realLevels.length - isoWrong.request_change.length}/${realLevels.length}${wrongText('request_change')})`, isoWrong.request_change.length === 0);
    E(`declare refuses them too, even one that would add nothing, nothing written or logged (${realLevels.length - isoWrong.declare.length}/${realLevels.length}${wrongText('declare')})`, isoWrong.declare.length === 0);
    E(`and so does log_change, called directly (${realLevels.length - isoWrong.log_change.length}/${realLevels.length}${wrongText('log_change')})`, isoWrong.log_change.length === 0);

    // ── 200 lines from one connection, then the chain again (Review Focus 3) ─────────────────────────────────
    const seed = await logCount();
    await db.query('savepoint many');
    try {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: owner.sub, email: owner.email })]);
      await db.query('set local role authenticated');
      // One statement, 200 changes. Since 0.8.2 (0012) the statement must start with the call itself, so it isn't wrapped in count().
      await db.query(`select public.request_change('set_role', 'vehiclecomparo', jsonb_build_object('member', $1::uuid, 'role', case when g % 2 = 0 then 'admin' else 'member' end))
        from generate_series(1, 200) g`, [newcomerId]);
      await db.query('reset role');
      const many = await verify();
      E(`200 more lines from one connection, and verify_change_log() is still ok (${JSON.stringify(many)}; ${seed} seed lines + 200)`, many.ok === true && Number(many.checked) === seed + 200);
    } catch (e) { E(`200 more lines (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint many'); }

    // ── The migration-safety check knows 0008's bridge ───────────────────────────────────────────────────────
    const ms = await checkMigrationSafety(db, OWNERSHIP);
    const bridgeLine = ms.lines.find((l) => /bridges are exactly/.test(l)) ?? 'no bridges line';
    E(`the migration-safety check lists 0008's bridge (declare) and finds exactly the bridges listed (${cut(bridgeLine.slice(2), 200)})`, /^✅/.test(bridgeLine) && /0008's included/.test(bridgeLine));
    await db.query('savepoint no_declare_bridge');
    try {
      await db.query('revoke execute on function foundation.declare(text, jsonb) from vehiclecomparo_owner');
      const msMissing = await checkMigrationSafety(db, OWNERSHIP);
      const missLine = msMissing.lines.find((l) => /bridges are exactly/.test(l)) ?? 'no bridges line';
      E(`...and reports declare's bridge missing once it's revoked (${cut(missLine.replace(/^.*?\(/, '('), 170)})`, /^❌/.test(missLine) && /1 missing: vehiclecomparo_owner execute on function foundation\.declare/.test(missLine));
    } catch (e) { E(`a revoked declare bridge (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint no_declare_bridge'); }

    // ── Live, everything here is owned by foundation_owner, which obeys forced row rules: rehearsed ───────────
    await db.query('savepoint handed8');
    try {
      const none = Object.fromEntries(OWNERS.map((o) => [o, [] as string[]])) as Record<(typeof OWNERS)[number], string[]>;
      for (const s of handoverSql({ schemas: { ...none, foundation: ['foundation'] }, publicObjects: { ...none, foundation: [...PUBLIC_WRAPPERS] }, ledgers: OWNERSHIP.ledgers }))
        await db.query(s);
      const owners = (await one(`select string_agg(distinct pg_get_userbyid(o), ',') as o from (select relowner as o from pg_class where oid = 'foundation.change_log'::regclass
        union all select proowner from pg_proc where oid = any(array['foundation.request_change(text,text,jsonb)', 'public.request_change(text,text,jsonb)', 'foundation.log_change(text,text,uuid,jsonb)']::regprocedure[])) x`)).o;
      const handedWhitelist = await accepted(owner, ownerId, 'whitelist', 'vehiclecomparo', { email: at('after.handover'), name: 'Made-up After', role: 'member' });
      const handedDeclare = await declare('vehiclecomparo_owner', 'vehiclecomparo', { capabilities: [{ name: 'set_ai_cap', label: 'Set the AI cap', defaultRoles: [] }] });
      // Master steps into foundation_owner without inheriting its rights (db:roles): it asks as that owner.
      await db.query('set local role foundation_owner');
      const handedVerify = await verify();
      await db.query('reset role');
      E(`owned by ${owners}, request_change and declare still write the log, and the chain verifies (${handedWhitelist.words}; declare ${handedDeclare.n ?? handedDeclare.code}; ${JSON.stringify(handedVerify)})`,
        owners === 'foundation_owner' && handedWhitelist.ok && handedDeclare.n === 1 && handedVerify.ok === true);
      await db.query('set local role foundation_owner');
      await db.query('drop policy change_log_owner_only on foundation.change_log');
      await db.query('reset role');
      const blind = await act(owner, 'whitelist', 'vehiclecomparo', { email: at('no.rule'), name: 'Made-up No Rule', role: 'member' });
      E(`...and without the log's one rule, a change is refused outright, never applied unlogged (${blind.id ? 'ACCEPTED' : `${blind.code}: ${cut(blind.message ?? '', 90)}`})`, !blind.id && blind.code === '42501');
    } catch (e) { E(`the change path owned by foundation_owner (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint handed8'); await db.query('reset role'); }
  } catch (e) {
    expect(`change0008 (${describeDbError(e)})`, false);
  } finally {
    await db.query('rollback to savepoint change0008');
  }
}
