// Block requests0011 of the scratch suite (foundation 0.8.1, Tasks 1 to 3): the locked requests tables, the note rule, the
// change kinds request_role, cancel_request and leave_app, and the deciding kinds decide_request and abstain_request with
// their one "who decides" rule (may_decide), which 0011 adds to the one change path; and Ostiarch's reads of them, the
// doorway ostiarch_requests and my_account's request state, each held to the rule its change kind refuses with. Run from
// scripts/test-scratch.ts after 0011 is applied, inside the suite's one transaction; everything here is rolled back in its
// own savepoint before it returns.
// Made-up people only (Jane Doe, John Smith, Joan Anderson, Yuri Yellow, Vera Violet, Rita Rose), with .invalid addresses built at run time.
// SUNSET(leaving-supabase): visitors are Supabase's authenticated role, signed in through request.jwt.claims (register entry 6).
import { createHash } from 'node:crypto';
import type pg from 'pg';
import { addMadeUpSignIn, claimsFor, describeDbError, OWNERSHIP } from '../src/db/index';
import { NOTE_CASES } from '../ostiarch/lib/note-cases';
import { definitionIn } from './scratch-security0012';

type Expect = (label: string, pass: boolean) => void;
type Who = { label: string; sub: string; email: string; id: string };
type Reply = { id?: string; code?: string; message?: string };
type Line = { id: string; actor: string | null; kind: string; app: string | null; subject: string | null; detail: Record<string, unknown> };
type Row = Record<string, unknown>;
type Account = { apps: { id: string; may_request: boolean; request: Record<string, unknown> | null }[] } | null;
// A full ISO time with its offset, as Postgres writes a timestamptz into JSON: never a bare date.
const FULL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}(:\d{2})?)$/;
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
    // A read, signed in as the person (Supabase's authenticated role), rolled back so it leaves nothing behind.
    const claims = (who: Who) => JSON.stringify(claimsFor(who.sub, who.email));
    const read = async (who: Who, sql = 'select * from public.ostiarch_requests()'): Promise<Row[]> => {
      await db.query('savepoint rd');
      try {
        await db.query("select set_config('request.jwt.claims', $1, true)", [claims(who)]);
        await db.query('set local role authenticated');
        return (await db.query(sql)).rows as Row[];
      } finally { await db.query('rollback to savepoint rd'); }
    };
    const accountOf = async (who: Who) => (await read(who, 'select public.my_account() as a'))[0]?.a as Account;
    // Accepted: a log id back, exactly one more line, of this kind, by this person, for this app, about the subject: the
    // caller for asking, cancelling and leaving; the requester for deciding and abstaining.
    const accepted = async (who: Who, kind: string, app: string, detail: unknown, subject: Who = who) => {
      const before = await logCount();
      const r = await act(who, kind, app, detail);
      const after = await logCount();
      const line = r.id ? await lastLine() : undefined;
      const ok = !!r.id && after === before + 1 && String(line?.id) === r.id && line?.kind === kind && line?.actor === who.id && line?.app === app && line?.subject === subject.id;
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
    // The table of note cases (ostiarch/lib/note-cases.ts): the database is the only judge of which characters a note may
    // hold (Ostiarch's noteProblem checks length only), so its rule must accept and refuse exactly those cases.
    const differ: string[] = [];
    for (const [note, ok] of NOTE_CASES) {
      const problem = (await one('select foundation.request_note_problem(trim($1)) as p', [note])).p as string | null;
      if ((problem === null) !== ok) differ.push(`${JSON.stringify(note).slice(0, 40)}: ${problem ?? 'accepted'}`);
    }
    E(`the database's note rule gives every note case its answer (ostiarch/lib/note-cases.ts) (${NOTE_CASES.length - differ.length}/${NOTE_CASES.length}${differ.length ? `; differ: ${differ.join('; ')}` : ''})`,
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
      // From 0.8.2 (0012, section 5) a guest with no role in an app hears the same words whether it exists or not.
      ['John, an app that does not exist', john, 'request_role', 'no_such_app', ask(null), /^Not allowed: you can ask for Admin rights only in an app you have a role in\.$/, '42501'],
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

    // ── Who decides: one rule, held to set_role's ───────────────────────────────────────────────────────────────
    // Vera: Member of vehiclecomparo only. John is back in palimpath as Member (as master, with a new set_at: clock time),
    // and asks. Any other palimpath square (from earlier in the suite) is cleared, as master, so the people who could
    // decide are exactly the platform owner, Jane and Joan.
    const vera = await signUp('Vera (Member of vehiclecomparo only)', at('vera.violet'), 'Vera Violet');
    await db.query(`insert into foundation.role_assignments (member_id, app, role) values ($1, 'vehiclecomparo', 'member')
      on conflict (member_id, app) do update set role = excluded.role`, [vera.id]);
    await db.query(`insert into foundation.role_assignments (member_id, app, role, set_at) values ($1, 'palimpath', 'member', clock_timestamp())`, [john.id]);
    const cleared = (await db.query(`delete from foundation.role_assignments where app = 'palimpath' and not (member_id = any($1::uuid[]))`,
      [[owner.id, jane.id, joan.id, john.id, yuri.id]])).rowCount;
    const asked = await accepted(john, 'request_role', 'palimpath', ask('Ready to look after the volunteers'));
    const reqId = await waitingOf(john, 'palimpath');
    E(`for the deciding lines, John (Member of palimpath again) asks to be its Admin (${asked.words}; ${cleared} other palimpath square(s) cleared)`,
      asked.ok && reqId > 0);

    const short = (w: Who) => (w === owner ? 'the platform owner' : w.label.replace(/ \(.*/, ''));
    const mayDecide = async (w: Who, id = reqId) => (await one('select foundation.may_decide($1::uuid, $2::bigint) as d', [w.id, id])).d as boolean;
    const decidersLeft = async (id = reqId) => Number((await one('select foundation.deciders_left($1::bigint) as n', [id])).n);
    const six = [owner, jane, joan, john, yuri, vera];
    const said = new Map<Who, boolean>();
    for (const w of six) said.set(w, await mayDecide(w));
    const sees = said.get(owner) === true && said.get(jane) === true && said.get(joan) === true
      && said.get(john) === false && said.get(yuri) === false && said.get(vera) === false;
    E(`who could decide John's request (may_decide): the platform owner, Jane and Joan; never John (the requester), Yuri (helper lacks read_log) or Vera (a Member of vehiclecomparo) (${six.map((w) => `${short(w)}: ${said.get(w)}`).join(', ')})`, sees);
    // The app must be active, as can() asks: on a retired app nobody could decide, the platform owner included.
    await db.query('savepoint retired_deciders');
    try {
      await db.query(`update foundation.apps set status = 'retired' where id = 'palimpath'`);
      const yes: string[] = [];
      for (const w of six) if (await mayDecide(w)) yes.push(short(w));
      E(`...and nobody could decide it once palimpath is retired, the platform owner included, as can() says (${yes.length}/${six.length} say yes${yes.length ? `: ${yes.join(', ')}` : ''}; 3/${six.length} while it was active)`,
        sees && yes.length === 0);
    } catch (e) { E(`...nobody decides on a retired app (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint retired_deciders'); }

    // For each of the six, in its own savepoint: may_decide says yes exactly when an Approve is accepted.
    const agreement = async () => {
      const differ: string[] = [];
      for (const w of six) {
        await db.query('savepoint agree');
        try {
          const may = await mayDecide(w);
          const r = await act(w, 'decide_request', 'palimpath', { request: reqId, decision: 'approve' });
          if (!!r.id !== may) differ.push(`${short(w)}: may_decide ${may}, Approve ${r.id ? 'accepted' : `refused (${r.code} ${cut(r.message ?? '', 80)})`}`);
        } finally { await db.query('rollback to savepoint agree'); }
      }
      return differ;
    };
    const agree = await agreement();
    E(`the one rule agrees with set_role: for each of the six, Approve (in its own savepoint) is accepted exactly when may_decide says yes (${six.length - agree.length}/${six.length} agree${agree.length ? `; differ: ${agree.join('; ')}` : ''})`,
      sees && agree.length === 0);
    // Sabotage: "holds every capability of admin" cut out of may_decide. Yuri (rank 60, manage_people, no read_log) now reads
    // as a decider, but put_square still refuses him: the agreement line goes red, naming him.
    await db.query('savepoint no_capability_clause');
    try {
      const done = await cutOut('foundation.may_decide(uuid, bigint)', "you can't give what you don't have");
      const differ = await agreement();
      E(`...sabotage: with "you can't give what you don't have" cut out of may_decide (${done ? 'cut' : 'NOT cut: markers missing'}), the agreement line goes red, naming Yuri (${differ.length ? differ.join('; ') : 'all agree'})`,
        sees && agree.length === 0 && done && differ.length === 1 && differ[0].startsWith('Yuri'));
    } catch (e) { E(`...sabotage: the capability clause cut (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint no_capability_clause'); }
    // The owner's literal question, asked directly: may_decide says yes exactly when that person could make John Admin
    // with set_role today (each in its own savepoint, rolled back).
    const direct: string[] = [];
    for (const w of six) {
      await db.query('savepoint agree_direct');
      try {
        const may = await mayDecide(w);
        const r = await act(w, 'set_role', 'palimpath', { member: john.id, role: 'admin' });
        if (!!r.id !== may) direct.push(`${short(w)}: may_decide ${may}, set_role ${r.id ? 'accepted' : `refused (${r.code} ${cut(r.message ?? '', 80)})`}`);
      } finally { await db.query('rollback to savepoint agree_direct'); }
    }
    E(`...and with set_role itself: for each of the six, making John Admin directly (in its own savepoint) is accepted exactly when may_decide says yes (${six.length - direct.length}/${six.length} agree${direct.length ? `; differ: ${direct.join('; ')}` : ''})`,
      sees && direct.length === 0);

    // ── Ostiarch's reads: ostiarch_requests and my_account ──────────────────────────────────────────────────────
    // Rita: in palimpath with a custom role, reader (rank 20), ticked with read_log only. Set as master. She reads the
    // Log there, and still sees no request: reading the Log is not deciding.
    const rita = await signUp('Rita (reader of palimpath: read_log only)', at('rita.rose'), 'Rita Rose');
    await db.query(`insert into foundation.roles (app, role, label, rank) values ('palimpath', 'reader', 'Reader', 20)`);
    await db.query(`insert into foundation.role_capabilities (app, role, capability) values ('palimpath', 'reader', 'read_log')`);
    await db.query(`insert into foundation.role_assignments (member_id, app, role) values ($1, 'palimpath', 'reader')`, [rita.id]);
    const ASK_NOTE = 'Ready to look after the volunteers';
    const callers = [owner, jane, joan, john, yuri, vera, rita, stranger];
    const rowOf = async (w: Who) => (await read(w)).find((r) => Number(r.id) === reqId);
    const deciders = [owner, jane, joan];
    // Who sees which row: the counts, and who sees what they shouldn't (a decider without John's row as it should read,
    // or anyone else with any row at all).
    const whoSees = async () => {
      const seen = new Map<Who, Row[]>();
      for (const w of callers) seen.set(w, await read(w));
      const wrong = callers.filter((w) => {
        if (!deciders.includes(w)) return seen.get(w)?.length !== 0;
        const r = seen.get(w)?.find((x) => Number(x.id) === reqId);
        return !(r && r.note === ASK_NOTE && r.requester_name === 'John Smith' && r.app === 'palimpath' && Array.isArray(r.abstained)
          && (r.abstained as string[]).length === 0 && r.i_abstained === false && r.on_you === false);
      }).map(short);
      return { wrong, counts: callers.map((w) => `${short(w)}: ${seen.get(w)?.length}`).join(', ') };
    };
    const audience = await whoSees();
    E(`who sees which request (ostiarch_requests): the platform owner, Jane and Joan see John's, with his note; John (the requester), Yuri (helper, no decider), Vera, Rita (read_log only) and a stranger see none (${audience.counts}${audience.wrong.length ? `; wrong: ${audience.wrong.join(', ')}` : ''})`,
      audience.wrong.length === 0);
    // Sabotage: the read's own audience filter (may_decide) cut out of ostiarch_requests, and the line above goes red,
    // naming who now sees a request that isn't theirs to decide: John, the requester, among them.
    await db.query('savepoint no_audience_filter');
    try {
      const done = await cutOut('foundation.ostiarch_requests()', 'only those who could decide it');
      const leaky = await whoSees();
      E(`...sabotage: with "only those who could decide it" cut out of ostiarch_requests (${done ? 'cut' : 'NOT cut: markers missing'}), the who-sees line goes red, naming John (${leaky.counts}; wrong: ${leaky.wrong.join(', ') || 'none'})`,
        audience.wrong.length === 0 && done && leaky.wrong.includes('John') && !leaky.wrong.some((n) => ['the platform owner', 'Jane', 'Joan'].includes(n)));
    } catch (e) { E(`...sabotage: the audience filter cut (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint no_audience_filter'); }
    // No new eyes: for every row any caller gets, that caller may already see the requester and every abstainer
    // (may_see_member, asked with that caller's sign-in, as master). Run at three moments; one line after the last.
    const eyesWrong: string[] = [];
    let eyesChecked = 0;
    const noNewEyes = async (moment: string) => {
      for (const w of callers) {
        const ids = (await read(w)).map((r) => Number(r.id));
        if (!ids.length) continue;
        await db.query('savepoint eyes');
        try {
          await db.query("select set_config('request.jwt.claims', $1, true)", [claims(w)]);
          const e = await one(`select count(*)::int as n, count(*) filter (where not coalesce(foundation.may_see_member(p.m), false))::int as hidden from (
              select q.member_id as m from foundation.role_requests q where q.id = any($1::bigint[])
              union all select x.member_id from foundation.request_abstentions x where x.request_id = any($1::bigint[])) p`, [ids]);
          eyesChecked += Number(e.n);
          if (Number(e.hidden) > 0) eyesWrong.push(`${moment}, ${short(w)}: ${e.hidden} of ${e.n} people not otherwise visible`);
        } finally { await db.query('rollback to savepoint eyes'); }
      }
    };
    // The abstaining agreement (pre-flight F8): may_abstain on a decider's row says yes exactly when their abstain is
    // accepted (tried in a savepoint, rolled back). Run at three moments; one line after the last.
    const abstainWrong: string[] = [];
    const abstainSaid: string[] = [];
    const abstainAgreement = async (moment: string) => {
      for (const w of deciders) {
        const row = await rowOf(w);
        const may = row?.may_abstain === true;
        await db.query('savepoint abstain_try');
        try {
          const r = await act(w, 'abstain_request', 'palimpath', { request: reqId });
          abstainSaid.push(`${short(w)} ${may ? 'yes' : 'no'}`);
          if (!!r.id !== may) abstainWrong.push(`${moment}, ${short(w)}: may_abstain ${row ? row.may_abstain : 'no row'}, abstain ${r.id ? 'accepted' : `refused (${r.code} ${cut(r.message ?? '', 60)})`}`);
        } finally { await db.query('rollback to savepoint abstain_try'); }
      }
    };
    await noNewEyes('before anyone abstained');
    await abstainAgreement('before anyone abstained');

    // my_account for John: his request in palimpath, waiting, with his note; he may not ask again there, nor for foundation.
    const johnAcc = await accountOf(john);
    const jPp = johnAcc?.apps.find((a) => a.id === 'palimpath');
    const jFd = johnAcc?.apps.find((a) => a.id === 'foundation');
    const ownerAcc = await accountOf(owner);
    E(`John's my_account: palimpath's request is his waiting one, with his note, and may_request is false there and for foundation; every request key is there, the times full ISO times (${jPp ? `${jPp.request?.status}, ${JSON.stringify(jPp.request?.note)}, may_request ${jPp.may_request}` : 'no palimpath row'}; foundation may_request ${jFd?.may_request}; keys ${Object.keys(jPp?.request ?? {}).sort().join(',')})`,
      !!jPp && Number(jPp.request?.id) === reqId && jPp.request?.status === 'waiting' && jPp.request?.note === ASK_NOTE && jPp.may_request === false
      && Object.keys(jPp.request ?? {}).sort().join() === 'ask_again_from,asked_at,decided_at,id,note,status'
      && FULL_TIME.test(String(jPp.request?.asked_at)) && jPp.request?.decided_at === null && jPp.request?.ask_again_from === null
      && jFd?.may_request === false);
    E(`...and the platform owner's: may_request is false in every app (rank 100 everywhere) (${ownerAcc?.apps.map((a) => `${a.id} ${a.may_request}`).join(', ')})`,
      (ownerAcc?.apps.length ?? 0) >= 3 && !!ownerAcc?.apps.every((a) => a.may_request === false));
    // The asking agreement: may_request says yes exactly when an ask is accepted, for John, Joan and the platform owner, in
    // each app they see (tried in a savepoint, rolled back). Run now and again once John's request is no longer needed.
    const askWrong: string[] = [];
    const askSaid: string[] = [];
    const askAgreement = async (moment: string) => {
      for (const w of [john, joan, owner]) {
        for (const a of (await accountOf(w))?.apps ?? []) {
          await db.query('savepoint ask_try');
          try {
            const r = await act(w, 'request_role', a.id, ask(null));
            askSaid.push(`${moment}: ${short(w)} ${a.id} ${a.may_request ? 'yes' : 'no'}`);
            if (!!r.id !== a.may_request) askWrong.push(`${moment}, ${short(w)} in ${a.id}: may_request ${a.may_request}, ask ${r.id ? 'accepted' : `refused (${r.code} ${cut(r.message ?? '', 60)})`}`);
          } finally { await db.query('rollback to savepoint ask_try'); }
        }
      }
    };
    // may_request is what it was in 0.8.1: 0012 (section 5) changes the order of request_problem's questions, never
    // their answers' yes or no. For every person in this block, in each app my_account lists, the read now and the read
    // with 0011's request_problem put back (in a savepoint, rolled back) agree. Run at two moments; one line after the last.
    const sameAs0011: string[] = [];
    const notSame: string[] = [];
    const mayRequestAsIn0011 = async (moment: string) => {
      const people = [owner, jane, joan, john, yuri, vera, rita];
      const reads = async () => {
        const out: string[] = [];
        for (const w of people) for (const a of (await accountOf(w))?.apps ?? []) out.push(`${short(w)} ${a.id} ${a.may_request}`);
        return out;
      };
      const now = await reads();
      let then: string[] = [];
      await db.query('savepoint as_in_0011');
      try {
        await db.query(definitionIn('0011_leave_and_requests.sql', 'request_problem'));
        then = await reads();
      } finally { await db.query('rollback to savepoint as_in_0011'); }
      sameAs0011.push(...now.map((x) => `${moment}: ${x}`));
      if (now.join('|') !== then.join('|')) notSame.push(`${moment}: now ${now.join(', ')}; as in 0011 ${then.join(', ')}`);
    };
    await askAgreement('John waiting');
    await mayRequestAsIn0011('John waiting');

    // ── Decline: refusals ───────────────────────────────────────────────────────────────────────────────────────
    // Yuri has manage_people in palimpath, so he passes the first check; then John's request reads to him exactly as a
    // request that doesn't exist. Vera has nothing in palimpath: stopped at manage_people, words that say nothing of it.
    const NEEDS_PEOPLE = /^Not allowed: this needs manage_people in palimpath\.$/;
    await refusals('declining: Yuri (manage_people, but no decider) reads exactly as for a request that does not exist; Vera and John are stopped at manage_people, which says nothing about the request; a decision is approve or decline', [
      ["Yuri declines John's request", yuri, 'decide_request', 'palimpath', { request: reqId, decision: 'decline' }, NO_SUCH, '42501'],
      ['Yuri declines request 999999 (none such), under palimpath', yuri, 'decide_request', 'palimpath', { request: 999999, decision: 'decline' }, NO_SUCH, '42501'],
      ["the platform owner names John's request under vehiclecomparo", owner, 'decide_request', 'vehiclecomparo', { request: reqId, decision: 'decline' }, NO_SUCH, '42501'],
      ["Vera (Member of vehiclecomparo) declines John's request, under palimpath", vera, 'decide_request', 'palimpath', { request: reqId, decision: 'decline' }, NEEDS_PEOPLE, '42501'],
      ['John declines his own request', john, 'decide_request', 'palimpath', { request: reqId, decision: 'decline' }, NEEDS_PEOPLE, '42501'],
      ["Joan, the decision 'promote'", joan, 'decide_request', 'palimpath', { request: reqId, decision: 'promote' }, /^decide_request's decision is approve or decline\.$/, '22023'],
      ['Joan, a request that is not a number', joan, 'decide_request', 'palimpath', { request: 'x', decision: 'decline' }, /^decide_request names a request by its number\.$/, '22023'],
      ['Joan, a detail too many', joan, 'decide_request', 'palimpath', { request: reqId, decision: 'decline', member: john.id }, /takes exactly these details: request, decision/, '22023'],
      ['a signed-in stranger', stranger, 'decide_request', 'palimpath', { request: reqId, decision: 'decline' }, /only a current guest/, '42501'],
    ]);

    // ── Abstain, and the final stop ─────────────────────────────────────────────────────────────────────────────
    const ABSTAINED = /^You abstained from this request, and abstaining is final: the others who can decide will answer it\.$/;
    const FINAL_STOP = /^Not allowed: the platform owner can't abstain: you are the final stop, so someone can always decide\. Approve or decline it\.$/;
    const ON_YOU = /^It's on you: you are the last person left who can decide this request, so you can't abstain\. Approve or decline it\.$/;
    const abstainedBy = async () => (await db.query('select member_id from foundation.request_abstentions where request_id = $1', [reqId])).rows.map((r) => r.member_id as string);
    // Sabotage trio, each in its own savepoint: the owner's abstain with one or both rules cut out of abstain_problem.
    const trio = async (label: string, markers: string[], through: boolean, words?: RegExp) => {
      await db.query('savepoint trio');
      try {
        const done: boolean[] = [];
        for (const m of markers) done.push(await cutOut('foundation.abstain_problem(uuid, bigint)', m));
        const before = await logCount();
        const r = await act(owner, 'abstain_request', 'palimpath', { request: reqId });
        const grew = (await logCount()) - before;
        const ok = done.every(Boolean) && (through ? !!r.id && grew === 1 : !r.id && r.code === '42501' && !!words?.test(r.message ?? '') && grew === 0);
        E(`...sabotage: ${label} (${done.every(Boolean) ? 'cut' : 'NOT cut: markers missing'}): ${r.id ? `accepted (log +${grew})` : `refused ${r.code}: ${cut(r.message ?? '', 90)}`}`, ok);
      } catch (e) { E(`...sabotage: ${label} (${describeDbError(e)})`, false); }
      finally { await db.query('rollback to savepoint trio'); }
    };
    // (a) before anyone has abstained.
    await trio('(a) with "the platform owner never abstains" cut and nobody else abstained yet, the platform owner\'s abstain goes through',
      ['the platform owner never abstains'], true);

    const joanOut = await accepted(joan, 'abstain_request', 'palimpath', { request: reqId }, john);
    const afterJoan = await abstainedBy();
    E(`Joan abstains: one abstain_request line about John, detail exactly {request}, and she is recorded (${joanOut.words}; ${JSON.stringify(joanOut.line?.detail)}; abstained: ${afterJoan.length})`,
      joanOut.ok && flat(joanOut.line?.detail) === flat({ request: reqId }) && afterJoan.length === 1 && afterJoan[0] === joan.id);
    {
      const [janeRow, joanRow, ownerRow] = [await rowOf(jane), await rowOf(joan), await rowOf(owner)];
      E(`...the read shows it: Jane's row says Joan abstained; Joan still sees the request, marked as hers to abstain no more; the platform owner's never offers abstaining (Jane: ${JSON.stringify(janeRow?.abstained)}; Joan: i_abstained ${joanRow?.i_abstained}, may_abstain ${joanRow?.may_abstain}; the platform owner: may_abstain ${ownerRow?.may_abstain})`,
        JSON.stringify(janeRow?.abstained) === JSON.stringify(['Joan Anderson']) && janeRow?.i_abstained === false && janeRow?.may_abstain === true
        && joanRow?.i_abstained === true && joanRow?.may_abstain === false && joanRow?.on_you === false && ownerRow?.may_abstain === false && ownerRow?.on_you === false);
      E(`...and Joan's own row never names her: its abstained list is empty, and i_abstained says it instead (Joan: abstained ${JSON.stringify(joanRow?.abstained)}, i_abstained ${joanRow?.i_abstained})`,
        JSON.stringify(joanRow?.abstained) === JSON.stringify([]) && joanRow?.i_abstained === true);
    }
    await noNewEyes('after Joan abstained');
    await abstainAgreement('after Joan abstained');
    await refusals("...and abstaining is final: Joan can't abstain again, approve or decline (\"You abstained\")", [
      ['Joan abstains again', joan, 'abstain_request', 'palimpath', { request: reqId }, ABSTAINED, '42501'],
      ['Joan approves after abstaining', joan, 'decide_request', 'palimpath', { request: reqId, decision: 'approve' }, ABSTAINED, '42501'],
      ['Joan declines after abstaining', joan, 'decide_request', 'palimpath', { request: reqId, decision: 'decline' }, ABSTAINED, '42501'],
    ]);
    const janeOut = await accepted(jane, 'abstain_request', 'palimpath', { request: reqId }, john);
    const oneLeft = await decidersLeft();
    E(`Jane, the App owner, may abstain too (${janeOut.words}); then one decider is left (deciders_left: ${oneLeft})`,
      janeOut.ok && flat(janeOut.line?.detail) === flat({ request: reqId }) && oneLeft === 1);
    {
      const ownerRow = await rowOf(owner);
      E(`...and the platform owner's row says it's on him, still never offers abstaining, and names who abstained in the order they did (on_you ${ownerRow?.on_you}, may_abstain ${ownerRow?.may_abstain}, abstained ${JSON.stringify(ownerRow?.abstained)})`,
        ownerRow?.on_you === true && ownerRow?.may_abstain === false && ownerRow?.i_abstained === false
        && JSON.stringify(ownerRow?.abstained) === JSON.stringify(['Joan Anderson', 'Jane Doe']));
      const [janeRow, joanRow] = [await rowOf(jane), await rowOf(joan)];
      E(`...and each abstainer's row names only the others: Jane's says Joan, Joan's says Jane (Jane: ${JSON.stringify(janeRow?.abstained)}; Joan: ${JSON.stringify(joanRow?.abstained)})`,
        JSON.stringify(janeRow?.abstained) === JSON.stringify(['Joan Anderson']) && JSON.stringify(joanRow?.abstained) === JSON.stringify(['Jane Doe']));
    }
    await noNewEyes('after Jane abstained');
    await abstainAgreement('after Jane abstained');
    E(`no new eyes: for every request row any caller gets, at each of the three moments, that caller may already see the requester and every abstainer (may_see_member) (${eyesChecked} people checked${eyesWrong.length ? `; wrong: ${eyesWrong.join('; ')}` : ''})`,
      eyesChecked >= 9 && eyesWrong.length === 0);
    E(`may_abstain agrees with abstain_request: for the platform owner, Jane and Joan, before and after Joan and then Jane abstain, the read says yes exactly when an abstain is accepted (${abstainSaid.length - abstainWrong.length}/${abstainSaid.length} agree; yes: ${abstainSaid.filter((s) => s.endsWith('yes')).length}${abstainWrong.length ? `; differ: ${abstainWrong.join('; ')}` : ''})`,
      abstainSaid.length === 9 && abstainWrong.length === 0 && abstainSaid.some((s) => s.endsWith('yes')) && abstainSaid.some((s) => s.endsWith('no')));
    const stopHeld = await refusals('the platform owner is the final stop: his abstain is refused, naming it; and only a decider abstains', [
      ['the platform owner abstains', owner, 'abstain_request', 'palimpath', { request: reqId }, FINAL_STOP, '42501'],
      ['Yuri abstains (manage_people, but no decider)', yuri, 'abstain_request', 'palimpath', { request: reqId }, NO_SUCH, '42501'],
      ['John abstains from his own request', john, 'abstain_request', 'palimpath', { request: reqId }, NEEDS_PEOPLE, '42501'],
      ['Joan, a detail too many', joan, 'abstain_request', 'palimpath', { request: reqId, decision: 'approve' }, /takes exactly these details: request/, '22023'],
    ]);
    // (b) and (c), with Joan and Jane abstained: the last-decider rule still stops him alone; with both cut, nothing does.
    if (stopHeld) {
      await trio('(b) with "the platform owner never abstains" cut and Joan and Jane abstained, the platform owner\'s abstain is still refused: "It\'s on you"',
        ['the platform owner never abstains'], false, ON_YOU);
      await trio('(c) with both rules cut, the platform owner\'s abstain goes through',
        ['the platform owner never abstains', 'the last decider can\'t abstain'], true);
    } else E('...sabotage: (b) and (c) not run: the final-stop line above is red', false);

    // ── Approve, and the first answer wins ──────────────────────────────────────────────────────────────────────
    const lastId = (await one('select coalesce(max(id), 0) as m from foundation.change_log')).m;
    const approved = await accepted(owner, 'decide_request', 'palimpath', { request: reqId, decision: 'approve' }, john);
    const setRoleLines = Number((await one(`select count(*) as n from foundation.change_log where id > $1 and kind = 'set_role'`, [lastId])).n);
    E(`the platform owner approves: exactly one new line, decide_request about John, detail exactly {request, decision: approve, role: admin, from_role: member}, and no set_role line (${approved.words}; ${JSON.stringify(approved.line?.detail)}; set_role lines: ${setRoleLines})`,
      approved.ok && setRoleLines === 0 && flat(approved.line?.detail) === flat({ request: reqId, decision: 'approve', role: 'admin', from_role: 'member' }));
    const aRow = await requestOf(reqId);
    E(`...John is Admin of palimpath now, the request approved, decided by the platform owner (square ${await squareOf(john, 'palimpath')}; ${aRow?.status}, by ${aRow?.decided_by === owner.id ? 'the platform owner' : aRow?.decided_by})`,
      (await squareOf(john, 'palimpath')) === 'admin' && aRow?.status === 'approved' && aRow?.decided_by === owner.id);
    const ANSWERED = new RegExp(`^Already answered: this request was approved on ${WHEN}\\.$`);
    await refusals('the first answer wins: after the Approve, a Decline, an Abstain and a Cancel all read "Already answered"', [
      ['Jane declines', jane, 'decide_request', 'palimpath', { request: reqId, decision: 'decline' }, ANSWERED, '22023'],
      ['Jane abstains', jane, 'abstain_request', 'palimpath', { request: reqId }, ANSWERED, '22023'],
      ['John cancels', john, 'cancel_request', 'palimpath', { request: reqId }, ANSWERED, '22023'],
    ]);

    // ── Approve follows set_role's rules, and a Decline ─────────────────────────────────────────────────────────
    await db.query(`update foundation.role_assignments set role = 'member', set_at = clock_timestamp() where member_id = $1 and app = 'palimpath'`, [john.id]);
    const fresh = await accepted(john, 'request_role', 'palimpath', ask(null));
    const freshId = await waitingOf(john, 'palimpath');
    E(`...John is made Member again (as master) and asks afresh (${fresh.words})`, fresh.ok && freshId > 0 && freshId !== reqId);
    // The decider lost a power: manage_people unticked from palimpath's Admin, as master. Joan's Approve is refused with
    // require_capability's own words (the reason, spec 5.3): it is the first check.
    await db.query('savepoint lost_power');
    try {
      await db.query(`delete from foundation.role_capabilities where app = 'palimpath' and role = 'admin' and capability = 'manage_people'`);
      await refusals("Approve follows set_role's rules: with manage_people unticked from palimpath's Admin, Joan's Approve is refused with that reason", [
        ["Joan approves John's fresh request", joan, 'decide_request', 'palimpath', { request: freshId, decision: 'approve' }, NEEDS_PEOPLE, '42501'],
      ]);
    } catch (e) { E(`the decider lost a power (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint lost_power'); }
    await db.query('savepoint a_decline');
    try {
      const declined = await accepted(joan, 'decide_request', 'palimpath', { request: freshId, decision: 'decline' }, john);
      const dRow = await requestOf(freshId);
      const square = await squareOf(john, 'palimpath');
      const wait = await refusal('John asks again at once', john, 'request_role', 'palimpath', ask(null), DECLINED, '22023');
      E(`Joan declines John's fresh request: one decide_request line about John, detail exactly {request, decision: decline, role: admin}; declined, by Joan; his square unchanged; and he waits 7 days to ask again (${declined.words}; ${JSON.stringify(declined.line?.detail)}; ${dRow?.status}; square ${square}; ${wait || 'refused'})`,
        declined.ok && flat(declined.line?.detail) === flat({ request: freshId, decision: 'decline', role: 'admin' })
        && dRow?.status === 'declined' && dRow?.decided_by === joan.id && square === 'member' && wait === '');
      const dReq = (await accountOf(john))?.apps.find((a) => a.id === 'palimpath');
      const [from, until] = [String(dReq?.request?.decided_at), String(dReq?.request?.ask_again_from)];
      const gap = FULL_TIME.test(from) && FULL_TIME.test(until)
        ? await one(`select ($2::timestamptz - $1::timestamptz) = interval '7 days' as exact, ($2::timestamptz - $1::timestamptz)::text as d`, [from, until]) : undefined;
      E(`...John's my_account says declined, and ask_again_from is exactly 7 days after decided_at, both full timestamps, never dates; may_request is false (${dReq?.request?.status}; ${from} → ${until}: ${gap?.d ?? 'not times'}; may_request ${dReq?.may_request})`,
        Number(dReq?.request?.id) === freshId && dReq?.request?.status === 'declined' && gap?.exact === true && dReq?.may_request === false
        && !Number.isNaN(Date.parse(from)) && !Number.isNaN(Date.parse(until)));
    } catch (e) { E(`a decline (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint a_decline'); }

    // my_account once John's request is no longer needed (his square removed and re-added, as master, with a new set_at):
    // it reads no_longer_needed, never waiting, and he may ask again; then the asking agreement runs a second time.
    await db.query('savepoint stale_account');
    try {
      await db.query(`delete from foundation.role_assignments where member_id = $1 and app = 'palimpath'`, [john.id]);
      await db.query(`insert into foundation.role_assignments (member_id, app, role, set_at) values ($1, 'palimpath', 'member', clock_timestamp())`, [john.id]);
      const sReq = (await accountOf(john))?.apps.find((a) => a.id === 'palimpath');
      E(`...once John's square is removed and re-added, his my_account reads the request as no_longer_needed (stored: waiting), and may_request is true (${sReq?.request?.status}; may_request ${sReq?.may_request})`,
        Number(sReq?.request?.id) === freshId && sReq?.request?.status === 'no_longer_needed' && sReq?.may_request === true
        && (await requestOf(freshId))?.status === 'waiting');
      await askAgreement('John no longer needed');
      await mayRequestAsIn0011('John no longer needed');
    } catch (e) { E(`my_account once the request is no longer needed (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint stale_account'); }
    E(`may_request agrees with request_role: for John, Joan and the platform owner, in each app they see, while John waits and once his request is no longer needed, the read says yes exactly when an ask is accepted (${askSaid.length - askWrong.length}/${askSaid.length} agree; yes: ${askSaid.filter((s) => s.endsWith('yes')).join(', ') || 'none'}${askWrong.length ? `; differ: ${askWrong.join('; ')}` : ''})`,
      askSaid.length >= 8 && askWrong.length === 0 && askSaid.some((s) => s.endsWith('yes')));
    E(`may_request is what 0.8.1 said: for every person in this block, in each app my_account lists, at both moments, the read is the same with 0011's request_problem put back (${sameAs0011.length} reads${notSame.length ? `; differ: ${notSame.join(' || ')}` : ''})`,
      sameAs0011.length >= 14 && notSame.length === 0);

    // ── No longer needed, by every route ────────────────────────────────────────────────────────────────────────
    // Each route in its own savepoint, on John's fresh request; then Joan's Approve reads "No longer needed", nothing written.
    // A retired app is the exception to the Approve half: a retired app grants nobody manage_people (0007's can), so the
    // Approve stops at the first check, as for any decider without the power. There the request still reads as no longer
    // needed, and John's own Cancel (which asks no capability) says so.
    const routes: [string, () => Promise<Reply>][] = [
      ["Jane removes John's role (set_role null)", () => act(jane, 'set_role', 'palimpath', { member: john.id, role: null })],
      ['Jane makes John Admin directly (set_role admin)', () => act(jane, 'set_role', 'palimpath', { member: john.id, role: 'admin' })],
      ['the platform owner hands palimpath to John', () => act(owner, 'transfer_app_owner', 'palimpath', { member: john.id })],
      ['John leaves the guest list (leave)', () => act(john, 'leave', null, {})],
    ];
    const staleWrong: string[] = [];
    for (const [l, route] of routes) {
      await db.query('savepoint route');
      try {
        const r = await route();
        if (!r.id) { staleWrong.push(`${l}: the route itself was refused (${r.code} ${cut(r.message ?? '', 70)})`); continue; }
        const w = await refusal(`${l}, then Joan approves`, joan, 'decide_request', 'palimpath', { request: freshId, decision: 'approve' }, /no longer needed/i, '22023');
        if (w) staleWrong.push(w);
      } catch (e) { staleWrong.push(`${l}: ${describeDbError(e)}`); }
      finally { await db.query('rollback to savepoint route'); }
    }
    await db.query('savepoint route');
    try {
      await db.query(`update foundation.apps set status = 'retired' where id = 'palimpath'`);
      const still = (await one('select foundation.request_still_needed($1) as n', [freshId])).n;
      if (still !== false) staleWrong.push(`palimpath retired: request_still_needed ${still}`);
      const joanW = await refusal('palimpath retired, then Joan approves', joan, 'decide_request', 'palimpath', { request: freshId, decision: 'approve' }, NEEDS_PEOPLE, '42501');
      const johnW = await refusal('palimpath retired, then John cancels', john, 'cancel_request', 'palimpath', { request: freshId }, /no longer needed/i, '22023');
      for (const w of [joanW, johnW]) if (w) staleWrong.push(w);
    } catch (e) { staleWrong.push(`palimpath retired: ${describeDbError(e)}`); }
    finally { await db.query('rollback to savepoint route'); }
    E(`no longer needed, by every route: John's role removed, made Admin directly, handed the app, left the guest list: Joan's Approve reads "No longer needed", nothing written; palimpath retired: the request is no longer needed, Joan's Approve stops at manage_people and John's Cancel reads "No longer needed" (${staleWrong.length ? `wrong: ${staleWrong.join('; ')}` : '5/5 routes'})`,
      staleWrong.length === 0);

    // ── The chain, the locks, and who may call what ─────────────────────────────────────────────────────────────
    const v = await one('select ok, checked, first_bad from foundation.verify_change_log()');
    E(`the change log's chain still verifies after these changes (${JSON.stringify(v)})`, v.ok === true && Number(v.checked) > 0 && v.first_bad === null);
    const ROLES = ['anon', 'authenticated', 'service_role', 'palimpath_owner', 'vehiclecomparo_owner'];
    const lockState = async () => {
      const locks = (await db.query(`select c.relname as t, c.relrowsecurity and c.relforcerowsecurity as forced,
          (select count(*) from pg_policy p where p.polrelid = c.oid)::int as rules,
          (select string_agg(pg_get_userbyid(u), ',') from pg_policy p, unnest(p.polroles) u where p.polrelid = c.oid) as rule_for,
          (select string_agg(r, ',') from unnest($1::text[]) r where has_table_privilege(r, c.oid, 'select,insert,update,delete,truncate,references,trigger')) as holders,
          (select string_agg(r, ',') from unnest($1::text[]) r where has_sequence_privilege(r, 'foundation.role_requests_id_seq', 'usage,select,update')) as seq
        from pg_class c where c.oid = any(array['foundation.role_requests', 'foundation.request_abstentions']::regclass[]) order by c.relname`, [ROLES])).rows;
      return { locks, ok: locks.length === 2 && locks.every((l) => l.forced === true && l.rules === 1 && l.rule_for === 'foundation_owner' && l.holders === null && l.seq === null) };
    };
    const locked = await lockState();
    E(`the two new tables are locked: forced row rules, one rule for foundation_owner only, no rights for visitors, the server or the apps (${JSON.stringify(locked.locks)})`, locked.ok);
    // Sabotage: select on the requests table granted to signed-in visitors (as master), and the lock line goes red.
    await db.query('savepoint lock_sabotage');
    try {
      await db.query('grant select on foundation.role_requests to authenticated');
      const leaky = await lockState();
      E(`...sabotage: with select on foundation.role_requests granted to authenticated, the lock line goes red (${JSON.stringify(leaky.locks.map((l) => `${l.t}: ${l.holders ?? 'nobody'}`))})`,
        locked.ok && !leaky.ok && leaky.locks.some((l) => l.t === 'role_requests' && l.holders === 'authenticated'));
    } catch (e) { E(`...sabotage: a grant on the requests table (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint lock_sabotage'); }
    const FUNCS = ['foundation.request_note_problem(text)', 'foundation.when_words(timestamptz)', 'foundation.request_still_needed(bigint)',
      'foundation.request_problem(text,text)', 'foundation.take_request(text,bigint,boolean)', 'foundation.apply_request_role(text,jsonb)',
      'foundation.apply_cancel_request(text,jsonb)', 'foundation.apply_leave_app(text,jsonb)', 'foundation.member_is_platform_owner(uuid)',
      'foundation.may_decide(uuid,bigint)', 'foundation.deciders_left(bigint)', 'foundation.abstain_problem(uuid,bigint)',
      'foundation.apply_decide_request(text,jsonb)', 'foundation.apply_abstain_request(text,jsonb)', 'foundation.request_change(text,text,jsonb)',
      'foundation.ostiarch_requests()', 'foundation.my_account()'];
    const DOORWAY = 'public.ostiarch_requests()';
    const whoRuns = async (fns: string[]) => (await db.query(`select f, (select string_agg(r, ',' order by r) from unnest($2::text[]) r where has_function_privilege(r, f::regprocedure, 'execute')) as who,
        (select count(*) from aclexplode(coalesce((select proacl from pg_proc where oid = f::regprocedure), '{}')) a where a.grantee = 0)::int as to_public
      from unnest($1::text[]) f order by f`, [fns, ROLES])).rows;
    const open = (await whoRuns(FUNCS)).filter((r) => r.who || r.to_public > 0);
    const door = (await whoRuns([DOORWAY]))[0];
    // Named with their schema whatever the search path (a regprocedure drops "public." when public is on the path).
    const definer = (await db.query(`select n.nspname || '.' || regexp_replace(p.oid::regprocedure::text, '^[^(]*\\.', '') as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where p.oid = any($1::regprocedure[]) and p.prosecdef`, [[...FUNCS, DOORWAY]])).rows.map((r) => r.f as string).sort().join(',');
    E(`who may call what: 0011's functions are nobody's but their owner's, and its doorway public.ostiarch_requests is signed-in visitors' only, with the Supabase-style defaults in force (${open.length ? open.map((r) => `${r.f}: ${r.who ?? 'PUBLIC'}`).join('; ') : `0/${FUNCS.length} open`}; the doorway: ${door?.who ?? 'nobody'}${door?.to_public ? ', PUBLIC' : ''}); the definers are exactly the two reads, my_account and request_change (definers: ${definer})`,
      open.length === 0 && door?.who === 'authenticated' && door?.to_public === 0
      && definer === 'foundation.my_account(),foundation.ostiarch_requests(),foundation.request_change(text,text,jsonb),public.ostiarch_requests()');
    const appRow = await one(`select public_objects from foundation.apps where id = 'foundation'`);
    E(`the foundation's apps row lists ostiarch_requests, and equals the ownership map again (${(appRow.public_objects as string[]).includes('ostiarch_requests')})`,
      (appRow.public_objects as string[]).includes('ostiarch_requests')
      && JSON.stringify([...(appRow.public_objects as string[])].sort()) === JSON.stringify([...OWNERSHIP.publicObjects.foundation].sort()));
    // request_change takes the change log's lock before its case: that is what makes "the first answer wins" and "the last
    // decider can't abstain" one locked step, whoever else is answering at the same moment. From 0.8.2 (0012) the lock is
    // foundation.take_change_lock(), the log's own table in EXCLUSIVE mode (scripts/scratch-security0012.ts, section 4).
    const rc = (await one(`select pg_get_functiondef('foundation.request_change(text,text,jsonb)'::regprocedure) as d`)).d as string;
    const [lockAt, caseAt] = [rc.indexOf('select foundation.take_change_lock();'), rc.indexOf('select case $1')];
    E(`request_change still takes the change log's lock before its case (lock at ${lockAt}, case at ${caseAt})`, lockAt > 0 && caseAt > lockAt);
  } catch (e) {
    expect(`requests0011 (${describeDbError(e)})`, false);
  } finally {
    await db.query('reset role').catch(() => {});
    await db.query('rollback to savepoint requests0011');
  }
}
