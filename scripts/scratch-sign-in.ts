// Two blocks of the scratch suite (foundation 0.9.0). The second, signInRule, has its own comment further down.
// The first, signInSetup: db:roles setup compares the two live sign-in functions with this
// version's file before it writes. Run from scripts/test-scratch.ts on 0001-0005, before the suite's own setup, inside its one
// transaction; every case is rolled back in its own savepoint before it returns.
// Each case goes through runRolesCommand, the command's real door. It sends its own begin, commit and rollback, which would end
// the suite's transaction, so its connection is the suite's with those three played as a savepoint (as scratch-phase1.ts does).
// The role stays master. (The isolation level is not played: a savepoint has none. See scripts/scratch-isolation.ts.)
// SUNSET(leaving-supabase): the two chokepoints are master's because of Supabase's sign-in tables, auth.users and
// auth.identities (register entry 5); visitors are authenticated, signed in through request.jwt.claims (entry 6); the
// sign-up hook is Supabase's (entry 7).
import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { addMadeUpSignIn, claimsFor, describeDbError, OWNERSHIP, splitSql } from '../src/db/index';
import { CHOKEPOINTS_FILE, parseRolesArgs, signInRuleStop } from '../src/db/roles';
import { runRolesCommand } from '../src/db/roles-cli';
import { changedSignInFunctions } from '../src/db/sign-in-functions';
import { checkFoundationIdentity } from '../src/checks/index';
import { stateOf } from './scratch-roles';
import { definitionIn } from './scratch-security0012';

type Expect = (label: string, pass: boolean) => void;

const WHO = 'foundation_signin.my_verified_email', FORGET = 'foundation_signin.forget_sign_in_records';
const OPTION = '--change-sign-in-rule';

