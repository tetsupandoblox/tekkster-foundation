// Block reads0009 of the scratch suite (Ostiarch phase 1, Task 3): Ostiarch's read functions, the doorways its screens
// read through with the signed-in person's own session. Who sees whom, and whose email (design §5.1, §5.2, §5.3, §5.6,
// §5.7, §8). Run from scripts/test-scratch.ts after 0009 is applied, inside the suite's one transaction; everything here
// is rolled back in its own savepoint before it returns.
// Made-up people only (Jane Doe, John Smith, Joan Anderson), with .invalid addresses built at run time.
// SUNSET(leaving-supabase): visitors are Supabase's anon and authenticated roles, signed in through request.jwt.claims (register entry 6).
import type pg from 'pg';
import { addMadeUpSignIn, describeDbError, DOORWAYS_0009, handoverSql, OWNERS, OWNERSHIP, PUBLIC_WRAPPERS } from '../src/db/index';

type Expect = (label: string, pass: boolean) => void;
type Who = { label: string; sub: string | null; email: string | null };
type Row = Record<string, unknown>;
type Answer = { rows?: Row[]; code?: string; message?: string };

// The six doorways, called as a visitor would: name, and the call.
const DOORS: [string, string][] = [
  ['ostiarch_grid', 'select * from public.ostiarch_grid()'],
  ['ostiarch_apps', 'select * from public.ostiarch_apps()'],
  ['ostiarch_app_roles', "select * from public.ostiarch_app_roles('palimpath')"],
  ['ostiarch_log', 'select * from public.ostiarch_log()'],
  ['my_account', 'select public.my_account() as a'],
  ['log_check', 'select * from public.log_check()'],
];
const SIGNATURES = ['ostiarch_grid()', 'ostiarch_apps()', 'ostiarch_app_roles(text)', 'ostiarch_log(integer)', 'my_account()', 'log_check()'];

