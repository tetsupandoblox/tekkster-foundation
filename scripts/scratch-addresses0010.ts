// Block addresses0010 of the scratch suite (foundation 0.7.1): the change kind set_app_address, which 0010 adds to the one
// change path, the seed rows 0010 writes, and my_account's role key. Run from scripts/test-scratch.ts after 0010 is applied,
// inside the suite's one transaction; everything here is rolled back in its own savepoint before it returns.
// Made-up people only (Jane Doe, John Smith, Joan Anderson, Yuri Yellow), with .invalid addresses built at run time.
// SUNSET(leaving-supabase): visitors are Supabase's authenticated role, signed in through request.jwt.claims (register entry 6).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';
import { addMadeUpSignIn, claimsFor, describeDbError, FOUNDATION_DIR } from '../src/db/index';
import { ADDRESS_CASES } from '../ostiarch/lib/address-cases';

type Expect = (label: string, pass: boolean) => void;
type Who = { label: string; sub: string; email: string };
type Reply = { id?: string; code?: string; message?: string };
const cut = (s: string, n = 110) => (s.length <= n ? s : `${s.slice(0, Math.max(s.lastIndexOf(' ', n), 1))}…`);
const SEEDS: Record<string, [string, string]> = {
  foundation: ['Ostiarch', 'https://ostiarch.tekkster.works'],
  palimpath: ['Palimpath', 'https://palimpath.tekkster.works'],
  vehiclecomparo: ['VehicleComparo', 'https://vehiclecomparo.tekkster.works'],
};