export async function signInSetup(db: pg.Client, expect: Expect, ctx: { version: string }): Promise<void> {
  const E = (label: string, pass: boolean) => expect(`sign-in setup: ${label}`, pass);
  // The command's connection. `sent` keeps every statement but the three played ones.
  const connection = (sent: string[]) => {
    let open = false;
    return {
      query: async (sql: string, params?: unknown[]) => {
        if (/^begin( isolation level [a-z ]+)?$/.test(sql)) { open = true; return db.query('savepoint command_tx'); }
        if (sql === 'commit' || sql === 'rollback') {
          if (!open) return { rows: [] };
          open = false;
          if (sql === 'rollback') await db.query('rollback to savepoint command_tx');
          return db.query('release savepoint command_tx');
        }
        sent.push(sql);
        return db.query(sql, params);
      },
    } as unknown as pg.Client;
  };
  const setup = async (...options: string[]) => {
    const sent: string[] = [], notes: string[] = [];
    const args = parseRolesArgs(['setup', ...options]);
    if ('problem' in args) throw new Error(args.problem);
    try { return { said: '', done: (await runRolesCommand(args, connection(sent), { notes })).done, sent, notes }; }
    catch (e) { return { said: describeDbError(e), done: 0, sent, notes }; }
  };
  // Every function's body, mode, settings, owner and rights, and every role, membership, schema, object and default right.
  const state = async () => JSON.stringify((await db.query(`select p.oid::regprocedure::text as f, p.prosrc, p.prosecdef, p.proconfig, pg_get_userbyid(p.proowner) as owner, (select string_agg(x::text, ',' order by x::text) from unnest(p.proacl) x) as acl
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('foundation', 'foundation_signin', 'public') order by 1`)).rows) + await stateOf(db, OWNERSHIP);
  const there = async () => (await db.query(`select p.proname as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'foundation_signin' and pg_get_userbyid(p.proowner) = 'postgres' order by 1`)).rows.map((r) => r.f as string).join(', ');
  const BOTH = 'forget_sign_in_records, my_verified_email';
  const run = async (...sqls: string[]) => { for (const s of sqls) await db.query(s); };
  const within = async (what: string, fn: () => Promise<void>) => {
    await db.query('savepoint sign_in_case');
    try { await fn(); } catch (e) { E(`${what} (${describeDbError(e)})`, false); }
    finally { await db.query('rollback to savepoint sign_in_case'); await db.query('reset role'); }
  };
  // Each case but the first starts from the two functions as this version's file has them.
  const fromFile = async () => {
    await run('drop schema if exists foundation_signin cascade');
    const s = await setup();
    if (s.said) throw new Error(`the first setup: ${s.said}`);
  };
  const OTHER_RULE = `create or replace function foundation_signin.my_verified_email() returns text language sql stable security definer set search_path = '' as $f$ select null::text $f$`;

  await within('1. a new, empty project', async () => {
    await run('drop schema if exists foundation_signin cascade');
    const before = await there();
    const s = await setup();
    E(`1. a new, empty project: neither function exists (${before || 'none'}), and setup makes both without the option (${s.said || `${s.done} statements; ${await there()}`})`,
      before === '' && !s.said && s.done > 0 && (await there()) === BOTH && s.notes.length === 0 && (await changedSignInFunctions(db)).length === 0);
  });
  await within('2. both match', async () => {
    await fromFile();
    const before = await state();
    const s = await setup();
    E(`2. both match this version's file: setup goes on, and changes nothing (${s.said || `${s.done} statements`})`, !s.said && s.done > 0 && s.notes.length === 0 && before === await state());
  });
  await within('3. one is missing', async () => {
    for (const [gone, left] of [['forget_sign_in_records(uuid, text)', 'my_verified_email'], ['my_verified_email()', 'forget_sign_in_records']]) {
      await fromFile();
      await run(`drop function foundation_signin.${gone}`);
      const before = await there();
      const s = await setup();
      E(`3. ${gone} is missing and the other matches: setup makes the missing one (${s.said || `${before}, then ${await there()}`})`,
        before === left && !s.said && s.notes.length === 0 && (await there()) === BOTH && (await changedSignInFunctions(db)).length === 0);
    }
  });
  for (const [what, names, ...sqls] of [
    ['another rule', [WHO], OTHER_RULE],
    ['another rule, and the other function missing', [WHO], OTHER_RULE, `drop function ${FORGET}(uuid, text)`],
    ['no security definer', [FORGET], `alter function ${FORGET}(uuid, text) security invoker`],
    ['another search path', [WHO], `alter function ${WHO}() set search_path = public`],
    ['no search path of its own', [WHO], `alter function ${WHO}() reset search_path`],
    ['one more setting', [FORGET], `alter function ${FORGET}(uuid, text) set statement_timeout = '1s'`],
    ['both different', [WHO, FORGET], OTHER_RULE, `alter function ${FORGET}(uuid, text) security invoker`],
  ] as [string, string[], ...string[]][]) {
    await within(`4. ${what}`, async () => {
      await fromFile();
      await run(...sqls);
      const before = await state();
      for (const scratch of [[], ['--scratch']]) {
        const s = await setup(...scratch);
        const wrote = s.sent.filter((q) => !/^\s*(select|set local)\b/i.test(q));
        E(`4. ${what}, no option${scratch.length ? ', --scratch' : ''}: setup stops with its own words and nothing is written (${s.said.split('\n')[1]?.trim() ?? 'NOT stopped'}; ${wrote.length} writes sent; functions, roles and rights the same: ${before === await state()})`,
          s.said === signInRuleStop(names, ctx.version) && wrote.length === 0 && s.notes.length === 0 && before === await state());
      }
    });
  }
  await within('5. the option', async () => {
    await fromFile();
    await run(OTHER_RULE);
    const s = await setup(OPTION);
    E(`5. one differs and ${OPTION} is given: setup replaces it and says so (${s.said || s.notes.join(' | ') || 'no line'})`,
      !s.said && s.notes.length === 1 && s.notes[0] === `the sign-in functions were replaced by this folder's (${ctx.version}): ${WHO}` && (await changedSignInFunctions(db)).length === 0);
  });
  await within('6. the option, nothing differs', async () => {
    await fromFile();
    const before = await state();
    const s = await setup(OPTION);
    E(`6. ${OPTION} is given and nothing differs: setup goes on with no extra line (${s.said || `${s.done} statements, ${s.notes.length} lines`})`, !s.said && s.done > 0 && s.notes.length === 0 && before === await state());
  });
}

