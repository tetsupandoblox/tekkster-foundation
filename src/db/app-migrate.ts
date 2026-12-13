// The one runner every app uses (migration-safety design §5.5). An app's scripts/migrate.ts is:
//   appMigrateCli({ dir: 'db/migrations', policy, owner: 'palimpath', ledger: 'palimpath_ops.applied_migrations', access })
// In order: the gate (before connecting, on a snapshot of the folder: what runs is what was judged) →
// the address is this owner's deploy login → logged in as it → the objects are handed over (the ledger
// belongs to <owner>_owner) → the applied files are still the files that were applied → one live step at a time (--until) → each file in
// its own transaction, stepped into <owner>_owner with an empty search path, recorded with its fingerprint.
// With an access file (src/access.ts), the run is ONE transaction instead: every file, then foundation.declare(app, names)
// as the owner. If declare refuses, or any file fails, none of the run's files stays (docs: Ostiarch phase 1, Task 5).
// It creates nothing outside a file's transaction: the ledger and the roles are made by db:roles.
// Every decision lives in run.ts (pure, tested); this file only carries them out.
// Never prints an address: every error goes through describeDbError.
import type pg from 'pg';
import { connectTo, describeDbError, envValue } from './connect';
import { fence, type MigrationPolicy } from './fence';
import { OWNERSHIP } from '../../db/roles/ownership';
import { LEDGER_OWNER_SQL } from './roles';
import { accessProblems, declarationOf, type AppAccess } from '../access';
import {
  afterFileProblem, appOptionsProblem, beforeTheGateProblems, deployAddressProblem, fileStepSql, fingerprintProblemsIn, planMigrations, snapshotOf,
  snapshotProblems, untilFromArgv,
} from './run';

// The point to go back to: each app's `main` as it was before L4's merge, tagged by the owner just before that merge
// (docs/database.md, L4). `main` itself pins 0.6.0 once L4 has merged it, so it is not a way back (final fix wave 3, M1).
export const WAY_BACK_TAG = 'before-migration-safety';

// The ledger must be its owner role's: the state after the handover (L3). null when it is.
// Until the handover is (re)done, the way back is the tagged checkout, whose 0.5.1 runner logs in as master. For the
// foundation (db:foundation's deploy path, final re-review N5) it can only run 0.5.1's own files: a newer foundation
// migration ships inside a newer package, so none can be applied until the handover is redone.
export function ledgerOwnerProblem(ledger: string, owner: string, actualOwner: string | undefined): string | null {
  if (actualOwner === `${owner}_owner`) return null;
  const wayBack = owner === 'foundation'
    ? `no new foundation migration can be applied until the handover is redone (the old runner only has 0.5.1's own files); to run db:foundation the old way anyway: in an app's folder, git checkout ${WAY_BACK_TAG} && npm install && npm run db:foundation`
    : `run this app's migrations the old way: in its folder, git checkout ${WAY_BACK_TAG} && npm install && npm run db:migrate`;
  return `nothing applied: ${ledger} belongs to ${actualOwner ?? 'nobody (it does not exist)'}, not ${owner}_owner: the objects are not handed over (before live step L3, or after its undo). Until the handover is done, ${wayBack} (docs/database.md, "Undo after L4")`;
}

type FileStep = ReturnType<typeof fileStepSql>;

// One file's turn inside an open transaction: the role and transaction before, the file's own bytes, the same check after,
// then its ledger line. Throws the database's error, or the plain-words problem when the file changed the role or ended the
// transaction. Both runs (a transaction per file, and the one-transaction run with an access file) use it.
async function applyOne(db: pg.Client, step: FileStep, f: { bytes: Buffer; sha256: string }, file: string, deploy: string): Promise<void> {
  const before = (await db.query(step.check)).rows[0] as { role: string; tx: string };
  await db.query(f.bytes.toString('utf8'));
  const after = (await db.query(step.check)).rows[0] as { role: string; tx: string };
  const problem = afterFileProblem(before, after, step.expectedRole);
  if (problem) throw new Error(problem);
  await db.query(step.record, [file, f.sha256, deploy]);
}

