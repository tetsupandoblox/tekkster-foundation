// Block requests0011 of the scratch suite (foundation 0.8.1, Task 1): the locked requests tables, the note rule, and the
// change kinds request_role, cancel_request and leave_app, which 0011 adds to the one change path. Run from
// scripts/test-scratch.ts after 0011 is applied, inside the suite's one transaction; everything here is rolled back in its
// own savepoint before it returns.
// Made-up people only (Jane Doe, John Smith, Joan Anderson, Yuri Yellow), with .invalid addresses built at run time.
// SUNSET(leaving-supabase): visitors are Supabase's authenticated role, signed in through request.jwt.claims (register entry 6).
import { createHash } from 'node:crypto';
import type pg from 'pg';
import { addMadeUpSignIn, describeDbError } from '../src/db/index';
import { NOTE_CASES } from '../ostiarch/lib/note-cases';

type Expect = (label: string, pass: boolean) => void;
type Who = { label: string; sub: string; email: string; id: string };
type Reply = { id?: string; code?: string; message?: string };
type Line = { id: string; actor: string | null; kind: string; app: string | null; subject: string | null; detail: Record<string, unknown> };
const cut = (s: string, n = 110) => (s.length <= n ? s : `${s.slice(0, Math.max(s.lastIndexOf(' ', n), 1))}…`);
// A flat JSON object, keys in order, so two details compare whatever order the database wrote them in.
const flat = (o: unknown) => JSON.stringify(Object.fromEntries(Object.entries((o ?? {}) as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))));
const WHEN = String.raw`\d{1,2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2} UTC`; // when_words: 13 Dec 2026, 14:05 UTC
const NO_SUCH = /^Not allowed: there is no such request here for you to act on\.$/;
const BELOW_ADMIN = /^Not allowed: only someone whose role in palimpath ranks below Admin can ask to be its Admin\.$/;
const HAND_OVER = /^Not allowed: the App owner can't leave [a-z_]+: hand it over to someone else first, then leave as its Admin\.$/;

