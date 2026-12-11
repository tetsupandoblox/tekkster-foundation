// Block declareViaRunner of the scratch suite (Ostiarch phase 1, Task 5): an app's access.ts, sent by the shared runner.
// applyAppMigrations (the real one) runs here as Palimpath's deploy login, stepped into palimpath_owner, with the access
// file; its declare() call must land the names, in the SAME transaction as the migration files, so a refused
// declaration leaves none of them. checkDeclaration must be green after and red both ways when the database and the file
// part. And the built-in names accessProblems refuses must be exactly the ones 0007 seeds.
// The runner commits for real, which would end the suite's one rolled-back transaction, so a stand-in connection maps its
// begin / commit / rollback onto savepoints (as scratch-roles.ts does for the runner's statements). Everything here is
// rolled back in its own savepoint before it returns. The real login running the real runner is the login proof.
// Runs with the Supabase-style default privileges in force (installed once by the suite, scripts/scratch-defaults.ts).
// Made-up names only.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { accessProblems, BUILT_IN_CAPABILITIES, BUILT_IN_ROLES, type AppAccess } from '../src/access';
import { checkDeclaration } from '../src/checks/declaration';
import { applyAppMigrations, describeDbError, handoverSql, OWNERSHIP, PUBLIC_WRAPPERS } from '../src/db/index';
import { defaultsInForce } from './scratch-defaults';

type Expect = (label: string, pass: boolean) => void;
const LEDGER = 'palimpath_ops.applied_migrations';
const LEAK_MARK = 'scratch-leaks-the-search-path';
const URL_VAR = 'SCRATCH_DECLARE_VIA_RUNNER_URL';
const POLICY = { own: ['palimpath', 'palimpath_ops'], reads: ['foundation'] };
const same = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const cut = (s: string, n = 100) => (s.length <= n ? s : `${s.slice(0, Math.max(s.lastIndexOf(' ', n), 1))}…`);

// The TS list of built-in names against what 0007 seeded: the same set, both ways. Returns what differs (empty = equal).
export function builtInDifferences(db: { caps: string[]; roles: string[] }, code = { caps: [...BUILT_IN_CAPABILITIES], roles: [...BUILT_IN_ROLES] }): string[] {
  const diff = (kind: string, inDb: string[], inCode: string[]) => [
    ...inDb.filter((n) => !inCode.includes(n)).map((n) => `${kind} "${n}" is in the database but not in access.ts's list`),
    ...inCode.filter((n) => !inDb.includes(n)).map((n) => `${kind} "${n}" is in access.ts's list but not in the database`),
  ];
  return [...diff('capability', db.caps, code.caps), ...diff('role', db.roles, code.roles)];
}