// Back to the owner role and the empty search path (everything in `enter` after the begin), inside the open transaction.
async function reenter(db: pg.Client, enter: string[]): Promise<void> {
  for (const sql of enter.slice(1)) await db.query(sql);
}

// What the CLI says about the declaration: how many names were new, and what the file holds (so the operator is told it
// was sent, that it shared the files' transaction, and that "0 new" is the same names again, not nothing sent).
export function declaredLine(access: AppAccess, declaredNow: number): string {
  const caps = access.capabilities.length, roles = (access.roles ?? []).length;
  const held = `${caps} ${caps === 1 ? 'capability' : 'capabilities'}, ${roles} ${roles === 1 ? 'role' : 'roles'} in access.ts`;
  return `✅ declared         ${declaredNow === 0 ? 'nothing new' : `${declaredNow} new`} for ${access.app} (${held}), in the same transaction as the files`;
}

export async function applyAppMigrations(opts: {
  dir: string; policy: MigrationPolicy; owner: string;
  ledger: string;
  urlVar?: string;
  until?: string;
  access?: AppAccess;   // the app's declaration: sent after the files, in the same transaction
  connect?: (url: string) => Promise<pg.Client>;   // tests give a stand-in database
}): Promise<{ applied: string[]; already: string[]; beforeTheGate: number; declared?: number }> {
  const named = appOptionsProblem(opts);
  if (named) throw new Error(named);
  // The access file is judged before anything else is read or connected, like the options.
  if (opts.access) {
    if (opts.access.app !== opts.owner) throw new Error(`access.ts is for "${opts.access.app}" but this runner is for "${opts.owner}": an app declares only its own names`);
    const bad = accessProblems(opts.access);
    if (bad.length) throw new Error(`access.ts: ${bad.join('; ')}`);
  }
  const step = fileStepSql(opts.owner, opts.ledger);
  const deploy = step.appliedBy;

  // 1. The gate, before connecting. The folder is read once (the snapshot) before the gate reads it, and checked
  // again after: from here on only the snapshot's bytes are judged, run and fingerprinted.
  const snapshot = snapshotOf(opts.dir);
  // Judged with the ownership map and this runner's owner: a policy naming another app's schema is refused (N7).
  const gate = fence(opts.dir, opts.policy, { owner: opts.owner, schemasByOwner: OWNERSHIP.schemas });
  if (gate.failures.length) throw new Error(`the gate refused ${gate.failures.length} problem(s), nothing applied: ${gate.failures.join('; ')}`);
  const moved = snapshotProblems(opts.dir, snapshot);
  if (moved.length) throw new Error(`nothing applied: ${moved.join('; ')}`);

  // 2. The address names this owner's deploy login.
  const url = envValue(opts.urlVar ?? 'MIGRATE_DATABASE_URL');
  const address = deployAddressProblem(url, deploy);
  if (address) throw new Error(`nothing applied: ${address}`);

  const db = await (opts.connect ?? connectTo)(url);
  try {
    // 3. And the database agrees.
    const who = (await db.query('select current_user as u')).rows[0].u as string;
    if (who !== deploy) throw new Error(`nothing applied: logged in as ${who}, not ${deploy}`);
    // 3b. The objects are handed over (final review M8): this runner is for after L3. Before L3, or after an undo,
    // the ledger is master's again, and the owner role would meet master's objects half-way through a file.
    const [ledgerSchema, ledgerTable] = opts.ledger.split('.');
    const ledgerOwner = (await db.query(LEDGER_OWNER_SQL, [ledgerSchema, ledgerTable])).rows[0]?.o as string | undefined;
    const notHanded = ledgerOwnerProblem(opts.ledger, opts.owner, ledgerOwner);
    if (notHanded) throw new Error(notHanded);

    // 4. The applied files are still the files that were applied, and every file the gate skipped as before the
    // gate is among them (the runner never applies a file the gate didn't judge).
    // Read stepped into the owner (deploy holds no rights of its own), in a short transaction of its own.
    let ledger: { filename: string; fingerprint: string | null }[] = [];
    try {
      for (const sql of step.readLedger) {
        const r = await db.query(sql);
        if (/^select/.test(sql)) ledger = r.rows;
      }
    } catch (e) {
      await db.query('rollback').catch(() => {});
      throw e;
    }
    const done = new Set(ledger.map((r) => r.filename));
    const problems = [...fingerprintProblemsIn(snapshot, opts.dir, ledger, opts.owner), ...beforeTheGateProblems(gate.skipped, done)];
    if (problems.length) throw new Error(`nothing applied: ${problems.join('; ')}`);

    // 5. One live step at a time.
    const files = snapshot.map((f) => f.file);
    const bytesOf = new Map(snapshot.map((f) => [f.file, f]));
    const plan = planMigrations(files, done, opts.until);
    if ('refuse' in plan) throw new Error(`nothing applied: ${plan.refuse}`);

    // 6. Each file in its own transaction, as the owner. With an access file the whole run is one transaction: the files,
    // then the declaration, so a refused declaration (or a failing file) leaves none of the run's files behind.
    // With --until, access still declares EVERY name in access.ts, not only the ones whose files ran: a name is only a
    // row (it grants nothing until a role holds it), the app's code that asks about it ships with the app and not with
    // a migration, and refusing --until for an app with an access file would take the one-live-step-at-a-time rule away from it.
    const applied: string[] = [];
    let declared: number | undefined;
    if (opts.access) {
      try {
        for (const sql of step.enter) await db.query(sql);
        for (const file of plan.apply) {
          // The same role and empty path before every file and before declare, as when each file gets its own transaction:
          // a statement in one file (one the gate could not read) must not change what the next one runs under.
          await reenter(db, step.enter);
          try { await applyOne(db, step, bytesOf.get(file)!, file, deploy); }
          catch (e) { throw new Error(`${file} failed: ${describeDbError(e)}`); }
          applied.push(file);
        }
        await reenter(db, step.enter);
        try {
          declared = Number((await db.query('select foundation.declare($1, $2::jsonb) as n', [opts.owner, JSON.stringify(declarationOf(opts.access))])).rows[0].n);
        } catch (e) { throw new Error(`declaring access.ts failed: ${describeDbError(e)}`); }
        await db.query('commit');
      } catch (e) {
        await db.query('rollback').catch(() => {});
        const was = applied.length ? ` (${applied.join(', ')} ${applied.length === 1 ? 'was' : 'were'} applied inside it and went with it)` : '';
        throw new Error(`the run was rolled back, nothing from it stays${was}: ${describeDbError(e)}`);
      }
    } else for (const file of plan.apply) {
      try {
        for (const sql of step.enter) await db.query(sql);
        await applyOne(db, step, bytesOf.get(file)!, file, deploy);   // the bytes the gate judged; their fingerprint is recorded
        await db.query('commit');
      } catch (e) {
        await db.query('rollback').catch(() => {});
        const before = applied.length ? ` (applied before it: ${applied.join(', ')})` : '';
        throw new Error(`${file} failed and was rolled back${before}: ${describeDbError(e)}`);
      }
      applied.push(file);
    }
    return { applied, already: files.filter((f) => done.has(f)), beforeTheGate: gate.skipped.length, ...(declared === undefined ? {} : { declared }) };
  } finally {
    await db.end();
  }
}

// What an app's scripts/migrate.ts calls: reads --until from the command line, prints, sets the exit code.
export async function appMigrateCli(opts: Omit<Parameters<typeof applyAppMigrations>[0], 'until'>): Promise<void> {
  try {
    const r = await applyAppMigrations({ ...opts, until: untilFromArgv(process.argv) });
    for (const f of r.already) console.log(`   already applied  ${f}`);
    for (const f of r.applied) console.log(`✅ applied          ${f}`);
    if (opts.access && r.declared !== undefined) console.log(declaredLine(opts.access, r.declared));
    console.log(`Done: ${r.applied.length} applied now, ${r.already.length} already there (${r.beforeTheGate} from before the gate).`);
  } catch (e) {
    console.error(`❌ ${describeDbError(e)}`);
    process.exitCode = 1;
  }
}