export async function requests0011(db: pg.Client, expect: Expect, ctx: { ownerSub: string; ownerEmail: string }): Promise<void> {
  const E = (label: string, pass: boolean) => expect(`requests0011: ${label}`, pass);
  await db.query('savepoint requests0011');
  try {
    const at = (local: string) => [local, 'example.invalid'].join('@'); // built at run time: no address in this file
    const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0] as Record<string, unknown>;
    const idOf = async (email: string) => (await one('select id from foundation.members where email = $1 and left_at is null', [email]))?.id as string;
    const signUp = async (label: string, email: string, name: string): Promise<Who> => {
      const sub = await addMadeUpSignIn(db, email);
      await db.query('insert into public.members (email, name) values ($1, $2)', [email, name]);
      return { label, sub, email, id: await idOf(email) };
    };

    // ── The people ──────────────────────────────────────────────────────────────────────────────────────────────
    // Jane: App owner of palimpath (the platform owner hands it over and stays its Admin). Joan: Admin of palimpath. John:
    // Member of palimpath and of foundation. Yuri: in palimpath with a custom role, helper (rank 60, above Admin's 50), ticked
    // with use and manage_people but not read_log. Set as master.
    const owner: Who = { label: 'the platform owner', sub: ctx.ownerSub, email: ctx.ownerEmail, id: await idOf(ctx.ownerEmail) };
    const jane = await signUp('Jane (App owner of palimpath)', at('jane.doe'), 'Jane Doe');
    const joan = await signUp('Joan (Admin of palimpath)', at('joan.anderson'), 'Joan Anderson');
    const john = await signUp('John (Member of palimpath and foundation)', at('john.smith'), 'John Smith');
    const yuri = await signUp('Yuri (helper of palimpath, rank 60)', at('yuri.yellow'), 'Yuri Yellow');
    const stranger: Who = { label: 'a signed-in stranger', sub: await addMadeUpSignIn(db, at('stranger')), email: at('stranger'), id: '' };
    await db.query(`update foundation.role_assignments set role = 'admin' where member_id = $1 and app = 'palimpath'`, [owner.id]);
    await db.query(`insert into foundation.roles (app, role, label, rank) values ('palimpath', 'helper', 'Helper', 60)`);
    await db.query(`insert into foundation.role_capabilities (app, role, capability) values ('palimpath', 'helper', 'use'), ('palimpath', 'helper', 'manage_people')`);
    await db.query(`insert into foundation.role_assignments (member_id, app, role) values ($1, 'palimpath', 'app_owner'), ($2, 'palimpath', 'admin'),
      ($3, 'palimpath', 'member'), ($3, 'foundation', 'member'), ($4, 'palimpath', 'helper')
      on conflict (member_id, app) do update set role = excluded.role`, [jane.id, joan.id, john.id, yuri.id]);

    const logCount = async () => Number((await one('select count(*) as n from foundation.change_log')).n);
    const lastLine = async () => (await one('select id, actor, kind, app, subject, detail from foundation.change_log order by id desc limit 1')) as Line;
    const requestOf = async (id: number) => one('select id, member_id, app, role, note, from_role, status, decided_by from foundation.role_requests where id = $1', [id]);
    const waitingOf = async (who: Who, app: string) => Number((await one(`select id from foundation.role_requests where member_id = $1 and app = $2 and status = 'waiting'`, [who.id, app]))?.id ?? 0);
    const squareOf = async (who: Who, app: string) => ((await one('select role from foundation.role_assignments where member_id = $1 and app = $2', [who.id, app]))?.role ?? null) as string | null;
    const state = async () => (await one(`select md5(concat_ws('|',
        coalesce((select string_agg(x::text, ',' order by x::text) from foundation.role_assignments x), ''),
        coalesce((select string_agg(x::text, ',' order by x::text) from foundation.role_requests x), ''),
        coalesce((select string_agg(x::text, ',' order by x::text) from foundation.request_abstentions x), ''))) as h`)).h as string;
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
    // Accepted: a log id back, exactly one more line, of this kind, by this person, for this app, about them (the subject of
    // every kind here is the requester or the leaver: the caller).
    const accepted = async (who: Who, kind: string, app: string, detail: unknown) => {
      const before = await logCount();
      const r = await act(who, kind, app, detail);
      const after = await logCount();
      const line = r.id ? await lastLine() : undefined;
      const ok = !!r.id && after === before + 1 && String(line?.id) === r.id && line?.kind === kind && line?.actor === who.id && line?.app === app && line?.subject === who.id;
      return { ok, line, words: r.id ? `log ${before} → ${after}` : `refused ${r.code}: ${cut(r.message ?? '', 100)}` };
    };
    // Refused: the code given, these words, no @ in them, nothing written, nothing logged.
    const refusal = async (l: string, who: Who, kind: string, app: string | null, detail: unknown, words: RegExp, code: string) => {
      const before = { log: await logCount(), state: await state() };
      const r = await act(who, kind, app, detail);
      const after = { log: await logCount(), state: await state() };
      const ok = r.code === code && words.test(r.message ?? '') && !/@/.test(r.message ?? '') && after.log === before.log && after.state === before.state;
      return ok ? '' : `${l}: ${r.id ? `ACCEPTED (log ${r.id})` : `${r.code} "${cut(r.message ?? '', 90)}"`}${after.log !== before.log ? '; logged' : ''}${after.state !== before.state ? '; written' : ''}`;
    };
    const refusals = async (label: string, cases: [string, Who, string, string | null, unknown, RegExp, string][]) => {
      const wrong: string[] = [];
      for (const [l, who, kind, app, detail, words, code] of cases) { const w = await refusal(l, who, kind, app, detail, words, code); if (w) wrong.push(w); }
      E(`${label} (${cases.length - wrong.length}/${cases.length} refused, nothing written, nothing logged${wrong.length ? `; wrong: ${wrong.join('; ')}` : ''})`, wrong.length === 0);
      return wrong.length === 0;
    };
    // Cut a function's text between its "-- <name>: begin" and "-- <name>: end" markers, and re-create it.
    const cutOut = async (fn: string, marker: string) => {
      const def = (await one(`select pg_get_functiondef($1::regprocedure) as d`, [fn])).d as string;
      const cutDef = def.replace(new RegExp(`-- ${marker}: begin[\\s\\S]*?-- ${marker}: end`), '');
      if (cutDef !== def) await db.query(cutDef);
      return cutDef !== def;
    };
    const ask = (note: unknown) => ({ role: 'admin', note });

    // ── The note rule ───────────────────────────────────────────────────────────────────────────────────────────
    // The same table Ostiarch's noteProblem is held to (ostiarch/lib/note-cases.ts): the database's rule must accept and
    // refuse exactly those cases, so the two can't drift apart.
    const differ: string[] = [];
    for (const [note, ok] of NOTE_CASES) {
      const problem = (await one('select foundation.request_note_problem(trim($1)) as p', [note])).p as string | null;
      if ((problem === null) !== ok) differ.push(`${JSON.stringify(note).slice(0, 40)}: ${problem ?? 'accepted'}`);
    }
    E(`the database's note rule agrees with Ostiarch's on every shared case (${NOTE_CASES.length - differ.length}/${NOTE_CASES.length}${differ.length ? `; differ: ${differ.join('; ')}` : ''})`,
      NOTE_CASES.length >= 15 && differ.length === 0);
    // Refused before John has asked, so no other rule ("you already asked") answers first: these words are the note rule's.
    await refusals('every refused note is refused in plain words (22023), whatever it hides', NOTE_CASES.filter(([, ok]) => !ok)
      .map(([note]) => [`note ${JSON.stringify(note).slice(0, 24)}`, john, 'request_role', 'palimpath', ask(note), /^A note is /, '22023'] as [string, Who, string, string | null, unknown, RegExp, string]));
    await refusals('a note that is not text is refused', [
      ['a number', john, 'request_role', 'palimpath', ask(5), /note is text, or null/, '22023'],
    ]);

    // ── Asking ──────────────────────────────────────────────────────────────────────────────────────────────────
    const NOTE = 'Happy to help with the map tiles';
    const first = await accepted(john, 'request_role', 'palimpath', ask(NOTE));
    const firstId = await waitingOf(john, 'palimpath');
    const firstRow = await requestOf(firstId);
    const sha = createHash('sha256').update(NOTE).digest('hex');
    E(`John (Member) asks to be Admin of palimpath, with a note: accepted, one request_role line about him, detail exactly {request, role, note_sha256, closed: null} (${first.words}; ${JSON.stringify(first.line?.detail)}; row ${firstRow ? `${firstRow.status}, from ${firstRow.from_role}` : 'none'})`,
      first.ok && firstId > 0 && flat(first.line?.detail) === flat({ request: firstId, role: 'admin', note_sha256: sha, closed: null })
      && firstRow?.note === NOTE && firstRow?.from_role === 'member' && firstRow?.status === 'waiting' && firstRow?.role === 'admin');
    const noteInLog = async (note: string) => Number((await one('select count(*) as n from foundation.change_log where strpos(detail::text, $1) > 0', [note])).n);
    const inLog = await noteInLog(NOTE);
    E(`the note is not in the Log: no line's detail holds its text (${inLog} lines do)`, first.ok && inLog === 0);
    // Sabotage: the note written into the line beside its fingerprint, and the line above goes red.
    await db.query('savepoint note_in_log');
    try {
      const def = (await one(`select pg_get_functiondef('foundation.apply_request_role(text, jsonb)'::regprocedure) as d`)).d as string;
      const leaky = def.replace(`'closed', closed)`, `'closed', closed, 'note', given)`);
      await db.query(leaky);
      await db.query(`update foundation.role_requests set status = 'cancelled', decided_at = now() where id = $1`, [firstId]);
      const NOTE2 = 'A second made-up note, for the sabotage';
      const again = await accepted(john, 'request_role', 'palimpath', ask(NOTE2));
      const leaked = await noteInLog(NOTE2);
      E(`...sabotage: with the note added to the line's detail (${leaky !== def ? 'added' : 'NOT added: text not found'}), the note-not-in-the-Log line goes red (${again.words}; ${leaked} line(s) hold it)`,
        leaky !== def && again.ok && leaked > 0);
    } catch (e) { E(`...sabotage: the note in the Log (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint note_in_log'); }

    const ALREADY = new RegExp(`^You already asked on ${WHEN}; it's waiting\\.$`);
    const FOUNDATION = /^Not allowed: Ostiarch's Admin is appointed directly by the platform owner, never asked for\.$/;
    const askRefused = await refusals('who may ask, and what: one waiting request, only Admin, never Ostiarch, only below Admin, only in your own app', [
      ['John again (his request is waiting)', john, 'request_role', 'palimpath', ask('Again'), ALREADY, '22023'],
      ['John, for foundation (Ostiarch itself)', john, 'request_role', 'foundation', ask(null), FOUNDATION, '42501'],
      ['Joan, already Admin of palimpath', joan, 'request_role', 'palimpath', ask(null), BELOW_ADMIN, '42501'],
      ['the platform owner (rank 100 everywhere; Admin of palimpath)', owner, 'request_role', 'palimpath', ask(null), BELOW_ADMIN, '42501'],
      ['Yuri, helper of palimpath, ranked above Admin', yuri, 'request_role', 'palimpath', ask(null), BELOW_ADMIN, '42501'],
      ['a signed-in stranger', stranger, 'request_role', 'palimpath', ask(null), /only a current guest/, '42501'],
      ['Jane, in an app she has no role in (vehiclecomparo)', jane, 'request_role', 'vehiclecomparo', ask(null), /^Not allowed: you can ask for Admin rights only in an app you have a role in\.$/, '42501'],
      ['John, for the role member', john, 'request_role', 'palimpath', { role: 'member', note: null }, /^Only Admin rights can be asked for/, '22023'],
      ['John, a detail too many', john, 'request_role', 'palimpath', { role: 'admin', note: null, member: jane.id }, /takes exactly these details: role, note/, '22023'],
      ['John, no note key', john, 'request_role', 'palimpath', { role: 'admin' }, /takes exactly these details: role, note/, '22023'],
      ['John, an app that does not exist', john, 'request_role', 'no_such_app', ask(null), /an app that exists and is not retired/, '22023'],
    ]);
    await db.query('savepoint retired');
    try {
      await db.query(`update foundation.apps set status = 'retired' where id = 'palimpath'`);
      await refusals('a retired app is refused (22023), even to a guest with a role in it', [
        ['John, Member of the retired palimpath', john, 'request_role', 'palimpath', ask(null), /an app that exists and is not retired/, '22023'],
      ]);
    } catch (e) { E(`a retired app (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint retired'); }
    // Sabotage: Ostiarch's own rule cut out of request_problem, and John's request for foundation goes through.
    await db.query('savepoint no_foundation_rule');
    try {
      const done = await cutOut('foundation.request_problem(text, text)', 'foundation is never asked for');
      const through = await accepted(john, 'request_role', 'foundation', ask(null));
      E(`...sabotage: with "foundation is never asked for" cut out of request_problem (${done ? 'cut' : 'NOT cut: markers missing'}), John's request for foundation goes through (${through.words})`,
        askRefused && done && through.ok);
    } catch (e) { E(`...sabotage: the foundation rule cut (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint no_foundation_rule'); }
    // Sabotage: the one-waiting check cut out of request_problem. John's second ask now meets the database's own rule
    // (one_waiting_request, 23505): the words stand on a unique index, not only on the code.
    await db.query('savepoint no_waiting_rule');
    try {
      const done = await cutOut('foundation.request_problem(text, text)', 'one waiting request');
      const before = await logCount();
      const second = await act(john, 'request_role', 'palimpath', ask('Again'));
      E(`...sabotage: with "one waiting request" cut out of request_problem (${done ? 'cut' : 'NOT cut: markers missing'}), John's second ask fails at the unique index one_waiting_request (${second.id ? 'ACCEPTED' : `${second.code}: ${cut(second.message ?? '', 90)}`})`,
        done && !second.id && second.code === '23505' && /one_waiting_request/.test(second.message ?? '') && (await logCount()) === before);
    } catch (e) { E(`...sabotage: the one-waiting rule cut (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint no_waiting_rule'); }

    // ── Seven days after a decline: exact time, not days ────────────────────────────────────────────────────────
    // Declined by hand, as master (the deciding kinds are 0.8.1's later work).
    const DECLINED = /^Your request was declined on .+\. You can ask again from .+\.$/;
    const declineAt = (ago: string) => db.query(`update foundation.role_requests set status = 'declined', decided_at = now() - $2::interval where id = $1`, [firstId, ago]);
    await declineAt('6 days 23 hours');
    const sixDays = await refusal('6 days 23 hours after the decline', john, 'request_role', 'palimpath', ask(null), DECLINED, '22023');
    const words7 = (await act(john, 'request_role', 'palimpath', ask(null))).message ?? '';
    await declineAt('6 days 23 hours 59 minutes'); // 7 days less a minute
    const almost = await refusal('7 days less a minute after the decline', john, 'request_role', 'palimpath', ask(null), DECLINED, '22023');
    E(`a declined request: asking again within 7 days is refused, naming both times in UTC (${sixDays || cut(words7, 120)}), and still at 7 days less a minute: exact time, never days (${almost || 'refused'})`,
      sixDays === '' && almost === '' && new RegExp(`declined on ${WHEN}\\. You can ask again from ${WHEN}\\.$`).test(words7));
    await declineAt('7 days 1 minute');
    const after7 = await accepted(john, 'request_role', 'palimpath', ask(null));
    const secondId = await waitingOf(john, 'palimpath');
    E(`...and 7 days and a minute after it, John may ask again: accepted, nothing closed, no note (${after7.words}; ${JSON.stringify(after7.line?.detail)})`,
      after7.ok && secondId > 0 && secondId !== firstId && flat(after7.line?.detail) === flat({ request: secondId, role: 'admin', note_sha256: null, closed: null }));

    // ── Cancel ──────────────────────────────────────────────────────────────────────────────────────────────────
    const cancelled = await accepted(john, 'cancel_request', 'palimpath', { request: secondId });
    const cRow = await requestOf(secondId);
    E(`John cancels his waiting request: one cancel_request line {request}, the request cancelled, by him (${cancelled.words}; ${JSON.stringify(cancelled.line?.detail)}; ${cRow?.status}, by ${cRow?.decided_by === john.id ? 'John' : cRow?.decided_by})`,
      cancelled.ok && flat(cancelled.line?.detail) === flat({ request: secondId }) && cRow?.status === 'cancelled' && cRow?.decided_by === john.id);
    const third = await accepted(john, 'request_role', 'palimpath', ask(null));
    const thirdId = await waitingOf(john, 'palimpath');
    E(`...John asks again at once (a cancel holds no wait) (${third.words})`, third.ok && thirdId > 0);
    await refusals("cancelling: only your own, only in its app, only while waiting; someone else's request reads as no such request, never \"Already answered\"", [
      ['John cancels his cancelled request again', john, 'cancel_request', 'palimpath', { request: secondId }, new RegExp(`^Already answered: this request was cancelled on ${WHEN}\\.$`), '22023'],
      ["Joan cancels John's waiting request", joan, 'cancel_request', 'palimpath', { request: thirdId }, NO_SUCH, '42501'],
      ["Joan cancels John's already cancelled request", joan, 'cancel_request', 'palimpath', { request: secondId }, NO_SUCH, '42501'],
      ['Joan cancels a request that does not exist', joan, 'cancel_request', 'palimpath', { request: 999999999 }, NO_SUCH, '42501'],
      ['the platform owner cancels John\'s request', owner, 'cancel_request', 'palimpath', { request: thirdId }, NO_SUCH, '42501'],
      ['John names his request under another app (vehiclecomparo)', john, 'cancel_request', 'vehiclecomparo', { request: thirdId }, NO_SUCH, '42501'],
      ['John names his request under foundation', john, 'cancel_request', 'foundation', { request: thirdId }, NO_SUCH, '42501'],
      ['John, a request that is not a number', john, 'cancel_request', 'palimpath', { request: 'x' }, /names a request by its number/, '22023'],
      ['John, a detail too many', john, 'cancel_request', 'palimpath', { request: thirdId, member: john.id }, /takes exactly these details: request/, '22023'],
      ['a signed-in stranger', stranger, 'cancel_request', 'palimpath', { request: thirdId }, /only a current guest/, '42501'],
    ]);

    // ── No longer needed, then a re-ask ─────────────────────────────────────────────────────────────────────────
    // John's square is removed and re-added as Member, as master (a new set_at: clock time, since now() is the
    // transaction's start and would read as the same square).
    await db.query(`delete from foundation.role_assignments where member_id = $1 and app = 'palimpath'`, [john.id]);
    await db.query(`insert into foundation.role_assignments (member_id, app, role, set_at) values ($1, 'palimpath', 'member', clock_timestamp())`, [john.id]);
    const stillNeeded = (await one('select foundation.request_still_needed($1) as n', [thirdId])).n;
    E(`when John's square is removed and re-added, his waiting request is no longer needed (request_still_needed: ${stillNeeded})`, stillNeeded === false);
    const reask = await accepted(john, 'request_role', 'palimpath', ask(null));
    const fourthId = await waitingOf(john, 'palimpath');
    const oldRow = await requestOf(thirdId);
    E(`...and John may ask again: accepted, the old request closed as no_longer_needed and named as "closed", the log one line longer (${reask.words}; ${JSON.stringify(reask.line?.detail)}; old: ${oldRow?.status})`,
      reask.ok && fourthId > 0 && fourthId !== thirdId && oldRow?.status === 'no_longer_needed'
      && flat(reask.line?.detail) === flat({ request: fourthId, role: 'admin', note_sha256: null, closed: thirdId }));
    await refusals('a request closed as no longer needed is answered, and can\'t be cancelled', [
      ['John cancels the closed one', john, 'cancel_request', 'palimpath', { request: thirdId }, new RegExp(`^Already answered: this request was closed as no longer needed on ${WHEN}\\.$`), '22023'],
    ]);

    // ── Leave this app ──────────────────────────────────────────────────────────────────────────────────────────
    const left = await accepted(john, 'leave_app', 'palimpath', {});
    const leftRow = await requestOf(fourthId);
    E(`John leaves palimpath with a request waiting: one leave_app line {from_role: member, cancelled}, his square gone, the request cancelled (${left.words}; ${JSON.stringify(left.line?.detail)}; square ${await squareOf(john, 'palimpath')}; request ${leftRow?.status}); he stays a guest (foundation: ${await squareOf(john, 'foundation')})`,
      left.ok && flat(left.line?.detail) === flat({ from_role: 'member', cancelled: fourthId }) && (await squareOf(john, 'palimpath')) === null
      && leftRow?.status === 'cancelled' && leftRow?.decided_by === john.id && (await squareOf(john, 'foundation')) === 'member');
    await refusals('leaving: never the App owner (hand over first), only an app you are in, only yourself', [
      ['Jane, App owner of palimpath', jane, 'leave_app', 'palimpath', {}, HAND_OVER, '42501'],
      ['the platform owner, from foundation', owner, 'leave_app', 'foundation', {}, HAND_OVER, '42501'],
      ['John, from vehiclecomparo (no role there)', john, 'leave_app', 'vehiclecomparo', {}, /^You have no role in vehiclecomparo to leave\.$/, '22023'],
      ['John, from palimpath again', john, 'leave_app', 'palimpath', {}, /^You have no role in palimpath to leave\.$/, '22023'],
      ['John, naming someone else', john, 'leave_app', 'foundation', { member: jane.id }, /takes no details/, '22023'],
      ['a signed-in stranger', stranger, 'leave_app', 'palimpath', {}, /only a current guest/, '42501'],
    ]);
    await db.query(`insert into foundation.role_assignments (member_id, app, role) values ($1, 'foundation', 'admin')`, [joan.id]);
    const copyBefore = (await one('select role from foundation.members where id = $1', [joan.id])).role;
    const joanLeft = await accepted(joan, 'leave_app', 'foundation', {});
    const copyAfter = (await one('select role from foundation.members where id = $1', [joan.id])).role;
    E(`Joan, Admin of foundation, leaves it: accepted, and her members.role copy follows (${joanLeft.words}; ${JSON.stringify(joanLeft.line?.detail)}; copy ${copyBefore} → ${copyAfter}; still Admin of palimpath: ${await squareOf(joan, 'palimpath')})`,
      joanLeft.ok && flat(joanLeft.line?.detail) === flat({ from_role: 'admin', cancelled: null }) && copyBefore === 'admin' && copyAfter === 'member'
      && (await squareOf(joan, 'foundation')) === null && (await squareOf(joan, 'palimpath')) === 'admin');

    // ── The chain, the locks, and who may call what ─────────────────────────────────────────────────────────────
    const v = await one('select ok, checked, first_bad from foundation.verify_change_log()');
    E(`the change log's chain still verifies after these changes (${JSON.stringify(v)})`, v.ok === true && Number(v.checked) > 0 && v.first_bad === null);
    const ROLES = ['anon', 'authenticated', 'service_role', 'palimpath_owner', 'vehiclecomparo_owner'];
    const locks = (await db.query(`select c.relname as t, c.relrowsecurity and c.relforcerowsecurity as forced,
        (select count(*) from pg_policy p where p.polrelid = c.oid)::int as rules,
        (select string_agg(pg_get_userbyid(u), ',') from pg_policy p, unnest(p.polroles) u where p.polrelid = c.oid) as rule_for,
        (select string_agg(r, ',') from unnest($1::text[]) r where has_table_privilege(r, c.oid, 'select,insert,update,delete,truncate,references,trigger')) as holders,
        (select string_agg(r, ',') from unnest($1::text[]) r where has_sequence_privilege(r, 'foundation.role_requests_id_seq', 'usage,select,update')) as seq
      from pg_class c where c.oid = any(array['foundation.role_requests', 'foundation.request_abstentions']::regclass[]) order by c.relname`, [ROLES])).rows;
    E(`the two new tables are locked: forced row rules, one rule for foundation_owner only, no rights for visitors, the server or the apps (${JSON.stringify(locks)})`,
      locks.length === 2 && locks.every((l) => l.forced === true && l.rules === 1 && l.rule_for === 'foundation_owner' && l.holders === null && l.seq === null));
    const FUNCS = ['foundation.request_note_problem(text)', 'foundation.when_words(timestamptz)', 'foundation.request_still_needed(bigint)',
      'foundation.request_problem(text,text)', 'foundation.take_request(text,bigint,boolean)', 'foundation.apply_request_role(text,jsonb)',
      'foundation.apply_cancel_request(text,jsonb)', 'foundation.apply_leave_app(text,jsonb)', 'foundation.request_change(text,text,jsonb)'];
    const open = (await db.query(`select f, (select string_agg(r, ',' order by r) from unnest($2::text[]) r where has_function_privilege(r, f::regprocedure, 'execute')) as who
      from unnest($1::text[]) f order by f`, [FUNCS, ROLES])).rows.filter((r) => r.who);
    const definer = (await db.query(`select p.oid::regprocedure::text as f from pg_proc p where p.oid = any($1::regprocedure[]) and p.prosecdef`, [FUNCS])).rows.map((r) => r.f as string).sort().join(',');
    E(`who may call what: 0011's functions are nobody's but their owner's, with the Supabase-style defaults in force (${open.length ? open.map((r) => `${r.f}: ${r.who}`).join('; ') : `0/${FUNCS.length} open`}); the new ones run with their caller's rights (definers: ${definer})`,
      open.length === 0 && definer === 'foundation.request_change(text,text,jsonb)');
  } catch (e) {
    expect(`requests0011 (${describeDbError(e)})`, false);
  } finally {
    await db.query('reset role').catch(() => {});
    await db.query('rollback to savepoint requests0011');
  }
}