// ── signInRule ───────────────────────────────────────────────────────────────────────────────────────────────────────
// Who is recognised (my_verified_email), who may open an account (the sign-up hook, 0014), forgetting a leaver's sign-in
// records (forget_sign_in_records), and the identity check's four lines about them. Run from
// scripts/test-scratch.ts with every migration applied, inside its one transaction; all of it is rolled back before it returns.
// "Recognised" is all three: the address, the guest's row, and can_use. "Nobody" is none of the three, and no error.
// Each numbered test gives the cases that are not as expected, by name. So a sabotage puts one change in, sees the test it
// names fail, rolls it back, and sees the same test pass again. Made-up people only.

type ClaimsFor = typeof claimsFor;
type Login = { provider?: 'google' | 'azure'; email?: string; verified?: unknown };
// One account with these Google (or Microsoft) sign-ins, the first one the oldest, and one session. amr replaces what the
// methods would give; undefined leaves the field out.
type Case = { what: string; want: 'recognised' | 'nobody'; logins?: Login[]; methods?: string[]; amr?: unknown };

const GUEST = 'rule-guest@scratch-test.example.com', OTHER = 'rule-other@scratch-test.example.com';
const METHODS = ['password', 'otp', 'magiclink', 'recovery', 'invite', 'email/signup', 'email_change', 'token_refresh', 'anonymous', 'sso/saml',
  'oauth_provider/authorization_code', 'web3', 'passkey', 'mfa/phone'];
const CASES: Record<number, { title: string; cases: Case[] }> = {
  1: { title: 'a session that began with a provider sign-in is recognised', cases: [
    { what: 'as objects', want: 'recognised' }, { what: 'as plain words', want: 'recognised', amr: ['oauth'] }] },
  2: { title: 'a provider sign-in with a second step is recognised', cases: [{ what: 'oauth beside totp', want: 'recognised', methods: ['oauth', 'totp'] }] },
  3: { title: 'a session that began any other way is nobody', cases: METHODS.map((m) => ({ what: m, want: 'nobody', methods: [m] })) },
  4: { title: 'a missing or odd field is nobody, without an error', cases: [
    ...([['amr missing', undefined], ['amr null', null], ['amr []', []], ['amr {}', {}], ['amr a word', 'oauth'], ['amr a number', 1], ['amr [null]', [null]], ['amr [[]]', [[]]], ['amr [{}]', [{}]]] as [string, unknown][])
      .map(([what, amr]): Case => ({ what, want: 'nobody', amr })),
    { what: 'email_verified empty', want: 'nobody', logins: [{ email: GUEST, verified: '' }] }, { what: 'email_verified another word', want: 'nobody', logins: [{ email: GUEST, verified: 'perhaps' }] }] },
  5: { title: 'an account with two Google addresses is nobody', cases: [
    { what: "the guest's own is the older", want: 'nobody', logins: [{ email: GUEST }, { email: OTHER }] }, { what: "the guest's own is the newer", want: 'nobody', logins: [{ email: OTHER }, { email: GUEST }] }] },
  6: { title: 'every Google sign-in on the account counts', cases: [
    { what: 'the second address is unverified', want: 'nobody', logins: [{ email: GUEST }, { email: OTHER, verified: false }] }, { what: 'the second has no address', want: 'nobody', logins: [{ email: GUEST }, {}] }] },
  7: { title: 'two Google sign-ins with one address are recognised', cases: [{ what: 'in other capitals', want: 'recognised', logins: [{ email: GUEST }, { email: GUEST.toUpperCase() }] }] },
  8: { title: 'a Microsoft sign-in is not counted', cases: [
    { what: 'beside the Google one, with another address', want: 'recognised', logins: [{ email: GUEST }, { provider: 'azure', email: OTHER }] }, { what: 'alone', want: 'nobody', logins: [{ provider: 'azure', email: GUEST }] }] },
};