export async function addresses0010(db: pg.Client, expect: Expect, ctx: { ownerSub: string; ownerEmail: string }): Promise<void> {
  const E = (label: string, pass: boolean) => expect(`addresses0010: ${label}`, pass);
  await db.query('savepoint addresses0010');
  try {
    const at = (local: string) => [local, 'example.invalid'].join('@'); // built at run time: no address in this file
    const site = (name: string) => `https://${name}.example.invalid`;
    const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0] as Record<string, unknown>;
    const idOf = async (email: string) => (await one('select id from foundation.members where email = $1 and left_at is null', [email]))?.id as string;
    const signUp = async (email: string, name: string) => {
      const sub = await addMadeUpSignIn(db, email);
      await db.query('insert into public.members (email, name) values ($1, $2)', [email, name]);
      return sub;
    };

    // ── The seed rows, as 0010 left them (the suite applied it to 0007's seed) ─────────────────────────────────
    const seeded = (await db.query(`select id, name, address from foundation.apps where id = any($1) order by id`, [Object.keys(SEEDS)])).rows;
    E(`0010 names the foundation app Ostiarch (its id stays foundation) and gives the three seed apps their addresses (${seeded.map((r) => `${r.id}: ${r.name}, ${r.address}`).join('; ')})`,
      seeded.length === 3 && seeded.every((r) => SEEDS[r.id][0] === r.name && SEEDS[r.id][1] === r.address));
    // The seed fills only an address nobody has set. Run 0010's own file again over a set one and an empty one (create or
    // replace and the revokes repeat harmlessly): the set one is kept, the empty one filled.
    await db.query('savepoint reseed');
    try {
      await db.query(`update foundation.apps set address = $1 where id = 'palimpath'`, [site('kept')]);
      await db.query(`update foundation.apps set address = null, name = 'Foundation' where id = 'foundation'`);
      await db.query(`update foundation.apps set address = null where id = 'vehiclecomparo'`);
      await db.query(readFileSync(join(FOUNDATION_DIR, '0010_app_addresses.sql'), 'utf8'));
      const again = Object.fromEntries((await db.query(`select id, name, address from foundation.apps where id = any($1)`, [Object.keys(SEEDS)])).rows.map((r) => [r.id, r]));
      E(`the seed never overwrites an address already set: run again, palimpath keeps its own (${again.palimpath.address === site('kept') ? 'kept' : again.palimpath.address}), the empty ones are filled (${again.foundation.address}, ${again.vehiclecomparo.address}), the name is Ostiarch again (${again.foundation.name})`,
        again.palimpath.address === site('kept') && again.foundation.address === SEEDS.foundation[1] && again.vehiclecomparo.address === SEEDS.vehiclecomparo[1] && again.foundation.name === 'Ostiarch');
    } catch (e) { E(`the seed run again (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint reseed'); }

    // ── The people ──────────────────────────────────────────────────────────────────────────────────────────────
    // Jane: App owner of palimpath. John: App owner of vehiclecomparo, nothing in palimpath. Joan: Admin of palimpath, her
    // Admin role there ticked with manage_roles too (so "only the App owner" is shown not to be a capability). Yuri: a
    // Member of palimpath. Set as master; the platform owner hands both apps over (stays their Admin).
    const JANE = at('jane.doe'), JOHN = at('john.smith'), JOAN = at('joan.anderson'), YURI = at('yuri.yellow');
    const owner: Who = { label: 'the platform owner', sub: ctx.ownerSub, email: ctx.ownerEmail };
    const jane: Who = { label: 'Jane (App owner of palimpath)', sub: await signUp(JANE, 'Jane Doe'), email: JANE };
    const john: Who = { label: 'John (App owner of vehiclecomparo)', sub: await signUp(JOHN, 'John Smith'), email: JOHN };
    const joan: Who = { label: 'Joan (Admin of palimpath)', sub: await signUp(JOAN, 'Joan Anderson'), email: JOAN };
    const yuri: Who = { label: 'Yuri (Member of palimpath)', sub: await signUp(YURI, 'Yuri Yellow'), email: YURI };
    const stranger: Who = { label: 'a signed-in stranger', sub: await addMadeUpSignIn(db, at('stranger')), email: at('stranger') };
    const ownerId = await idOf(ctx.ownerEmail), janeId = await idOf(JANE), johnId = await idOf(JOHN), joanId = await idOf(JOAN), yuriId = await idOf(YURI);
    await db.query(`update foundation.role_assignments set role = 'admin' where member_id = $1 and app in ('palimpath', 'vehiclecomparo')`, [ownerId]);
    await db.query(`insert into foundation.role_assignments (member_id, app, role) values ($1, 'palimpath', 'app_owner'), ($2, 'vehiclecomparo', 'app_owner'),
      ($3, 'palimpath', 'admin'), ($4, 'palimpath', 'member')
      on conflict (member_id, app) do update set role = excluded.role`, [janeId, johnId, joanId, yuriId]);
    await db.query(`insert into foundation.role_capabilities (app, role, capability) values ('palimpath', 'admin', 'manage_roles') on conflict do nothing`);

    const logCount = async () => Number((await one('select count(*) as n from foundation.change_log')).n);
    const lastLine = async () => one('select id, actor, kind, app, subject, detail from foundation.change_log order by id desc limit 1');
    const addressOf = async (app: string) => (await one('select address from foundation.apps where id = $1', [app]))?.address as string | null;
    const state = async () => (await one(`select md5(concat_ws('|', (select string_agg(x::text, ',' order by x::text) from foundation.apps x),
        (select string_agg(x::text, ',' order by x::text) from foundation.role_assignments x))) as h`)).h as string;
    const act = async (who: Who, kind: string, app: string | null, detail: unknown): Promise<Reply> => {
      await db.query('savepoint act');
      try {
        await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claimsFor(who.sub, who.email))]);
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
    // Accepted: a log id back, exactly one more line, of this kind, by this person, for this app, with no subject.
    const accepted = async (who: Who, whoId: string, app: string, detail: unknown) => {
      const before = await logCount();
      const r = await act(who, 'set_app_address', app, detail);
      const after = await logCount();
      const line = r.id ? await lastLine() : undefined;
      const ok = !!r.id && after === before + 1 && String(line?.id) === r.id && line?.kind === 'set_app_address' && line?.actor === whoId && line?.app === app && line?.subject === null;
      return { ok, line, words: r.id ? `log ${before} → ${after}` : `refused ${r.code}: ${cut(r.message ?? '', 100)}` };
    };
    // Refused: the code given, these words, no @ in them, nothing written, nothing logged.
    const refusal = async (l: string, who: Who, app: string | null, detail: unknown, words: RegExp, code: string) => {
      const before = { log: await logCount(), state: await state() };
      const r = await act(who, 'set_app_address', app, detail);
      const after = { log: await logCount(), state: await state() };
      const ok = r.code === code && words.test(r.message ?? '') && !/@/.test(r.message ?? '') && after.log === before.log && after.state === before.state;
      return ok ? '' : `${l}: ${r.id ? `ACCEPTED (log ${r.id})` : `${r.code} "${cut(r.message ?? '', 90)}"`}${after.log !== before.log ? '; logged' : ''}${after.state !== before.state ? '; written' : ''}`;
    };
    const refusals = async (label: string, cases: [string, Who, string | null, unknown, RegExp, string][]) => {
      const wrong: string[] = [];
      for (const [l, who, app, detail, words, code] of cases) { const w = await refusal(l, who, app, detail, words, code); if (w) wrong.push(w); }
      E(`${label} (${cases.length - wrong.length}/${cases.length} refused, nothing written, nothing logged${wrong.length ? `; wrong: ${wrong.join('; ')}` : ''})`, wrong.length === 0);
      return wrong.length === 0;
    };

    // ── Who may ─────────────────────────────────────────────────────────────────────────────────────────────────
    const seed = SEEDS.palimpath[1];
    const byOwner = await accepted(owner, ownerId, 'palimpath', { address: site('palimpath') });
    E(`the platform owner sets palimpath's address: accepted, logged as one line with the new and the old address (${byOwner.words}; ${JSON.stringify(byOwner.line?.detail)}; now ${await addressOf('palimpath')})`,
      byOwner.ok && JSON.stringify(byOwner.line?.detail) === JSON.stringify({ address: site('palimpath'), from_address: seed }) && (await addressOf('palimpath')) === site('palimpath'));
    const byJane = await accepted(jane, janeId, 'palimpath', { address: '  http://localhost:3100/apps  ' });
    E(`palimpath's own App owner (Jane) sets it, a laptop address, trimmed: accepted and logged (${byJane.words}; now ${await addressOf('palimpath')})`,
      byJane.ok && (await addressOf('palimpath')) === 'http://localhost:3100/apps' && (byJane.line?.detail as { from_address?: string })?.from_address === site('palimpath'));
    const NOT_OWNER = /^Not allowed: only the App owner of [a-z_()]+[a-z ()]*, or the platform owner, sets its address\.$/;
    const whoRefused = await refusals('nobody else may: not an Admin (even ticked with manage_roles), not the App owner of another app, not a Member, not a stranger', [
      ['Joan, Admin of palimpath, ticked with manage_roles', joan, 'palimpath', { address: site('joan') }, NOT_OWNER, '42501'],
      ['John, App owner of vehiclecomparo, for palimpath', john, 'palimpath', { address: site('john') }, NOT_OWNER, '42501'],
      ['Jane, App owner of palimpath, for vehiclecomparo', jane, 'vehiclecomparo', { address: site('jane') }, NOT_OWNER, '42501'],
      ['Yuri, Member of palimpath', yuri, 'palimpath', { address: site('yuri') }, NOT_OWNER, '42501'],
      ['a signed-in stranger', stranger, 'palimpath', { address: site('stranger') }, /only a current guest/, '42501'],
      // Asked before the app is looked up: an unknown or missing app gets the same refusal, so nothing about other apps leaks.
      ['John, for an app that does not exist', john, 'no_such_app', { address: site('john') }, NOT_OWNER, '42501'],
      ['John, naming no app', john, null, { address: site('john') }, NOT_OWNER, '42501'],
    ]);
    // A former guest (review M6): Yuri leaves the guest list through the change path, then asks, still signed in with the same
    // claims. Refused, nothing written or logged. Rolled back, so Yuri is a Member again below.
    await db.query('savepoint former');
    try {
      const left = await act(yuri, 'leave', null, {});
      const gone = (await one('select left_at is not null as gone from foundation.members where id = $1', [yuriId])).gone;
      const w = await refusal('Yuri, a former guest', yuri, 'palimpath', { address: site('yuri') }, /only a current guest/, '42501');
      E(`a former guest's set_app_address is refused (left: ${left.id ? 'yes' : `NO: ${left.code}`}, gone: ${gone}; ${w || 'refused 42501, nothing written, nothing logged'})`, !!left.id && gone === true && w === '');
    } catch (e) { E(`a former guest (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint former'); }
    // Sabotage: the permission check weakened (any Admin of the app may), and Joan's refusal line goes red: she gets through.
    await db.query('savepoint weak_check');
    try {
      const def = (await one(`select pg_get_functiondef('foundation.apply_set_app_address(text, jsonb)'::regprocedure) as d`)).d as string;
      const weak = def.replace(`r.role = 'app_owner'`, `r.role in ('app_owner', 'admin')`);
      await db.query(weak);
      const w = await refusal('Joan, with the check weakened', joan, 'palimpath', { address: site('joan') }, NOT_OWNER, '42501');
      E(`...sabotage: with the check weakened to "App owner or Admin" (${weak !== def ? 'weakened' : 'NOT weakened: text not found'}), Joan's refusal line goes red (${w || 'still refused'})`,
        whoRefused && weak !== def && /ACCEPTED/.test(w));
    } catch (e) { E(`...sabotage: the weakened check (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint weak_check'); }

    // ── What counts as an address ───────────────────────────────────────────────────────────────────────────────
    const SHAPE = /starts with https:\/\/ and a site name/;
    const addressesRefused = await refusals('bad addresses are refused with plain words (22023), whoever asks', [
      ['javascript:', owner, 'palimpath', { address: 'javascript:alert(1)' }, SHAPE, '22023'],
      ['plain http to a site', owner, 'palimpath', { address: 'http://evil.example' }, SHAPE, '22023'],
      ['https with no site name', owner, 'palimpath', { address: 'https://' }, SHAPE, '22023'],
      ['data:', jane, 'palimpath', { address: 'data:text/html,hi' }, SHAPE, '22023'],
      ['a space inside', owner, 'palimpath', { address: 'https://pali path.example.invalid' }, /no spaces/, '22023'],
      ['a name before the site (user@host)', owner, 'palimpath', { address: ['https://someone', 'palimpath.example.invalid'].join('@') }, /no at sign/, '22023'],
      ['a backslash', owner, 'palimpath', { address: 'https://palimpath.example.invalid\\evil' }, /no backslash/, '22023'],
      ['301 characters', owner, 'palimpath', { address: `https://${'a'.repeat(301 - 'https://'.length - '.invalid'.length)}.invalid` }, /at most 300 characters/, '22023'],
      ['port 70000', owner, 'palimpath', { address: 'https://palimpath.example.invalid:70000' }, /port from 1 to 65535/, '22023'],
      ['a right-to-left override in the path', owner, 'palimpath', { address: 'https://palimpath.example.invalid/\u202Efdp.exe' }, /only plain characters/, '22023'],
      ['a zero-width space in the path', owner, 'palimpath', { address: 'https://palimpath.example.invalid/a\u200Bb' }, /only plain characters/, '22023'],
      ['a number, not text', owner, 'palimpath', { address: 5 }, /is text, or null/, '22023'],
      ['a detail too many', owner, 'palimpath', { address: site('x'), name: 'x' }, /takes exactly these details: address/, '22023'],
      ['no address key', owner, 'palimpath', {}, /takes exactly these details: address/, '22023'],
    ]);
    // The same table Ostiarch's safeLink is unit-tested with (ostiarch/lib/address-cases.ts): the database's rule must
    // accept and refuse exactly those cases, so the two can't drift apart (review M4).
    const differ: string[] = [];
    for (const [address, ok] of ADDRESS_CASES) {
      const problem = (await one('select foundation.app_address_problem($1) as p', [address])).p as string | null;
      if ((problem === null) !== ok) differ.push(`${JSON.stringify(address).slice(0, 60)}: ${problem ?? 'accepted'}`);
    }
    E(`the database's address rule agrees with Ostiarch's on every shared case (${ADDRESS_CASES.length - differ.length}/${ADDRESS_CASES.length}${differ.length ? `; differ: ${differ.join('; ')}` : ''})`,
      ADDRESS_CASES.length >= 20 && differ.length === 0);
    const exactly300 = `https://${'a'.repeat(300 - 'https://'.length - '.invalid'.length)}.invalid`;
    await db.query('savepoint at_limit');
    try {
      const r = await accepted(owner, ownerId, 'palimpath', { address: exactly300 });
      E(`...and exactly 300 characters is accepted (${exactly300.length}: ${r.words})`, exactly300.length === 300 && r.ok);
    } finally { await db.query('rollback to savepoint at_limit'); }
    // Sabotage: the address rules switched off (app_address_problem always says "fine"), and javascript: goes through.
    await db.query('savepoint no_rules');
    try {
      await db.query(`create or replace function foundation.app_address_problem(p_address text) returns text language sql immutable set search_path = '' as $f$ select null::text $f$`);
      const w = await refusal('javascript:, with the rules off', owner, 'palimpath', { address: 'javascript:alert(1)' }, SHAPE, '22023');
      E(`...sabotage: with the address rules switched off, javascript: goes through and the refusal line goes red (${w || 'still refused'})`, addressesRefused && /ACCEPTED/.test(w));
    } catch (e) { E(`...sabotage: the address rules switched off (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint no_rules'); }

    // ── Clearing, and nothing to change ─────────────────────────────────────────────────────────────────────────
    const cleared = await accepted(jane, janeId, 'palimpath', { address: null });
    E(`Jane clears palimpath's address (null): accepted, logged with the one it had (${cleared.words}; ${JSON.stringify(cleared.line?.detail)}; now ${await addressOf('palimpath')})`,
      cleared.ok && (await addressOf('palimpath')) === null && JSON.stringify(cleared.line?.detail) === JSON.stringify({ address: null, from_address: 'http://localhost:3100/apps' }));
    const again = await accepted(owner, ownerId, 'palimpath', { address: site('palimpath') });
    const blank = await accepted(owner, ownerId, 'palimpath', { address: '   ' });
    E(`an empty address clears it too (${again.ok && blank.ok ? 'set, then cleared with "   "' : `${again.words}; ${blank.words}`}; now ${await addressOf('palimpath')})`,
      again.ok && blank.ok && (await addressOf('palimpath')) === null);
    await refusals('setting the address it already has is refused as "nothing to change", never logged (cleared or set)', [
      ['clear an address already clear', owner, 'palimpath', { address: '' }, /already the address of palimpath: nothing to change/, '22023'],
      ['the same address again, by its App owner', john, 'vehiclecomparo', { address: SEEDS.vehiclecomparo[1] }, /nothing to change/, '22023'],
    ]);

    // ── Unknown and retired apps ────────────────────────────────────────────────────────────────────────────────
    await db.query(`update foundation.apps set status = 'retired' where id = 'vehiclecomparo'`);
    await refusals('an unknown or retired app is refused (22023), even for the platform owner and the retired app\'s own App owner', [
      ['the platform owner, an app that does not exist', owner, 'no_such_app', { address: site('x') }, /an app that exists and is not retired/, '22023'],
      ['the platform owner, naming no app', owner, null, { address: site('x') }, /an app that exists and is not retired/, '22023'],
      ['the platform owner, a retired app', owner, 'vehiclecomparo', { address: site('x') }, /an app that exists and is not retired/, '22023'],
      ['John, App owner of the retired app', john, 'vehiclecomparo', { address: site('x') }, /an app that exists and is not retired/, '22023'],
    ]);
    await db.query(`update foundation.apps set status = 'active' where id = 'vehiclecomparo'`);

    // ── The chain, my_account's role key, and who may call what ─────────────────────────────────────────────────
    const v = await one('select ok, checked, first_bad from foundation.verify_change_log()');
    E(`the change log's chain still verifies after these changes (${JSON.stringify(v)})`, v.ok === true && Number(v.checked) > 0 && v.first_bad === null);
    await db.query('savepoint account');
    let mine: { id: string; role: string | null; role_label: string | null }[] = [];
    try {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claimsFor(jane.sub, jane.email))]);
      await db.query('set local role authenticated');
      mine = ((await one('select public.my_account() as a')).a as { apps: typeof mine }).apps;
    } finally { await db.query('rollback to savepoint account'); }
    const pp = mine.find((a) => a.id === 'palimpath');
    E(`my_account gives the role key beside its label: Jane is app_owner of palimpath (${pp ? `${pp.role}, "${pp.role_label}"` : 'no palimpath row'})`, pp?.role === 'app_owner' && pp.role_label === 'App owner');
    const FUNCS = ['foundation.app_address_problem(text)', 'foundation.apply_set_app_address(text,jsonb)', 'foundation.request_change(text,text,jsonb)', 'foundation.my_account()'];
    const ROLES = ['anon', 'authenticated', 'service_role', 'palimpath_owner', 'vehiclecomparo_owner'];
    const open = (await db.query(`select f, (select string_agg(r, ',' order by r) from unnest($2::text[]) r where has_function_privilege(r, f::regprocedure, 'execute')) as who
      from unnest($1::text[]) f order by f`, [FUNCS, ROLES])).rows.filter((r) => r.who);
    const definer = (await db.query(`select p.oid::regprocedure::text as f from pg_proc p where p.oid = any($1::regprocedure[]) and p.prosecdef`, [FUNCS])).rows.map((r) => r.f as string).sort().join(',');
    E(`who may call what: 0010's functions are nobody's but their owner's, with the Supabase-style defaults in force (${open.length ? open.map((r) => `${r.f}: ${r.who}`).join('; ') : `0/${FUNCS.length} open`}); the new ones run with their caller's rights (definers: ${definer})`,
      open.length === 0 && definer === 'foundation.my_account(),foundation.request_change(text,text,jsonb)');
  } catch (e) {
    expect(`addresses0010 (${describeDbError(e)})`, false);
  } finally {
    await db.query('reset role').catch(() => {});
    await db.query('rollback to savepoint addresses0010');
  }
}