export async function reads0009(db: pg.Client, expect: Expect, ctx: { ownerSub: string; ownerEmail: string }): Promise<void> {
  const E = (label: string, pass: boolean) => expect(`reads0009: ${label}`, pass);
  await db.query('savepoint reads0009');
  try {
    const at = (local: string) => [local, 'example.invalid'].join('@'); // built at run time: no address in this file
    const JANE = at('jane.doe'), JOHN = at('john.smith'), JOAN = at('joan.anderson'), YELLOW = at('yellow.row'), FRED = at('fred.leaver');
    const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0] as Row;
    const idOf = async (email: string) => (await one('select id from foundation.members where email = $1 and left_at is null', [email]))?.id as string;
    const signUp = async (email: string, name: string) => {
      const sub = await addMadeUpSignIn(db, email);
      await db.query('insert into public.members (email, name) values ($1, $2)', [email, name]);
      return sub;
    };
    const owner: Who = { label: 'the owner', sub: ctx.ownerSub, email: ctx.ownerEmail };
    const joan: Who = { label: 'Joan', sub: await signUp(JOAN, 'Joan Anderson'), email: JOAN };
    const john: Who = { label: 'John', sub: await signUp(JOHN, 'John Smith'), email: JOHN };
    const janeSub = await addMadeUpSignIn(db, JANE); // signed in; Joan puts her on the guest list below
    const jane: Who = { label: 'Jane', sub: janeSub, email: JANE };
    const fredSub = await addMadeUpSignIn(db, FRED);
    const stranger: Who = { label: 'a signed-in stranger', sub: await addMadeUpSignIn(db, at('stranger')), email: at('stranger') };
    const nobody: Who = { label: 'no sign-in', sub: null, email: null };
    const ownerId = await idOf(ctx.ownerEmail), joanId = await idOf(JOAN), johnId = await idOf(JOHN);
    // Starting squares, set as master: Joan Admin of Palimpath only; John Member of VehicleComparo only.
    await db.query(`insert into foundation.role_assignments (member_id, app, role) values ($1, 'palimpath', 'admin'), ($2, 'vehiclecomparo', 'member')`, [joanId, johnId]);

    // A visitor's question: their claims, their role, one statement, always rolled back.
    const ask = async (who: Who, sql: string, params: unknown[] = [], role: 'authenticated' | 'anon' = 'authenticated'): Promise<Answer> => {
      await db.query('savepoint ask');
      try {
        await db.query("select set_config('request.jwt.claims', $1, true)", [who.sub ? JSON.stringify({ sub: who.sub, email: who.email }) : '']);
        await db.query(`set local role ${role}`);
        return { rows: (await db.query(sql, params)).rows };
      } catch (e) { return { code: (e as { code?: string }).code ?? 'none', message: (e as Error).message }; }
      finally { await db.query('rollback to savepoint ask'); await db.query('reset role'); }
    };
    const rows = async (who: Who, sql: string, params: unknown[] = []) => {
      const a = await ask(who, sql, params);
      if (!a.rows) throw new Error(`${who.label}: ${sql}: ${a.code} ${a.message}`);
      return a.rows;
    };
    // A change through the one change path, kept.
    const change = async (who: Who, kind: string, app: string | null, detail: unknown) => {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: who.sub, email: who.email })]);
      await db.query('set local role authenticated');
      try { return String((await one('select public.request_change($1, $2, $3::jsonb) as id', [kind, app, JSON.stringify(detail)])).id); }
      finally { await db.query('reset role'); await db.query("select set_config('request.jwt.claims', '', true)"); }
    };

    // ── The made-up world ─────────────────────────────────────────────────────────────────────────────────────
    // Joan whitelists Jane and Fred into Palimpath (two palimpath lines, actor Joan). The owner whitelists a yellow-row
    // person into VehicleComparo and then takes the square away: whitelisted, no roles anywhere (two vehiclecomparo lines).
    const janeLine = await change(joan, 'whitelist', 'palimpath', { email: JANE, name: 'Jane Doe', role: 'member' });
    const fredLine = await change(joan, 'whitelist', 'palimpath', { email: FRED, name: 'Fred Leaver', role: 'member' });
    const janeId = await idOf(JANE), fredId = await idOf(FRED);
    const yellowLine = await change(owner, 'whitelist', 'vehiclecomparo', { email: YELLOW, name: 'Yellow Row', role: 'member' });
    const yellowId = await idOf(YELLOW);
    const unassignLine = await change(owner, 'set_role', 'vehiclecomparo', { member: yellowId, role: null });
    // Fred leaves (as master, the existing leaving logic), and is then given a leftover square as master: a former guest
    // holding a square, which no read may show. Signed in again, he is a former guest asking.
    await db.query('select public.leave_guest_list($1)', [fredId]);
    await db.query(`insert into foundation.role_assignments (member_id, app, role) values ($1, 'palimpath', 'member')`, [fredId]);
    const fredAgain: Who = { label: 'Fred (a former guest, signed in again)', sub: await addMadeUpSignIn(db, FRED), email: FRED };
    // Log lines that carry an email key (0008 writes none today; a future kind might): written as master through the one
    // writer. In Palimpath: about John (not in Palimpath: Joan may not see his email), about Jane (Joan may), about
    // nobody, and about Fred (a former guest: nobody may). In VehicleComparo: about John (Joan must not see the line).
    const emailLine = async (app: string, subject: string | null, email: string) =>
      String((await one(`select foundation.log_change('whitelist', $1, $2, $3::jsonb) as id`, [app, subject, JSON.stringify({ role: 'member', email })])).id);
    const johnInPal = await emailLine('palimpath', johnId, JOHN);
    const janeInPal = await emailLine('palimpath', janeId, JANE);
    const nooneInPal = await emailLine('palimpath', null, at('somebody'));
    const fredInPal = await emailLine('palimpath', fredId, FRED);
    const johnInVc = await emailLine('vehiclecomparo', johnId, JOHN);

    // What the master sees, to compare each visitor's answer with.
    const allLines = Number((await one('select count(*) as n from foundation.change_log')).n);
    const truth = (await db.query(`select m.id, m.email, m.name, (select count(*) from foundation.role_assignments r where r.member_id = m.id) as squares
      from foundation.members m where m.left_at is null`)).rows;
    const truthSquares = truth.reduce((n, p) => n + Number(p.squares), 0);
    const truthYellow = truth.filter((p) => Number(p.squares) === 0);
    const palPeople = (await db.query(`select m.id, m.email from foundation.members m join foundation.role_assignments r on r.member_id = m.id
      where r.app = 'palimpath' and m.left_at is null order by m.id`)).rows;
    const words = (rs: Row[] | undefined) => JSON.stringify(rs ?? []);

    // ── The grid (§5.1, §5.2) ─────────────────────────────────────────────────────────────────────────────────
    const ownerGrid = await rows(owner, 'select * from public.ostiarch_grid()');
    const ownerSquares = ownerGrid.filter((r) => r.app !== null);
    const ownerYellow = ownerGrid.filter((r) => r.app === null);
    const mine = [ownerId, joanId, johnId, janeId, yellowId];
    E(`the owner's grid has every current guest's every square, and one no-squares row each for exactly the people with none, the made-up yellow row among them (${ownerSquares.length}/${truthSquares} squares; ${ownerYellow.length}/${truthYellow.length} no-squares rows)`,
      ownerSquares.length === truthSquares && ownerYellow.length === truthYellow.length && truthYellow.some((p) => p.id === yellowId)
      && ownerYellow.map((r) => r.member_id).sort().join() === truthYellow.map((p) => p.id).sort().join()
      && mine.every((id) => ownerGrid.some((r) => r.member_id === id)));
    const yellowRow = ownerYellow.find((r) => r.member_id === yellowId);
    E(`...the yellow row carries the person's name, email and whitelisted date, and no square (${yellowRow ? `${yellowRow.name}; email ${yellowRow.email === YELLOW ? 'theirs' : 'WRONG'}; role ${yellowRow.role}` : 'missing'})`,
      !!yellowRow && yellowRow.name === 'Yellow Row' && yellowRow.email === YELLOW && yellowRow.whitelisted_at instanceof Date && yellowRow.role === null && yellowRow.set_at === null);
    const emailsRight = ownerGrid.every((r) => r.email === truth.find((p) => p.id === r.member_id)?.email);
    E(`the owner sees everyone's email, each on their own row (${ownerGrid.filter((r) => r.email !== null).length}/${ownerGrid.length} rows)`, emailsRight && ownerGrid.every((r) => r.email !== null));
    const janeSquare = ownerGrid.find((r) => r.member_id === janeId && r.app === 'palimpath');
    E(`a square says its role, label, when it was set and by whom; via_group is null everywhere in phase 1 (Jane in Palimpath: ${janeSquare ? `${janeSquare.role}, ${janeSquare.role_label}, set by ${janeSquare.set_by_name}` : 'missing'}; ${ownerGrid.filter((r) => r.via_group !== null).length} with a group)`,
      !!janeSquare && janeSquare.role === 'member' && janeSquare.role_label === 'Member' && janeSquare.set_by_name === 'Joan Anderson' && janeSquare.set_at instanceof Date
      && ownerGrid.every((r) => r.via_group === null));
    E(`a former guest is in nobody's grid, though they still hold a leftover square (owner's grid: ${ownerGrid.filter((r) => r.member_id === fredId).length} rows; their name or address anywhere: ${/Fred Leaver|fred\.leaver/.test(words(ownerGrid))})`,
      !ownerGrid.some((r) => r.member_id === fredId) && !/Fred Leaver|fred\.leaver/.test(words(ownerGrid)));

    const joanGrid = await rows(joan, 'select * from public.ostiarch_grid()');
    const joanApps = [...new Set(joanGrid.map((r) => r.app))];
    const joanPeople = [...new Set(joanGrid.map((r) => r.member_id as string))].sort();
    E(`Joan's grid (Admin of Palimpath) has only Palimpath squares, exactly the current guests who have one, and no no-squares rows (${joanGrid.length} rows; apps ${joanApps.join(',')}; ${joanPeople.length}/${palPeople.length} people)`,
      joanGrid.length === palPeople.length && joanApps.join() === 'palimpath' && joanPeople.join() === palPeople.map((p) => p.id).join()
      && joanPeople.includes(janeId) && joanPeople.includes(ownerId) && joanPeople.includes(joanId));
    const joanLeaks = [johnId, yellowId, fredId].filter((id) => joanGrid.some((r) => r.member_id === id));
    const joanText = words(joanGrid);
    E(`...nobody who isn't in Palimpath: not John (VehicleComparo), not the yellow row, not the former guest; nor their names or addresses (${joanLeaks.length} of 3 seen; text leaks: ${[JOHN, YELLOW, FRED, 'John Smith', 'Yellow Row', 'Fred Leaver'].filter((s) => joanText.includes(s)).length})`,
      joanLeaks.length === 0 && ![JOHN, YELLOW, FRED, 'John Smith', 'Yellow Row', 'Fred Leaver'].some((s) => joanText.includes(s)));
    const joanEmails = joanGrid.map((r) => r.email);
    E(`...and the emails she sees are exactly the Palimpath people's own (${joanEmails.filter((e) => e !== null).length}/${joanGrid.length} rows show one; each matches its row: ${joanGrid.every((r) => r.email === palPeople.find((p) => p.id === r.member_id)?.email)})`,
      joanGrid.every((r) => r.email !== null && r.email === palPeople.find((p) => p.id === r.member_id)?.email));

    const janeGrid = await ask(jane, 'select * from public.ostiarch_grid()');
    E(`Jane's grid (a Member) is empty (${janeGrid.rows?.length ?? janeGrid.code})`, janeGrid.rows?.length === 0);
    const empties: string[] = [];
    for (const who of [stranger, nobody, fredAgain]) {
      for (const [name, sql] of DOORS) {
        const a = await ask(who, sql);
        const empty = a.rows !== undefined && (name === 'my_account' ? a.rows.length === 1 && a.rows[0].a === null : a.rows.length === 0);
        if (!empty) empties.push(`${who.label} ${name}: ${a.code ?? words(a.rows).slice(0, 60)}`);
      }
    }
    E(`a signed-in stranger, no sign-in, and a former guest signed in again get nothing from any doorway: no rows, and my_account null (${3 * DOORS.length - empties.length}/${3 * DOORS.length}${empties.length ? `; wrong: ${empties.join('; ')}` : ''})`, empties.length === 0);

    // ── may_see_member, asked directly (final review, Task 4 minor): it is the email gate, and C1 leans on the same idea ───
    // Asked as master with the visitor's claims set, since nobody may call it but the foundation's own functions.
    const sees = async (who: Who, member: string | null) => {
      await db.query("select set_config('request.jwt.claims', $1, true)", [who.sub ? JSON.stringify({ sub: who.sub, email: who.email }) : '']);
      try { return (await one('select foundation.may_see_member($1::uuid) as s', [member])).s; }
      finally { await db.query("select set_config('request.jwt.claims', '', true)"); }
    };
    const seeCases: [string, Who, string | null, boolean][] = [
      ['Joan sees herself', joan, joanId, true],
      ['the platform owner sees John (VehicleComparo only)', owner, johnId, true],
      ['Joan (Admin of Palimpath) sees Jane, who is in Palimpath', joan, janeId, true],
      ['Joan does not see John, who is only in VehicleComparo', joan, johnId, false],
      ['Jane (a Member, no manage_people) does not see John', jane, johnId, false],
      ['Joan does not see Fred, a former guest (he still holds a leftover Palimpath square)', joan, fredId, false],
      ['...nor does the platform owner', owner, fredId, false],
      ['nobody is seen for a null member', owner, null, false],
    ];
    const seeWrong: string[] = [];
    for (const [l, who, member, want] of seeCases) { const got = await sees(who, member); if (got !== want) seeWrong.push(`${l}: ${String(got)}`); }
    E(`may_see_member, asked directly: yourself; the platform owner, any current guest; an Admin, people in her app only; a former guest or null, nobody (${seeCases.length - seeWrong.length}/${seeCases.length}${seeWrong.length ? `; wrong: ${seeWrong.join('; ')}` : ''})`, seeWrong.length === 0);
    const fredShown = (await one('select foundation.display_name($1::uuid) as n', [fredId])).n;
    E(`display_name, asked directly, says "<name> (left)" for someone who has left (${fredShown})`, fredShown === 'Fred Leaver (left)');

    // ── "Whitelisted" says nothing about other apps (final review M2) ──────────────────────────────────────────
    // Only the platform owner gets the date the person joined the guest list. Anyone else gets the earliest date a square they
    // can see was set: otherwise a just-whitelisted address would show it had been on the guest list since long before.
    await db.query('savepoint whitelisted9');
    try {
      await db.query(`update foundation.members set created_at = '2020-01-01T00:00:00Z' where id = $1`, [janeId]);
      const janeSet = (await one(`select set_at from foundation.role_assignments where member_id = $1 and app = 'palimpath'`, [janeId])).set_at as Date;
      const ownerSees = (await rows(owner, 'select * from public.ostiarch_grid()')).filter((r) => r.member_id === janeId);
      const joanSees = (await rows(joan, 'select * from public.ostiarch_grid()')).filter((r) => r.member_id === janeId);
      const day = (d: unknown) => (d instanceof Date ? d.toISOString() : String(d));
      E(`the owner's grid says when Jane joined the guest list (${ownerSees.map((r) => day(r.whitelisted_at)).join(',')}); Joan's says when Jane got her first square Joan can see (${joanSees.map((r) => day(r.whitelisted_at)).join(',')}), never the earlier date`,
        ownerSees.length > 0 && ownerSees.every((r) => day(r.whitelisted_at) === '2020-01-01T00:00:00.000Z')
        && joanSees.length === 1 && day(joanSees[0].whitelisted_at) === day(janeSet) && day(janeSet) !== '2020-01-01T00:00:00.000Z');
    } catch (e) { E(`"Whitelisted" for an Admin (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint whitelisted9'); }

    // ── Leaving keeps the name, and only the name it leaves with (final review, Task 9 minor) ─────────────────────
    // A stray former_name on the row (written as master) must not outlive a leaving with a blank name: it is replaced, by null.
    await db.query('savepoint blankleaver9');
    try {
      const blank = (await one(`insert into foundation.members (email, name, former_name) values ($1, '  ', 'Stale Name') returning id`, [at('blank.leaver')])).id as string;
      await db.query('select public.leave_guest_list($1)', [blank]);
      const row = await one('select former_name from foundation.members where id = $1', [blank]);
      const shown = (await one('select foundation.display_name($1::uuid) as n', [blank])).n;
      E(`someone with a blank name who leaves keeps no name, whatever stood in former_name before (${JSON.stringify(row?.former_name)}; shown as ${shown})`,
        row?.former_name === null && shown === 'Former guest');
    } catch (e) { E(`a blank-named leaver (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint blankleaver9'); }

    // ── The apps and their roles (§5.3) ───────────────────────────────────────────────────────────────────────
    const ownerName = (await one('select name from foundation.members where id = $1', [ownerId])).name as string;
    const appsOf = async (who: Who) => (await rows(who, 'select * from public.ostiarch_apps() order by id'));
    const ownerApps = await appsOf(owner), joanAppRows = await appsOf(joan), janeApps = await appsOf(jane);
    E(`ostiarch_apps: the owner sees all ${ownerApps.length} apps, managing roles in each; Joan only Palimpath, not managing its roles, its App owner named; Jane none (${ownerApps.map((a) => a.id).join(',')}; Joan: ${joanAppRows.map((a) => `${a.id} roles ${a.may_manage_roles} owner ${a.app_owner_name === ownerName ? 'the owner' : a.app_owner_name}`).join(',')}; Jane: ${janeApps.length})`,
      ownerApps.map((a) => a.id).join() === [...OWNERS].sort().join() && ownerApps.every((a) => a.may_manage_roles === true)
      && joanAppRows.length === 1 && joanAppRows[0].id === 'palimpath' && joanAppRows[0].may_manage_roles === false && joanAppRows[0].app_owner_name === ownerName
      && janeApps.length === 0);
    const roleRows = async (who: Who, app: string) => rows(who, 'select * from public.ostiarch_app_roles($1)', [app]);
    const joanVc = await roleRows(joan, 'vehiclecomparo'), joanPal = await roleRows(joan, 'palimpath'), janePal = await roleRows(jane, 'palimpath'), ownerFd = await roleRows(owner, 'foundation');
    const ticks = (await db.query(`select role, capability from foundation.role_capabilities where app = 'palimpath'`)).rows.map((r) => `${r.role}:${r.capability}`);
    const tickedRight = joanPal.every((r) => r.granted === ticks.includes(`${r.role}:${r.capability}`));
    E(`ostiarch_app_roles: empty for Joan in VehicleComparo and for Jane in Palimpath; Joan's Palimpath table is every role × every capability, ticked as the database says; the owner's foundation table has 6 capabilities (${joanVc.length}; ${janePal.length}; ${joanPal.length}/12, ticks right: ${tickedRight}; ${ownerFd.length}/18)`,
      joanVc.length === 0 && janePal.length === 0 && joanPal.length === 12 && tickedRight && joanPal.filter((r) => r.granted).length === ticks.length && ownerFd.length === 18
      && joanPal.some((r) => r.role === 'app_owner' && r.label === 'App owner' && r.rank === 100 && r.capability === 'read_log' && r.capability_label === 'Read the log'));
    const unknownApp = await roleRows(owner, 'no_such_app');
    E(`ostiarch_app_roles for an unknown app is empty, never an error (${unknownApp.length})`, unknownApp.length === 0);

    // ── The log (§5.6) ────────────────────────────────────────────────────────────────────────────────────────
    const ownerLog = await rows(owner, 'select * from public.ostiarch_log()');
    const joanLog = await rows(joan, 'select * from public.ostiarch_log()');
    const janeLog = await ask(jane, 'select * from public.ostiarch_log()');
    const ids = (rs: Row[]) => rs.map((r) => String(r.id));
    E(`the owner's log has every line, newest first (${ownerLog.length}/${allLines}; ordered: ${ownerLog.every((r, i) => i === 0 || Number(ownerLog[i - 1].id) > Number(r.id))})`,
      ownerLog.length === allLines && ownerLog.every((r, i) => i === 0 || Number(ownerLog[i - 1].id) > Number(r.id)));
    const palLines = Number((await one(`select count(*) as n from foundation.change_log where app = 'palimpath'`)).n);
    E(`Joan's log has her Palimpath lines, and every Palimpath line, and none of VehicleComparo's or the guest list's (${joanLog.length}/${palLines}; hers: ${[janeLine, fredLine].filter((i) => ids(joanLog).includes(i)).length}/2; VehicleComparo's seen: ${[yellowLine, unassignLine, johnInVc].filter((i) => ids(joanLog).includes(i)).length}; apps: ${[...new Set(joanLog.map((r) => r.app))].join(',')})`,
      joanLog.length === palLines && [janeLine, fredLine].every((i) => ids(joanLog).includes(i)) && joanLog.every((r) => r.app === 'palimpath')
      && ![yellowLine, unassignLine, johnInVc].some((i) => ids(joanLog).includes(i)));
    E(`Jane's log (a Member, no read_log) is empty (${janeLog.rows?.length ?? janeLog.code})`, janeLog.rows?.length === 0);
    const lineOf = (rs: Row[], id: string) => rs.find((r) => String(r.id) === id);
    const hasEmail = (r: Row | undefined) => !!r && Object.prototype.hasOwnProperty.call(r.detail, 'email');
    const shown = {
      joanJohn: hasEmail(lineOf(joanLog, johnInPal)), joanJane: hasEmail(lineOf(joanLog, janeInPal)), joanNoone: hasEmail(lineOf(joanLog, nooneInPal)), joanFred: hasEmail(lineOf(joanLog, fredInPal)),
      ownerJohn: hasEmail(lineOf(ownerLog, johnInPal)), ownerFred: hasEmail(lineOf(ownerLog, fredInPal)),
    };
    E(`a line's email is removed unless the caller may see that person's: Joan sees Jane's, not John's (not in Palimpath), not a line about nobody, not the former guest's; the owner sees John's, never the former guest's (${JSON.stringify(shown)})`,
      !shown.joanJohn && shown.joanJane && !shown.joanNoone && !shown.joanFred && shown.ownerJohn && !shown.ownerFred
      && !!lineOf(joanLog, johnInPal) && (lineOf(joanLog, johnInPal)?.detail as Row).role === 'member' && !words(joanLog).includes(JOHN));
    const fredSubjects = [lineOf(ownerLog, fredLine), lineOf(joanLog, fredLine), lineOf(joanLog, fredInPal)].map((r) => r?.subject_name);
    const bothLogs = words(ownerLog) + words(joanLog);
    E(`a person who has left is "<name> (left)" in every log line about them, and their address is nowhere (${fredSubjects.join(', ')}; address anywhere: ${/fred\.leaver/.test(bothLogs)}; the name without "(left)": ${(bothLogs.match(/Fred Leaver(?! \(left\))/g) ?? []).length})`,
      fredSubjects.every((s) => s === 'Fred Leaver (left)') && !/fred\.leaver/.test(bothLogs) && !/Fred Leaver(?! \(left\))/.test(bothLogs));
    // display_name never reads the row's own name for someone who has left (leaving renames the row "Former guest", 0003):
    // the name it shows comes from the copy kept at the moment of leaving. Proved by lifting the freeze on former guests,
    // putting the old name back on the row and dropping the kept copy (as for someone who left before 0009): the answer is
    // "Former guest", and the old name is nowhere.
    await db.query('savepoint old_name');
    try {
      await db.query('drop trigger members_former_guest_frozen on foundation.members');
      await db.query(`update foundation.members set name = 'Fred Leaver', former_name = null where id = $1`, [fredId]);
      const again = (await rows(joan, 'select * from public.ostiarch_log()')).concat(await rows(owner, 'select * from public.ostiarch_log()'), await rows(owner, 'select * from public.ostiarch_grid()'));
      E(`...with no kept name (someone who left before 0009) every read says "Former guest", whatever the row's own name is (${lineOf(again, fredLine)?.subject_name}; old name anywhere: ${words(again).includes('Fred Leaver')})`,
        lineOf(again, fredLine)?.subject_name === 'Former guest' && !words(again).includes('Fred Leaver'));
    } catch (e) { E(`a former guest with no kept name (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint old_name'); }
    // Leaving through the one change path keeps the name too, for every reader of the log; and what is kept is a name only.
    await db.query('savepoint ned_leaves');
    try {
      const NED = at('ned.nobody');
      const ned: Who = { label: 'Ned', sub: await addMadeUpSignIn(db, NED), email: NED };
      await change(joan, 'whitelist', 'palimpath', { email: NED, name: 'Ned Nobody', role: 'member' });
      const nedId = await idOf(NED);
      const leaveLine = await change(ned, 'leave', null, {});
      const nedRow = await one('select email, name, former_name from foundation.members where id = $1', [nedId]);
      const nedOwner = lineOf(await rows(owner, 'select * from public.ostiarch_log()'), leaveLine);
      const nedJoan = (await rows(joan, 'select * from public.ostiarch_log()')).filter((r) => /Ned/.test(String(r.subject_name)));
      E(`leaving through request_change('leave') keeps the name: the owner's log says "Ned Nobody (left)", and so does every line Joan sees about him; the row has no address and the kept name is the name alone (${nedOwner?.subject_name}; Joan's lines: ${nedJoan.map((r) => r.subject_name).join(', ')}; row: ${JSON.stringify(nedRow)})`,
        nedOwner?.subject_name === 'Ned Nobody (left)' && nedJoan.length >= 1 && nedJoan.every((r) => r.subject_name === 'Ned Nobody (left)')
        && nedRow?.email === null && nedRow?.name === 'Former guest' && nedRow?.former_name === 'Ned Nobody' && !words(nedJoan).includes(NED));
      const nedGrid = [...(await rows(owner, 'select * from public.ostiarch_grid()')), ...(await rows(joan, 'select * from public.ostiarch_grid()'))];
      E(`...and he is still in nobody's grid, and nobody's list of apps or account names him (grid rows: ${nedGrid.filter((r) => r.member_id === nedId).length}; his name in any grid: ${words(nedGrid).includes('Ned Nobody')})`,
        !nedGrid.some((r) => r.member_id === nedId) && !words(nedGrid).includes('Ned Nobody'));
      const nedAsks = await ask(ned, 'select public.my_account() as a');
      const nedCan = await ask(ned, "select public.can_use('palimpath') as c");
      E(`...a former guest signed in again still has no account and no rights (my_account ${JSON.stringify(nedAsks.rows?.[0]?.a ?? nedAsks.code)}; can_use ${JSON.stringify(nedCan.rows?.[0]?.c ?? nedCan.code)})`,
        nedAsks.rows?.[0]?.a === null && nedCan.rows?.[0]?.c === false);
    } catch (e) { E(`a person leaving keeps their name (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint ned_leaves'); }
    const janeLineRow = lineOf(joanLog, janeLine);
    E(`a line names its actor and subject (Jane's whitelisting: ${janeLineRow?.actor_name} → ${janeLineRow?.subject_name}, ${janeLineRow?.kind} in ${janeLineRow?.app})`,
      janeLineRow?.actor_name === 'Joan Anderson' && janeLineRow?.subject_name === 'Jane Doe' && janeLineRow?.kind === 'whitelist' && janeLineRow?.app === 'palimpath');
    const two = await rows(owner, 'select * from public.ostiarch_log(2)');
    const none = await rows(owner, 'select * from public.ostiarch_log(-5)');
    E(`ostiarch_log(max_rows) returns at most that many, the newest; a negative asks for none (${two.length}: ${ids(two).join(',')}; ${none.length})`,
      two.length === 2 && ids(two).join() === ids(ownerLog).slice(0, 2).join() && none.length === 0);

    const account = async (who: Who) => (await rows(who, 'select public.my_account() as a'))[0].a as { name: string; email: string; is_platform_owner: boolean; apps: Row[] } | null;
    // max_rows is bounded: null → 500, zero or below → none, above 5000 → 5000. It needs more than 5000 lines to show, so a
    // few thousand are written as master (in a savepoint, rolled back).
    await db.query('savepoint many_lines');
    try {
      await db.query(`select foundation.log_change('whitelist', 'palimpath', null, '{}'::jsonb) from generate_series(1, 5100)`);
      const total = Number((await one('select count(*) as n from foundation.change_log')).n);
      const sizes: Record<string, number> = {};
      for (const [k, arg] of [['default', ''], ['null', 'null'], ['zero', '0'], ['negative', '-5'], ['500', '500'], ['5000', '5000'], ['5001', '5001'], ['huge', '2147483647']] as [string, string][])
        sizes[k] = (await rows(owner, `select id from public.ostiarch_log(${arg})`)).length;
      const top = await rows(owner, 'select id from public.ostiarch_log(null)');
      const want = { default: 500, null: 500, zero: 0, negative: 0, '500': 500, '5000': 5000, '5001': 5000, huge: 5000 };
      E(`ostiarch_log is bounded: no argument and null give 500, zero and negative none, 5000 gives 5000, and 5001 or a huge number only 5000 (of ${total} lines; ${JSON.stringify(sizes)})`,
        total > 5000 && JSON.stringify(sizes) === JSON.stringify(want) && Number(top[0].id) === Number((await one('select max(id) as m from foundation.change_log')).m));
    } catch (e) { E(`ostiarch_log's bounds (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint many_lines'); }

    // ── A retired app: the platform owner still sees it, an Admin of it sees nothing of it ──────────────────────
    await db.query('savepoint retired9');
    try {
      await db.query(`update foundation.apps set status = 'retired' where id = 'palimpath'`);
      const palSquares = Number((await one(`select count(*) as n from foundation.role_assignments r join foundation.members m on m.id = r.member_id where r.app = 'palimpath' and m.left_at is null`)).n);
      const palAllLines = Number((await one(`select count(*) as n from foundation.change_log where app = 'palimpath'`)).n);
      const o = { grid: await rows(owner, 'select * from public.ostiarch_grid()'), apps: await rows(owner, 'select * from public.ostiarch_apps()'),
        roles: await roleRows(owner, 'palimpath'), log: await rows(owner, 'select * from public.ostiarch_log()') };
      const a = { grid: await rows(joan, 'select * from public.ostiarch_grid()'), apps: await rows(joan, 'select * from public.ostiarch_apps()'),
        roles: await roleRows(joan, 'palimpath'), log: await rows(joan, 'select * from public.ostiarch_log()') };
      E(`a retired app (Palimpath): the owner still sees it everywhere: its ${palSquares} squares in the grid, the app, its 12 role rows and all ${palAllLines} of its log lines (${o.grid.filter((r) => r.app === 'palimpath').length}; ${o.apps.filter((r) => r.id === 'palimpath').length}; ${o.roles.length}; ${o.log.filter((r) => r.app === 'palimpath').length})`,
        o.grid.filter((r) => r.app === 'palimpath').length === palSquares && o.apps.some((r) => r.id === 'palimpath') && o.roles.length === 12
        && o.log.filter((r) => r.app === 'palimpath').length === palAllLines && o.log.length === allLines);
      E(`...and its Admin (Joan) sees nothing of it: no squares, no app, no role rows, no log lines (${a.grid.length}; ${a.apps.length}; ${a.roles.length}; ${a.log.length})`,
        a.grid.length === 0 && a.apps.length === 0 && a.roles.length === 0 && a.log.length === 0);
    } catch (e) { E(`a retired app (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint retired9'); }

    // ── An App owner who is not the platform owner (Palimpath handed to Joan) ───────────────────────────────────
    await db.query('savepoint app_owner9');
    try {
      await change(owner, 'transfer_app_owner', 'palimpath', { member: joanId });
      const pal = (await db.query(`select m.id, m.email from foundation.members m join foundation.role_assignments r on r.member_id = m.id where r.app = 'palimpath' and m.left_at is null order by m.id`)).rows;
      const palLinesNow = Number((await one(`select count(*) as n from foundation.change_log where app = 'palimpath'`)).n);
      const g = await rows(joan, 'select * from public.ostiarch_grid()');
      const ap = await rows(joan, 'select * from public.ostiarch_apps()');
      const ar = await roleRows(joan, 'palimpath'), arVc = await roleRows(joan, 'vehiclecomparo');
      const lg = await rows(joan, 'select * from public.ostiarch_log()');
      const text = words(g) + words(lg);
      E(`an App owner who isn't the platform owner (Joan, after Palimpath is handed to her) sees that app in apps with may_manage_roles true and herself named its owner (${ap.map((x) => `${x.id} roles ${x.may_manage_roles} owner ${x.app_owner_name}`).join(',')}), its 12 role rows, and nothing of VehicleComparo's (${ar.length}; ${arVc.length})`,
        ap.length === 1 && ap[0].id === 'palimpath' && ap[0].may_manage_roles === true && ap[0].app_owner_name === 'Joan Anderson' && ar.length === 12 && arVc.length === 0);
      E(`...her grid is exactly Palimpath's squares with their emails (${g.length}/${pal.length}; emails ${g.filter((r) => r.email !== null).length}), her log exactly Palimpath's ${palLinesNow} lines, the handover among them (${lg.length}; ${lg.filter((r) => r.kind === 'transfer_app_owner').length}), and no John's email (his name shows in the Palimpath line about him), no yellow row and no VehicleComparo line (text leaks: ${[JOHN, YELLOW, 'Yellow Row'].filter((s) => text.includes(s)).length})`,
        g.length === pal.length && g.every((r) => r.app === 'palimpath' && r.email === pal.find((p) => p.id === r.member_id)?.email)
        && lg.length === palLinesNow && lg.every((r) => r.app === 'palimpath') && lg.some((r) => r.kind === 'transfer_app_owner')
        && ![JOHN, YELLOW, 'Yellow Row'].some((s) => text.includes(s)));
    } catch (e) { E(`an App owner who is not the platform owner (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint app_owner9'); }

    // ── Admin of one app, Member of another (John: Admin of Palimpath, Member of VehicleComparo) ──────────────
    await db.query('savepoint mixed9');
    try {
      await db.query(`insert into foundation.role_assignments (member_id, app, role) values ($1, 'palimpath', 'admin')`, [johnId]);
      const pal = (await db.query(`select m.id from foundation.members m join foundation.role_assignments r on r.member_id = m.id where r.app = 'palimpath' and m.left_at is null`)).rows;
      const palLinesNow = Number((await one(`select count(*) as n from foundation.change_log where app = 'palimpath'`)).n);
      const g = await rows(john, 'select * from public.ostiarch_grid()');
      const lg = await rows(john, 'select * from public.ostiarch_log()');
      const ap = await rows(john, 'select * from public.ostiarch_apps()');
      const acc = await account(john);
      E(`a person who is Admin of Palimpath and Member of VehicleComparo (John) sees only Palimpath in the grid (${g.length}/${pal.length} squares, apps ${[...new Set(g.map((r) => r.app))].join(',')}), the apps (${ap.map((x) => x.id).join(',')}) and the log (${lg.length}/${palLinesNow} lines, apps ${[...new Set(lg.map((r) => r.app))].join(',')}), never his own VehicleComparo square or its lines`,
        g.length === pal.length && g.every((r) => r.app === 'palimpath') && ap.length === 1 && ap[0].id === 'palimpath'
        && lg.length === palLinesNow && lg.every((r) => r.app === 'palimpath'));
      E(`...while his my_account lists both apps, with his role in each (${acc?.apps.map((a) => `${a.id} ${a.role_label}`).join(', ')})`,
        !!acc && acc.apps.length === 2 && acc.apps.some((a) => a.id === 'palimpath' && a.role_label === 'Admin') && acc.apps.some((a) => a.id === 'vehiclecomparo' && a.role_label === 'Member'));
    } catch (e) { E(`a mixed-role person (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint mixed9'); }

    // ── My account (§5.7) and the log check ───────────────────────────────────────────────────────────────────
    const janeAcc = await account(jane), ownerAcc = await account(owner), joanAcc = await account(joan);
    E(`Jane's my_account is hers, and lists exactly Palimpath, as Member (${janeAcc ? `${janeAcc.name}; email ${janeAcc.email === JANE ? 'hers' : 'WRONG'}; ${janeAcc.apps.map((a) => `${a.id} ${a.role_label}`).join(',')}` : 'null'})`,
      !!janeAcc && janeAcc.name === 'Jane Doe' && janeAcc.email === JANE && janeAcc.apps.length === 1 && janeAcc.apps[0].id === 'palimpath'
      && janeAcc.apps[0].role_label === 'Member' && janeAcc.apps[0].name === 'Palimpath' && Object.keys(janeAcc).sort().join() === 'apps,email,is_platform_owner,name' && janeAcc.is_platform_owner === false
      // 'role' (the role key) since foundation 0.7.1: the suite runs this block with 0010 applied, which adds it on purpose.
      // 'request' and 'may_request' (her Admin request there, and whether she may ask now) since foundation 0.8.1: the suite
      // runs this block with 0011 applied, which adds them on purpose.
      && Object.keys(janeAcc.apps[0]).sort().join() === 'address,id,may_request,name,request,role,role_label' && (janeAcc.apps[0] as { role?: string }).role === 'member');
    E(`...the owner's lists all three apps as App owner, and Joan's only Palimpath, as Admin (${ownerAcc?.apps.map((a) => `${a.id} ${a.role_label}`).join(',')}; ${joanAcc?.apps.map((a) => `${a.id} ${a.role_label}`).join(',')})`,
      ownerAcc?.apps.map((a) => a.id).sort().join() === [...OWNERS].sort().join() && ownerAcc.apps.every((a) => a.role_label === 'App owner') && ownerAcc.email === ctx.ownerEmail
      && joanAcc?.apps.length === 1 && joanAcc.apps[0].id === 'palimpath' && joanAcc.apps[0].role_label === 'Admin');
    E(`my_account says is_platform_owner true for the platform owner alone (owner ${ownerAcc?.is_platform_owner}; Joan ${joanAcc?.is_platform_owner}; Jane ${janeAcc?.is_platform_owner})`,
      ownerAcc?.is_platform_owner === true && joanAcc?.is_platform_owner === false && janeAcc?.is_platform_owner === false);
    const ownerCheck = await rows(owner, 'select * from public.log_check()');
    const joanCheck = await rows(joan, 'select * from public.log_check()');
    E(`log_check answers the owner (ok, every line checked) and nobody else: Joan gets nothing (${words(ownerCheck)}; Joan: ${joanCheck.length} rows)`,
      ownerCheck.length === 1 && ownerCheck[0].ok === true && ownerCheck[0].first_bad === null && Number(ownerCheck[0].checked) === allLines && joanCheck.length === 0);
    await db.query('savepoint broken_log');
    try {
      await db.query('alter table foundation.change_log disable trigger change_log_append_only');
      await db.query(`update foundation.change_log set detail = '{"role":"admin"}' where id = $1`, [janeLine]);
      await db.query('alter table foundation.change_log enable trigger change_log_append_only');
      const broken = await rows(owner, 'select * from public.log_check()');
      E(`...and says not ok once a line is altered (for this test only) (${words(broken)})`, broken.length === 1 && broken[0].ok === false);
      E(`...naming the line that broke, for the owner (first_bad ${broken[0]?.first_bad}, line ${janeLine}), and Joan still gets nothing (${(await rows(joan, 'select * from public.log_check()')).length} rows)`,
        broken.length === 1 && String(broken[0].first_bad) === String(janeLine) && (await rows(joan, 'select * from public.log_check()')).length === 0);
    } catch (e) { E(`log_check on an altered line (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint broken_log'); }

    // ── An app with no App owner: nothing fails open, nothing errors ──────────────────────────────────────────
    await db.query('savepoint ownerless');
    try {
      await db.query(`delete from foundation.role_assignments where app = 'palimpath' and role = 'app_owner'`);
      const a = await appsOf(joan);
      const g = await ask(joan, 'select * from public.ostiarch_grid()');
      const j = await ask(jane, 'select * from public.ostiarch_grid()');
      E(`with Palimpath ownerless, Joan still sees it, with no App owner named, and her grid still answers; Jane still sees nothing (${a.map((x) => `${x.id} owner ${x.app_owner_name}`).join(',')}; Joan ${g.rows?.length ?? g.code} rows; Jane ${j.rows?.length ?? j.code})`,
        a.length === 1 && a[0].app_owner_name === null && (g.rows?.length ?? -1) === palPeople.length - 1 && j.rows?.length === 0);
    } catch (e) { E(`an ownerless app (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint ownerless'); }

    // ── Who may call what ─────────────────────────────────────────────────────────────────────────────────────
    const anonWrong: string[] = [];
    for (const [name, sql] of DOORS) {
      const a = await ask(nobody, sql, [], 'anon');
      if (a.code !== '42501') anonWrong.push(`${name}: ${a.code ?? 'answered'}`);
    }
    E(`a signed-out visitor (anon) gets permission denied on every doorway (${DOORS.length - anonWrong.length}/${DOORS.length}${anonWrong.length ? `; wrong: ${anonWrong.join('; ')}` : ''})`, anonWrong.length === 0);
    const ROLES = ['anon', 'authenticated', 'service_role', 'palimpath_owner', 'vehiclecomparo_owner', 'palimpath_deploy', 'vehiclecomparo_deploy'];
    const FUNCS = SIGNATURES.flatMap((s) => [`public.${s}`, `foundation.${s}`]).concat('foundation.may_see_member(uuid)', 'foundation.display_name(uuid)');
    const fn = (await db.query(`select f, (select string_agg(r, ',' order by r) from unnest($2::text[]) r where has_function_privilege(r, f::regprocedure, 'execute')) as who
      from unnest($1::text[]) f order by f`, [FUNCS, ROLES])).rows;
    const whoWrong = fn.filter((r) => (r.who ?? '') !== (String(r.f).startsWith('public.') ? 'authenticated' : '')).map((r) => `${r.f}: ${r.who ?? 'nobody'}`);
    E(`who may call what: each doorway signed-in visitors only; the foundation functions behind them nobody (${fn.length - whoWrong.length}/${FUNCS.length}${whoWrong.length ? `; wrong: ${whoWrong.join('; ')}` : ''})`,
      fn.length === FUNCS.length && whoWrong.length === 0);
    const defs = await one(`select count(*) filter (where p.prosecdef) as definers, count(*) filter (where p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false)) as tight,
        (select count(*) from aclexplode(coalesce((select proacl from pg_proc where oid = 'foundation.ostiarch_grid()'::regprocedure), '{}')) a where a.grantee = 0) as to_public
      from pg_proc p where p.oid = any($1::regprocedure[])`, [FUNCS]);
    E(`every one of them is a privileged function with search_path = '' (${defs.tight}/${FUNCS.length}; PUBLIC grants on the grid: ${defs.to_public})`,
      Number(defs.definers) === FUNCS.length && Number(defs.tight) === FUNCS.length && Number(defs.to_public) === 0);
    const appRow = await one(`select public_objects from foundation.apps where id = 'foundation'`);
    E(`the foundation's apps row lists the six doorways, and equals the ownership map (${DOORWAYS_0009.filter((d) => (appRow.public_objects as string[]).includes(d)).length}/${DOORWAYS_0009.length})`,
      DOORWAYS_0009.length === 6 && DOORWAYS_0009.every((d) => (appRow.public_objects as string[]).includes(d))
      && JSON.stringify([...(appRow.public_objects as string[])].sort()) === JSON.stringify([...OWNERSHIP.publicObjects.foundation].sort()));

    // ── Live, everything here is owned by foundation_owner, which obeys forced row rules: rehearsed ───────────
    await db.query('savepoint handed9');
    try {
      const noneMap = Object.fromEntries(OWNERS.map((o) => [o, [] as string[]])) as Record<(typeof OWNERS)[number], string[]>;
      for (const s of handoverSql({ schemas: { ...noneMap, foundation: ['foundation'] }, publicObjects: { ...noneMap, foundation: [...PUBLIC_WRAPPERS] }, ledgers: OWNERSHIP.ledgers }))
        await db.query(s);
      const owners = (await one(`select string_agg(distinct pg_get_userbyid(proowner), ',') as o from pg_proc where oid = any($1::regprocedure[])`, [FUNCS])).o;
      const g = await rows(owner, 'select * from public.ostiarch_grid()');
      const jg = await rows(joan, 'select * from public.ostiarch_grid()');
      const jl = await rows(joan, 'select * from public.ostiarch_log()');
      const ja = await rows(jane, 'select public.my_account() as a');
      const lc = await rows(owner, 'select * from public.log_check()');
      const ar = await rows(joan, `select * from public.ostiarch_app_roles('palimpath')`);
      E(`owned by ${owners}, every doorway still answers as before (grid ${g.length}/${ownerGrid.length}, Joan's ${jg.length}/${joanGrid.length}; her log ${jl.length}/${joanLog.length}; Jane's apps ${(ja[0].a as { apps: Row[] } | null)?.apps.length}; check ${words(lc)}; roles ${ar.length}/12)`,
        owners === 'foundation_owner' && g.length === ownerGrid.length && jg.length === joanGrid.length && jl.length === joanLog.length
        && (ja[0].a as { apps: Row[] } | null)?.apps.length === 1 && lc.length === 1 && lc[0].ok === true && ar.length === 12);
    } catch (e) { E(`the reads owned by foundation_owner (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint handed9'); await db.query('reset role'); }
  } catch (e) {
    expect(`reads0009 (${describeDbError(e)})`, false);
  } finally {
    await db.query('rollback to savepoint reads0009');
  }
}