export async function signInRule(db: pg.Client, expect: Expect, ctx: { ownerSub: string; ownerEmail: string; version: string }): Promise<void> {
  const E = (label: string, pass: boolean) => expect(`sign-in rule: ${label}`, pass);
  const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0] as Record<string, unknown>;
  // Whatever fn does is taken back, the role and the claims with it.
  const undone = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    await db.query(`savepoint ${name}`);
    try { return await fn(); } finally { await db.query(`rollback to savepoint ${name}`); }
  };
  const signedIn = async (claims: Record<string, unknown>) => {
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    await db.query('set local role authenticated');
  };
  // A guest who may use palimpath: the member ID.
  const guest = async (email: string) => {
    const id = (await one(`insert into public.members (email, name) values ($1, 'Made-up guest') returning id`, [email])).id as string;
    await db.query(`insert into foundation.role_assignments (member_id, app, role) values ($1, 'palimpath', 'member')`, [id]);
    return id;
  };
  const recordsOf = async (sub: string) => Number((await one('select (select count(*) from auth.users where id = $1) + (select count(*) from auth.identities where user_id = $1) as n', [sub])).n);

  // One sign-in on an account; a higher hour is a newer one.
  const addLogin = (sub: string, hour: number, l: Login) => db.query(`insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
      values ($1, $2, $3, $4, now(), now() + $5::int * interval '1 hour', now())`,
    [`made-up-${hour}-${sub}`, sub, JSON.stringify({ sub: `made-up-${hour}-${sub}`, email: l.email, email_verified: l.verified ?? true }), l.provider ?? 'google', hour]);

  // Tests 1 to 8: one case, asked as the signed-in visitor.
  const answer = (c: Case, claims: ClaimsFor) => undone('rule_case', async () => {
    try {
      const sub = await addMadeUpSignIn(db, GUEST);
      await db.query('delete from auth.identities where user_id = $1', [sub]);
      for (const [i, l] of (c.logins ?? [{ email: GUEST }]).entries()) await addLogin(sub, i, l);
      const session = claims(sub, GUEST, c.methods);
      await signedIn('amr' in c ? { ...session, amr: c.amr } : session);
      const r = await one(`select public.current_email() as email, (select count(*) from public.my_member()) as rows, public.can_use('palimpath') as may`);
      if (r.email === GUEST && Number(r.rows) === 1 && r.may === true) return 'recognised';
      if (r.email === null && Number(r.rows) === 0 && r.may === false) return 'nobody';
      return `address ${r.email === null ? 'none' : r.email === GUEST ? 'the guest\'s' : 'another'}, ${r.rows} row(s), can_use ${r.may}`;
    } catch (e) { return `error: ${describeDbError(e)}`; }
  });
  // A change asked for as a signed-in person, always taken back: the refusal's code ('' if accepted), and an accepted one's new
  // Log lines, counted before it is taken back. (A refusal is raised, and that takes back all its statement wrote.)
  const logCount = async () => Number((await one('select count(*) as n from foundation.change_log')).n);
  const asked = async (claims: Record<string, unknown>, kind: string, app: string | null, detail: unknown, then?: () => Promise<void>) => {
    const before = await logCount();
    let refused = '', logged = 0;
    await undone('rule_change', async () => {
      try {
        await signedIn(claims);
        await db.query('select public.request_change($1, $2, $3::jsonb) as id', [kind, app, JSON.stringify(detail)]);
        await db.query('reset role');
        logged = (await logCount()) - before;
        await then?.();
      } catch (e) { refused = (e as { code?: string }).code ?? (e as Error).message; }
    });
    return { refused, logged };
  };

  // Tests 11 and 12: the hook's answer to a new account, asked of both hooks. provider undefined leaves it out.
  const question = (email: string, provider?: string) => ({ user: { email, app_metadata: { provider } } });
  const REFUSAL = { http_code: 403, message: 'This account is not on the guest list.' };
  const hookWrong = async (questions: [string, unknown][], want: 'let in' | 'refused') => {
    const wrong: string[] = [];
    for (const fn of ['foundation.hook_before_user_created', 'public.hook_before_user_created']) for (const [what, event] of questions) {
      const v = (await one(`select ${fn}($1::jsonb) as v`, [JSON.stringify(event)])).v as { error?: typeof REFUSAL };
      const ok = want === 'let in' ? JSON.stringify(v) === '{}'
        : Object.keys(v).join() === 'error' && Object.keys(v.error ?? {}).length === 2 && v.error?.http_code === REFUSAL.http_code && v.error.message === REFUSAL.message;
      if (!ok) wrong.push(`${what} (${fn.split('.')[0]}): ${JSON.stringify(v)}`);
    }
    return wrong;
  };
  // Test 13: the identity check's four lines, for the owner, as a preflight reads them.
  const preflight = async (conn: pg.Client) => {
    const { lines } = await checkFoundationIdentity(conn, { userId: ctx.ownerSub, email: ctx.ownerEmail }, { appVersion: ctx.version });
    return FOUR_LINES.map((l) => lines.find((x) => x.slice(2).startsWith(l)) ?? `no line "${l}"`);
  };

  // What a sabotage may put in the place of the real one: how claims are made, and the connection the checks run on.
  type Using = { claims: ClaimsFor; conn: pg.Client };
  const more: Record<number, { title: string; run: (using: Using) => Promise<string[]> }> = {
    9: { title: 'the platform owner, by a session that did not begin with a provider sign-in, is refused', run: async ({ claims }) => {
      const wrong: string[] = [], member = (await one('select id from foundation.members where email = $1', [GUEST])).id;
      const byOtp = await asked(claims(ctx.ownerSub, ctx.ownerEmail, ['otp']), 'set_role', 'palimpath', { member, role: 'admin' });
      if (byOtp.refused !== '42501') wrong.push(`by otp: ${byOtp.refused || `ACCEPTED, ${byOtp.logged} new Log line(s)`}`);
      const byGoogle = await asked(claims(ctx.ownerSub, ctx.ownerEmail), 'set_role', 'palimpath', { member, role: 'admin' });
      if (byGoogle.refused || byGoogle.logged !== 1) wrong.push(`the same by Google: ${byGoogle.refused || 'accepted'}, ${byGoogle.logged} new Log line(s)`);
      return wrong;
    } },
    10: { title: "leaving forgets the leaver's sign-in records, in the transaction of the leaving only", run: ({ claims }) => undone('rule_leaving', async () => {
      const wrong: string[] = [], LEAVER = 'rule-leaver@scratch-test.example.com', OLDER = 'rule-older@scratch-test.example.com';
      const sub = await addMadeUpSignIn(db, LEAVER);
      await guest(LEAVER);
      let left = await recordsOf(sub);
      const before = left;
      const r = await asked(claims(sub, LEAVER), 'leave', null, {}, async () => { left = await recordsOf(sub); });
      if (r.refused || before !== 2 || left !== 0) wrong.push(`a guest leaves: ${r.refused || 'accepted'}, sign-in records ${before} → ${left}`);
      // The suite is one transaction, so now() never moves: the older leaver's row says a day earlier.
      const olderSub = await addMadeUpSignIn(db, OLDER);
      const older = (await one(`insert into foundation.members (email, name, left_at) values (null, 'Former guest', pg_catalog.now() - interval '1 day') returning id`)).id;
      let refused = '';
      await db.query('savepoint rule_forget');
      try { await db.query('set local role foundation_owner'); await db.query('select foundation_signin.forget_sign_in_records($1::uuid, $2)', [older, OLDER]); await db.query('reset role'); }
      catch (e) { refused = (e as Error).message; await db.query('rollback to savepoint rule_forget'); }
      const kept = await recordsOf(olderSub);
      if (!/not a former guest/.test(refused) || kept !== 2) wrong.push(`an older leaver: ${refused || 'NOT refused'}, sign-in records 2 → ${kept}`);
      return wrong;
    }) },
    11: { title: 'the hook lets in a listed address with a Google sign-in', run: () => hookWrong([['google', question(GUEST, 'google')]], 'let in') },
    12: { title: 'the hook refuses every other new account, in the same words', run: () => {
      const { app_metadata: _leftOut, ...user } = question(GUEST).user;
      return hookWrong([['azure', question(GUEST, 'azure')], ['email', question(GUEST, 'email')], ['no provider', question(GUEST)], ['no app_metadata', { user }],
        ['a stranger with google', question(OTHER, 'google')]], 'refused');
    } },
    13: { title: "the identity check's four lines are judged from 0.9.0, and say so before", run: async ({ conn }) => {
      const wrong: string[] = [];
      const see = (when: string, lines: string[], ok: (l: string) => boolean, from = 1) => lines.forEach((l, i) => { if (i + 1 < from) return; if (!l.startsWith('✅') || !ok(l)) wrong.push(`${when}, line ${i + 1}: ${l}`); });
      see('at this version', await preflight(conn), (l) => !/not judged/.test(l));
      see('at 0.8.2', await undone('rule_at_0_8_2', async () => {
        for (const s of [RULE_0_8_2, HOOK_0001, `update foundation.installed set version = '0.8.2'`]) await db.query(s);
        return preflight(conn);
      }), (l) => l.endsWith(': not judged yet: the database is older than 0.9.0'));
      // A database newer than the app may hold a newer rule: the last two lines leave it to the newer app.
      const newer = await undone('rule_newer', async () => {
        for (const s of [`alter function ${FORGET}(uuid, text) security invoker`, HOOK_0001, `update foundation.installed set version = '99.0.0'`]) await db.query(s);
        return preflight(conn);
      });
      see('on a newer database', newer, (l) => /: not judged here \(/.test(l), 3);
      const third = await undone('rule_missing', async () => { await db.query(`drop function ${FORGET}(uuid, text)`); return (await preflight(conn))[2]; });
      if (!third.startsWith('❌') || !third.includes(`missing: ${FORGET}`)) wrong.push(`with one function missing, line 3: ${third}`);
      return wrong;
    } },
    // 14 is offline: test/counted-providers.test.ts.
    15: { title: "an odd email_verified on someone else's account stops nobody from leaving, and that account keeps its records", run: ({ claims }) => undone('rule_odd_other', async () => {
      const LEAVER = 'rule-leaver@scratch-test.example.com';
      const sub = await addMadeUpSignIn(db, LEAVER);
      await guest(LEAVER);
      const others: string[] = [];
      for (const [name, email] of [['rule-odd-1', undefined], ['rule-odd-2', LEAVER]]) { // the second one's sign-in says the leaver's address
        const other = await addMadeUpSignIn(db, `${name}@scratch-test.example.com`);
        await db.query('update auth.identities set identity_data = identity_data || $2::jsonb where user_id = $1', [other, JSON.stringify({ email_verified: 'perhaps', email })]);
        others.push(other);
      }
      let left = '';
      const r = await asked(claims(sub, LEAVER), 'leave', null, {}, async () => { left = [await recordsOf(sub), await recordsOf(others[0]), await recordsOf(others[1])].join(', '); });
      return r.refused || left !== '0, 2, 2' ? [`leaving: ${r.refused || 'accepted'}; records left, the leaver's and the others': ${left || 'not counted'}`] : [];
    }) },
    16: { title: "an odd email_verified on the leaver's own second sign-in doesn't stop them, and exactly their own address's records go", run: async ({ claims }) => {
      const wrong: string[] = [], LEAVER = 'rule-leaver@scratch-test.example.com';
      // With their own address the account goes; with another address the account and that sign-in stay.
      for (const [what, email, want] of [['with their own address', LEAVER, 0], ['with another address', OTHER, 2]] as const) await undone('rule_odd_own', async () => {
        const sub = await addMadeUpSignIn(db, LEAVER);
        await guest(LEAVER);
        await addLogin(sub, 1, { provider: 'azure', email, verified: 'perhaps' });
        let left = -1, theirs = -1;
        const r = await asked(claims(sub, LEAVER), 'leave', null, {}, async () => {
          left = await recordsOf(sub);
          theirs = Number((await one(`select count(*) as n from auth.identities where user_id = $1 and identity_data ->> 'email' = $2`, [sub, LEAVER])).n);
        });
        if (r.refused || left !== want || theirs !== 0) wrong.push(`${what}: ${r.refused || 'accepted'}, records 3 → ${left}, ${theirs} with the leaver's address`);
      });
      return wrong;
    } },
  };
  const titleOf = (n: number) => (CASES[n] ?? more[n]).title;
  // What is not as expected in test n: [] when it passes.
  const run = async (n: number, { claims = claimsFor, conn = db }: Partial<Using> = {}): Promise<string[]> => {
    if (more[n]) return more[n].run({ claims, conn });
    const wrong: string[] = [];
    for (const c of CASES[n].cases) { const got = await answer(c, claims); if (got !== c.want) wrong.push(`${c.what}: ${got}`); }
    return wrong;
  };
  const short = (wrong: string[]) => wrong.map((w) => w.slice(0, 90)).join('; ');
  // mustFail: the tests that must fail with the change in, and, where only a part of one must, that part's name and how many.
  const sabotage = async (letter: string, what: string, mustFail: [number, RegExp?, number?][], put: string[], using?: Partial<Using>) => {
    try {
      const red = await undone('rule_sabotage', async () => {
        for (const s of put) await db.query(s);
        const out: string[][] = [];
        for (const [n] of mustFail) out.push(await run(n, using));
        return out;
      });
      const back: string[] = [];
      for (const [n] of mustFail) back.push(...await run(n));
      E(`sabotage ${letter}: with ${what}, ${mustFail.map(([n], i) => `test ${n} fails (${short(red[i]) || 'NO, it passes'})`).join(', ')}; taken back, ${back.length ? `STILL FAILING: ${short(back)}` : 'they pass again'}`,
        mustFail.every(([, part, many], i) => red[i].length > 0 && red[i].every((w) => !part || part.test(w)) && (many === undefined || red[i].length === many)) && back.length === 0);
    } catch (e) { E(`sabotage ${letter}: with ${what} (${describeDbError(e)})`, false); }
  };

  // The file's own two functions, and one of them with a part changed (never quietly the same).
  const inFile = (name: string) => splitSql(readFileSync(CHOKEPOINTS_FILE, 'utf8')).find((s) => s.startsWith(`create or replace function ${name}(`)) ?? '';
  const changed = (name: string, from: string, to: string, times = 1) => {
    const def = inFile(name);
    if (def.split(from).length !== times + 1) throw new Error(`${name} does not hold this ${times} time(s): ${from}`);
    return def.replaceAll(from, () => to);
  };
  const ONE_ADDRESS = `count(distinct coalesce(c.email, '')) = 1`;

  await db.query('savepoint sign_in_rule');
  try {
    await guest(GUEST);
    for (const n of [...Object.keys(CASES), ...Object.keys(more)].map(Number)) {
      const wrong = await run(n), cases = CASES[n]?.cases.length;
      E(`${n}. ${titleOf(n)} (${wrong.length ? `wrong: ${short(wrong)}` : cases ? `${cases} of ${cases}: ${CASES[n].cases.map((c) => c.what).join(', ')}` : 'as expected'})`, wrong.length === 0);
    }
    const all = (n: number): [number, RegExp, number] => [n, /./, CASES[n].cases.length]; // every case of test n
    await sabotage('A', "0.8.2's my_verified_email()", [all(3), all(4), all(5), all(6), [8, /^alone: recognised/, 1], [9, /^by otp: ACCEPTED/, 1], [13, /^at this version, line [123]:/, 3]], [RULE_0_8_2]);
    await sabotage('B', 'the rule without its one address', [all(5), all(6)], [changed(WHO, `${ONE_ADDRESS}\n     and `, '')]);
    await sabotage('C', 'any leaver accepted, however long ago', [[10, /^an older leaver: NOT refused/]], [changed(FORGET, 'm.left_at = pg_catalog.now()', 'm.left_at is not null')]);
    await sabotage('D', 'claimsFor without amr', [[1, /^as objects/]], [],
      { claims: ((...a: Parameters<ClaimsFor>) => ({ ...claimsFor(...a), amr: undefined })) as unknown as ClaimsFor });
    await sabotage('E', "0001's hook", [[12, /^(azure|email|no provider|no app_metadata) /, 8], [13, /^at this version, line 4:/, 1]], [HOOK_0001]);
    // Whatever version the database is at, the check is told it is this one: so its lines are always judged.
    const alwaysJudged = new Proxy(db, { get: (t, p) => (p !== 'query' ? Reflect.get(t, p, t)
      : async (sql: string, params?: unknown[]) => (sql === 'select version from foundation.installed' ? { rows: [{ version: ctx.version }] } : db.query(sql, params))) }) as pg.Client;
    await sabotage('F', 'the four lines always judged', [[13, /^(at 0\.8\.2|on a newer database), line/, 6]], [], { conn: alwaysJudged });
    await sabotage('H', 'a sign-in without an address left out of the count', [[6, /^the second has no address/]], [changed(WHO, ONE_ADDRESS, 'count(distinct c.email) = 1')]);
    // Test 16 is not named: whether Postgres reads the leaver's second sign-in at all depends on the order it looks in.
    await sabotage('I', 'email_verified turned into a true/false in leaving', [[15, /^leaving: 22P02;/, 1]], [changed(FORGET, "(v.identity_data ->> 'email_verified') = 'true'", "(v.identity_data ->> 'email_verified')::boolean", 2)]);
  } catch (e) {
    E(`signInRule (${describeDbError(e)})`, false);
  } finally { await db.query('rollback to savepoint sign_in_rule'); }
}

// The identity check's four lines since 0.9.0, as they begin.
export const FOUR_LINES = ["who am I: a member whose session didn't begin with a provider sign-in is nobody", "who am I: a member whose session doesn't say how it began is nobody",
  "the two sign-in functions are exactly this version's", 'both bouncers refuse a listed address without a Google sign-in'];
// The sign-up hook as 0001 made it, and my_verified_email() as foundation 0.8.2 had it.
const HOOK_0001 = definitionIn('0001_identity.sql', 'hook_before_user_created');
const RULE_0_8_2 = `create or replace function foundation_signin.my_verified_email()
returns text language sql stable security definer set search_path = '' as $$
  select lower(trim(i.identity_data ->> 'email'))
  from auth.identities i
  where i.user_id = auth.uid()
    and i.provider in ('google', 'azure')
    and coalesce((i.identity_data ->> 'email_verified')::boolean, false)
  order by i.created_at, i.id
  limit 1
$$`;