export async function declareViaRunner(db: pg.Client, expect: Expect): Promise<void> {
  const E = (label: string, pass: unknown) => expect(`declareViaRunner: ${label}`, Boolean(pass));
  const dir = mkdtempSync(join(tmpdir(), 'scratch-declare-'));
  await db.query('savepoint declare_runner');
  try {
    const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0] as Record<string, unknown>;
    const count = async (sql: string, params: unknown[] = []) => Number((await one(sql, params)).n);
    const dflt = await defaultsInForce(db, ['postgres']);
    E(`the Supabase-style default privileges are in force for this block (${dflt.found})`, dflt.ok);

    // ── Ruling 1: the built-in names accessProblems refuses are the ones 0007 seeds ──────────────────────────────
    const seeded = {
      caps: (await db.query('select distinct capability as n from foundation.capabilities')).rows.map((r) => r.n as string),
      roles: (await db.query('select distinct role as n from foundation.roles')).rows.map((r) => r.n as string),
    };
    const drift = builtInDifferences(seeded);
    E(`access.ts's built-in names equal 0007's seeds, both ways (${seeded.caps.length} capabilities, ${seeded.roles.length} roles${drift.length ? `; ${drift.join('; ')}` : ''})`,
      drift.length === 0 && seeded.caps.length === BUILT_IN_CAPABILITIES.length && seeded.roles.length === BUILT_IN_ROLES.length);
    // Sabotage: a built-in the code does not know (a new seed), and one the database does not have.
    E(`...and a seed the code list lacks is reported (${cut(builtInDifferences({ ...seeded, caps: [...seeded.caps, 'seeded_later'] })[0] ?? 'nothing')})`,
      builtInDifferences({ ...seeded, caps: [...seeded.caps, 'seeded_later'] }).join() === 'capability "seeded_later" is in the database but not in access.ts\'s list');
    E(`...and a name the database lacks is reported (${cut(builtInDifferences({ ...seeded, roles: seeded.roles.slice(1) })[0] ?? 'nothing')})`,
      builtInDifferences({ ...seeded, roles: seeded.roles.slice(1) }).length === 1);
    // And declare itself refuses each of them (so the list is not just equal to the seeds but to what declare protects).
    const refused: string[] = [];
    await db.query('savepoint builtin_refusals');
    for (const [kind, names] of [['capabilities', BUILT_IN_CAPABILITIES], ['roles', BUILT_IN_ROLES]] as const) {
      for (const name of names) {
        await db.query('savepoint one_builtin');
        try {
          await db.query('set local role palimpath_owner');
          const item = kind === 'roles' ? { name, label: 'X', rank: 5 } : { name, label: 'X' };
          await db.query('select foundation.declare($1, $2::jsonb)', ['palimpath', JSON.stringify({ [kind]: [item] })]);
        } catch (e) { if ((e as { code?: string }).code === '42501' && /built-in/.test((e as Error).message)) refused.push(name); }
        finally { await db.query('rollback to savepoint one_builtin'); }
      }
    }
    await db.query('rollback to savepoint builtin_refusals');
    E(`declare() refuses every one of access.ts's built-in names as built-in (${refused.length}/${BUILT_IN_CAPABILITIES.length + BUILT_IN_ROLES.length})`,
      refused.length === BUILT_IN_CAPABILITIES.length + BUILT_IN_ROLES.length);

    // ── The stage: palimpath handed over, as live after L3 ───────────────────────────────────────────────────────
    await db.query("set local search_path = ''");
    await db.query('create schema if not exists palimpath');
    // Palimpath's schemas and its ledger belong to palimpath_owner, as after the handover (L3).
    for (const sql of ['alter schema palimpath owner to palimpath_owner', 'alter schema palimpath_ops owner to palimpath_owner', `alter table ${LEDGER} owner to palimpath_owner`]) await db.query(sql);
    await db.query('grant palimpath_deploy to postgres with set true, inherit false');
    const path = (await db.query('show search_path')).rows[0].search_path as string;
    await db.query('set local role palimpath_deploy');
    // A stand-in connection: the runner's begin / commit / rollback are a savepoint and its release; its end is nothing.
    let open = false;
    const trace: string[] = [];   // every statement the runner sent, in order
    const connect = async () => ({
      query: async (sql: string, params?: unknown[]) => {
        trace.push(sql);
        if (sql.includes(LEAK_MARK)) { const r = await db.query(sql, params); await db.query("set local search_path = 'public'"); return r; }
        if (sql === 'begin') { open = true; return db.query('savepoint runner_tx'); }
        if (sql === 'commit' || sql === 'rollback') {
          if (!open) return { rows: [] };
          open = false;
          await db.query(sql === 'commit' ? 'release savepoint runner_tx' : 'rollback to savepoint runner_tx');
          if (sql === 'rollback') await db.query('release savepoint runner_tx');
          await db.query('set local role palimpath_deploy');
          return db.query(`select set_config('search_path', $1, true)`, [path]);
        }
        return db.query(sql, params);
      },
      end: async () => {},
    }) as unknown as pg.Client;
    process.env[URL_VAR] = ['postgresql://palimpath_deploy.scratch', 'pw@db.example.invalid:5432/postgres'].join(':');
    type Ran = { ok?: Awaited<ReturnType<typeof applyAppMigrations>>; error?: string };
    const run = async (access: AppAccess | undefined, files: Record<string, string>, until?: string): Promise<Ran> => {
      for (const [f, body] of Object.entries(files)) writeFileSync(join(dir, f), body);
      try { return { ok: await applyAppMigrations({ dir, policy: POLICY, owner: 'palimpath', ledger: LEDGER, urlVar: URL_VAR, connect, access, until }) }; }
      catch (e) { return { error: describeDbError(e) }; }
    };
    // As master again, to look (palimpath_deploy alone can read nothing).
    const look = async <T>(fn: () => Promise<T>) => {
      await db.query('reset role');
      try { return await fn(); } finally { await db.query('set local role palimpath_deploy'); }
    };
    const ledgerNames = () => look(async () => { await db.query('set local role palimpath_owner'); try { return (await db.query(`select filename from ${LEDGER} order by filename`)).rows.map((r) => r.filename as string); } finally { await db.query('reset role'); } });
    const namesOf = (app: string) => look(async () => ({
      caps: (await db.query('select capability as n from foundation.capabilities where app = $1', [app])).rows.map((r) => r.n as string).filter((n) => !BUILT_IN_CAPABILITIES.includes(n)),
      roles: (await db.query('select role as n from foundation.roles where app = $1', [app])).rows.map((r) => r.n as string).filter((n) => !BUILT_IN_ROLES.includes(n)),
    }));
    const logLines = () => look(async () => count('select count(*) as n from foundation.change_log'));
    const tableThere = (t: string) => look(async () => (await one('select to_regclass($1) is not null as t', [`palimpath.${t}`])).t as boolean);

    const ACCESS: AppAccess = {
      app: 'palimpath',
      capabilities: [{ name: 'edit_places', label: 'Edit places', defaultRoles: ['member', 'admin'] }, { name: 'export_all', label: 'Export everything' }],
      roles: [{ name: 'cartographer', label: 'Cartographer', rank: 30 }],
    };
    E(`the access file used below is clean (${accessProblems(ACCESS).length} problems)`, accessProblems(ACCESS).length === 0);

    // ── Without access: exactly as before ────────────────────────────────────────────────────────────────────────
    const logBefore = await logLines();
    const plain = await run(undefined, { '0001_plain.sql': 'create table palimpath.plain_t (a int primary key);\n' });
    E(`no access given: the file is applied in its own transaction and nothing is declared (${plain.ok ? plain.ok.applied.join() : plain.error}; log ${logBefore} → ${await logLines()}; own names ${JSON.stringify(await namesOf('palimpath'))})`,
      plain.ok && plain.ok.applied.join() === '0001_plain.sql' && (await tableThere('plain_t')) && (await logLines()) === logBefore
      && (await namesOf('palimpath')).caps.length === 0 && (await namesOf('palimpath')).roles.length === 0 && (await ledgerNames()).join() === '0001_plain.sql');

    // ── With access: the names land, in one transaction with the file ────────────────────────────────────────────
    const first = await run(ACCESS, { '0002_with.sql': 'create table palimpath.with_t (a int primary key);\n' });
    const names = await namesOf('palimpath');
    const declLine = await look(async () => one(`select kind, app, actor, detail from foundation.change_log order by id desc limit 1`));
    E(`with access the runner applies the file and declares the names as palimpath_owner (${first.ok ? `applied ${first.ok.applied.join()}; declared ${first.ok.declared}` : first.error}; capabilities ${names.caps.sort().join()}, roles ${names.roles.join()})`,
      first.ok && first.ok.applied.join() === '0002_with.sql' && first.ok.declared === 3 && same(names.caps, ['edit_places', 'export_all']) && same(names.roles, ['cartographer'])
      && (await tableThere('with_t')) && (await ledgerNames()).join() === '0001_plain.sql,0002_with.sql');
    E(`...logged once as a declare for palimpath with no actor (${declLine.kind} ${declLine.app} ${declLine.actor === null ? 'no actor' : 'ACTOR'}; log ${logBefore} → ${await logLines()})`,
      declLine.kind === 'declare' && declLine.app === 'palimpath' && declLine.actor === null && (await logLines()) === logBefore + 1);
    const ticks = await look(async () => (await one(`select string_agg(role, ',' order by role) as r from foundation.role_capabilities where app = 'palimpath' and capability = 'edit_places'`)).r as string);
    E(`...with its default roles ticked (edit_places: ${ticks})`, ticks === 'admin,app_owner,member');

    // ── checkDeclaration, against the real tables, as the app's check would run (master) ─────────────────────────
    const green = await look(() => checkDeclaration(db, ACCESS));
    E(`checkDeclaration is green once declared (${green.lines.length} lines: ${cut(green.lines.map((l) => l.slice(2)).join('; '), 150)})`, green.ok && green.lines.length >= 3 && green.lines.every((l) => l.startsWith('✅')));
    await db.query('savepoint sab_missing');
    await db.query('reset role');
    try {
      await db.query(`delete from foundation.role_capabilities where app = 'palimpath' and capability = 'export_all'`);
      await db.query(`delete from foundation.capabilities where app = 'palimpath' and capability = 'export_all'`);
      const r = await checkDeclaration(db, ACCESS);
      const l = r.lines.find((x) => x.startsWith('❌')) ?? 'no red line';
      E(`checkDeclaration goes red when a name in the file is not in the database, and says to run npm run db:migrate (${cut(l.slice(2))})`,
        !r.ok && /export_all/.test(l) && /run npm run db:migrate/.test(l) && r.lines.filter((x) => x.startsWith('❌')).length === 1);
    } finally { await db.query('rollback to savepoint sab_missing'); await db.query('set local role palimpath_deploy'); }
    await db.query('savepoint sab_extra');
    await db.query('reset role');
    try {
      await db.query(`insert into foundation.capabilities (app, capability, label) values ('palimpath', 'old_cap', 'Old')`);
      await db.query(`insert into foundation.roles (app, role, label, rank) values ('palimpath', 'old_role', 'Old', 5)`);
      const r = await checkDeclaration(db, ACCESS);
      const reds = r.lines.filter((x) => x.startsWith('❌'));
      E(`checkDeclaration goes red when the database holds a name the file no longer has (a capability and a role: ${reds.length} red; ${cut((reds[0] ?? 'none').slice(2))})`,
        !r.ok && reds.length === 2 && reds.every((x) => /removed from access\.ts but still declared/.test(x)) && /old_cap/.test(reds.join()) && /old_role/.test(reds.join()) && !r.lines.some((x) => /db:migrate/.test(x)));
    } finally { await db.query('rollback to savepoint sab_extra'); await db.query('set local role palimpath_deploy'); }

    // ── checkDeclaration through logins that are NOT master (review I1) ──────────────────────────────────────────
    // Test logins are made inside this rolled-back savepoint (nologin, never a real login) and stepped into with set local role.
    const sees = (r: { lines: string[] }) => r.lines.filter((x) => x.startsWith('❌'));
    const asLogin = async (login: string, fn: () => Promise<Awaited<ReturnType<typeof checkDeclaration>>>) => {
      await db.query(`set local role ${login}`);
      try { return await fn(); } finally { await db.query('reset role'); }
    };
    await db.query('savepoint sab_logins');
    await db.query('reset role');
    try {
      // The foundation handed over, as live after L3: foundation_owner owns the tables and master holds no right on them.
      const none = { foundation: [], palimpath: [], vehiclecomparo: [] };
      for (const q of handoverSql({ schemas: { ...none, foundation: ['foundation'] }, publicObjects: { ...none, foundation: [...PUBLIC_WRAPPERS] }, ledgers: OWNERSHIP.ledgers })) await db.query(q);
      const master = await checkDeclaration(db, ACCESS);
      E(`after the handover, master (no right on the tables) steps in too: checkDeclaration is green (${master.lines.length} lines: ${cut(master.lines.map((l) => l.slice(2)).join('; '), 70)})`,
        master.ok && master.lines.length >= 3 && master.lines.every((l) => l.startsWith('✅')) && (await one('select current_user as u')).u === 'postgres');
      // A login that cannot even enter the schema (so no table can be named by it) but may become the foundation's owner.
      await db.query('create role scratch_decl_blind nologin');
      await db.query('grant scratch_decl_blind to postgres with set true');
      const blind = await asLogin('scratch_decl_blind', () => checkDeclaration(db, ACCESS));
      const after = (await one('select current_user as u')).u;
      E(`a login that cannot read the tables steps into foundation_owner and checkDeclaration is green (${blind.lines.length} lines: ${cut(blind.lines.map((l) => l.slice(2)).join('; '), 90)}); back to ${after}, not foundation_owner`,
        blind.ok && blind.lines.length >= 3 && blind.lines.every((l) => l.startsWith('✅')) && after !== 'foundation_owner');
      // The same login with the step-in refused: one red line naming the cause, no throw, no role left behind.
      await db.query('savepoint no_step_in');
      let threw = '';
      let refused: Awaited<ReturnType<typeof checkDeclaration>> | undefined;
      try {
        await db.query('revoke foundation_owner from postgres');
        refused = await asLogin('scratch_decl_blind', () => checkDeclaration(db, ACCESS));
      } catch (e) { threw = describeDbError(e); }
      await db.query('rollback to savepoint no_step_in');
      E(`a login that cannot set role foundation_owner gets ONE red line and no throw (${threw ? `THREW: ${threw}` : cut((refused?.lines[0] ?? 'no line').slice(2), 110)})`,
        !threw && refused && !refused.ok && refused.lines.length === 1 && /could not read the declaration tables/.test(refused.lines[0]));
      // A login that CAN read the tables but is subject to row-level security sees no rows: that must not read as "not declared".
      await db.query('create role scratch_decl_rls nologin');
      await db.query('grant scratch_decl_rls to postgres with set true');
      // The schema and tables are foundation_owner's now, so only it can grant on them (master's grant would do nothing).
      await db.query('set local role foundation_owner');
      await db.query('grant usage on schema foundation to scratch_decl_rls');
      await db.query('grant select on foundation.apps, foundation.capabilities, foundation.roles to scratch_decl_rls');
      await db.query('reset role');
      const probe = (await one(`select bool_and(has_table_privilege('scratch_decl_rls', c.oid, 'select')) as t from pg_class c where c.relnamespace = 'foundation'::regnamespace and c.relname in ('apps','capabilities','roles')`)).t;
      E(`the row-level-security login really holds select on the three tables (so only the row rules stand between it and the rows: ${probe})`, probe === true);
      const rls = await asLogin('scratch_decl_rls', () => checkDeclaration(db, ACCESS));
      E(`a login that reads the tables but is subject to row-level security gets the security red line, not a false declaration red (${cut((rls.lines[0] ?? 'no line').slice(2), 110)}; ${rls.lines.length} line)`,
        !rls.ok && rls.lines.length === 1 && /cannot see foundation\.apps \(row-level security\)/.test(rls.lines[0]) && sees(rls).length === 1);
    } finally { await db.query('rollback to savepoint sab_logins'); await db.query('set local role palimpath_deploy'); }

    // ── Run again: nothing new, nothing logged ───────────────────────────────────────────────────────────────────
    const logMid = await logLines();
    const again = await run(ACCESS, {});
    E(`the same access again declares nothing new and logs nothing (${again.ok ? `applied ${again.ok.applied.length}, declared ${again.ok.declared}` : again.error}; log ${logMid} → ${await logLines()})`,
      again.ok && again.ok.applied.length === 0 && again.ok.declared === 0 && (await logLines()) === logMid);

    // ── A refused declaration rolls the whole run back (ruling 3) ────────────────────────────────────────────────
    const ledgerBefore = (await ledgerNames()).join();
    const logBeforeRefusal = await logLines();
    const MORE: AppAccess = { ...ACCESS, capabilities: [...ACCESS.capabilities, { name: 'brand_new', label: 'Brand new' }] };
    await db.query('savepoint refused');
    await db.query('reset role');
    await db.query('revoke execute on function foundation.declare(text, jsonb) from palimpath_owner');
    await db.query('set local role palimpath_deploy');
    const refusedRun = await run(MORE, { '0003_refused.sql': 'create table palimpath.refused_t (a int primary key);\n' });
    const afterLedger = (await ledgerNames()).join();
    await db.query('rollback to savepoint refused');
    await db.query('set local role palimpath_deploy');
    E(`a declaration declare() refuses rolls back the whole run: the error says so (${refusedRun.error ? cut(refusedRun.error, 130) : 'NO ERROR'}), the ledger is unchanged (${ledgerBefore} → ${afterLedger}), the file's table is not there (${await tableThere('refused_t')}), nothing logged (${logBeforeRefusal} → ${await logLines()}) and brand_new is not declared (${(await namesOf('palimpath')).caps.includes('brand_new')})`,
      refusedRun.error && /rolled back/.test(refusedRun.error) && /permission denied|Not allowed/.test(refusedRun.error) && afterLedger === ledgerBefore
      && !(await tableThere('refused_t')) && (await logLines()) === logBeforeRefusal && !(await namesOf('palimpath')).caps.includes('brand_new'));
    // Control: the same run, with the bridge back, goes through (so the refusal above was the bridge, not the file).
    const control = await run(MORE, { '0003_refused.sql': 'create table palimpath.refused_t (a int primary key);\n' });
    E(`control: the same run with declare's bridge in place applies the file and declares brand_new (${control.ok ? `applied ${control.ok.applied.join()}; declared ${control.ok.declared}` : control.error})`,
      control.ok && control.ok.applied.join() === '0003_refused.sql' && control.ok.declared === 1 && (await tableThere('refused_t')) && (await namesOf('palimpath')).caps.includes('brand_new'));

    // ── A file that fails, with access: no earlier file of the run stays either ──────────────────────────────────
    const ledgerBefore2 = (await ledgerNames()).join();
    const failing = await run(ACCESS, { '0004_ok.sql': 'create table palimpath.ok4_t (a int primary key);\n', '0005_bad.sql': 'create table palimpath.bad5_t (a int primary key);\nselect 1/0;\n' }, '0005_bad.sql');
    E(`with access, a failing second file rolls back the first of the same run (${failing.error ? cut(failing.error, 110) : 'NO ERROR'}; ledger ${ledgerBefore2 === (await ledgerNames()).join() ? 'unchanged' : 'CHANGED'}; ok4_t there: ${await tableThere('ok4_t')})`,
      failing.error && /0005_bad\.sql failed/.test(failing.error) && ledgerBefore2 === (await ledgerNames()).join() && !(await tableThere('ok4_t')));
    for (const f of ['0004_ok.sql', '0005_bad.sql']) rmSync(join(dir, f), { force: true });

    // ── A file's own "set local search_path" does not leak into the next file or into declare (review M1) ──────────────
    // File 1 changes the path; file 2 raises unless the path is the empty one the runner promises every file.
    // The gate refuses a file that sets the path (spelled out, built with execute, or through set_config), so a leak cannot be
    // written as a file; the stand-in connection plays one instead: after a file marked LEAK_MARK it sets the path itself, as a
    // file that got past the gate would. The runner must hand the next file, and declare, the empty path regardless.
    const SETS = `-- ${LEAK_MARK}\nselect 1;\n`;
    const NEEDS_EMPTY = `do $c$ begin if current_setting('search_path') <> '""' then raise exception 'search_path leaked into this file: %', current_setting('search_path'); end if; end $c$;\n`;
    const leakless = await run(undefined, { '0006_sets_path.sql': SETS, '0007_needs_empty_path.sql': NEEDS_EMPTY }, '0007_needs_empty_path.sql');
    E(`without access, a file that sets its own search_path does not reach the next file (${leakless.ok ? `applied ${leakless.ok.applied.join()}` : leakless.error})`,
      leakless.ok && leakless.ok.applied.join() === '0006_sets_path.sql,0007_needs_empty_path.sql');
    trace.length = 0;
    const withLeak = await run(ACCESS, { '0008_sets_path.sql': SETS, '0009_needs_empty_path.sql': NEEDS_EMPTY }, '0009_needs_empty_path.sql');
    const at = trace.findIndex((q) => /^select foundation\.declare/.test(q));
    E(`with access, the same two files behave the same: the second sees the empty path (${withLeak.ok ? `applied ${withLeak.ok.applied.join()}` : cut(withLeak.error ?? '', 120)})`,
      withLeak.ok && withLeak.ok.applied.join() === '0008_sets_path.sql,0009_needs_empty_path.sql');
    E(`...and declare is sent on the empty path too (the statement before it: ${trace[at - 1] ?? 'none'})`, at > 0 && trace[at - 1] === "set local search_path = ''");
    for (const f of ['0006_sets_path.sql', '0007_needs_empty_path.sql', '0008_sets_path.sql', '0009_needs_empty_path.sql']) rmSync(join(dir, f), { force: true });
  } catch (e) {
    expect(`declareViaRunner (${describeDbError(e)})`, false);
  } finally {
    delete process.env[URL_VAR];
    await db.query('reset role').catch(() => {});
    await db.query('rollback to savepoint declare_runner');
    rmSync(dir, { recursive: true, force: true });
  }
}
