// The one runner every app uses (migration-safety design §5.5). An app's scripts/migrate.ts is:
//   appMigrateCli({ dir: 'db/migrations', policy, owner: 'palimpath', ledger: 'palimpath_ops.applied_migrations' })
// In order: the gate (before connecting) → the address is this owner's deploy login → logged in as it →
// the applied files are still the files that were applied → one live step at a time (--until) → each file in
// its own transaction, stepped into <owner>_owner with an empty search path, recorded with its fingerprint.
// It creates nothing outside a file's transaction: the ledger and the roles are made by db:roles.
// Every decision lives in run.ts (pure, tested); this file only carries them out.
// Never prints an address: every error goes through describeDbError.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { connectTo, describeDbError, envValue } from './connect';
import { fence, type MigrationPolicy } from './fence';
import {
  appOptionsProblem, deployAddressProblem, fileStepSql, fingerprintProblems, migrationFiles, planMigrations, sha256OfBytes,
  untilFromArgv,
} from './run';

export async function applyAppMigrations(opts: {
  dir: string; policy: MigrationPolicy; owner: string;
  ledger: string;
  urlVar?: string;
  until?: string;
}): Promise<{ applied: string[]; already: string[]; beforeTheGate: number }> {
  const named = appOptionsProblem(opts);
  if (named) throw new Error(named);
  const step = fileStepSql(opts.owner, opts.ledger);
  const deploy = step.appliedBy;

  // 1. The gate, before connecting.
  const gate = fence(opts.dir, opts.policy);
  if (gate.failures.length) throw new Error(`the gate refused ${gate.failures.length} problem(s), nothing applied: ${gate.failures.join('; ')}`);

  // 2. The address names this owner's deploy login.
  const url = envValue(opts.urlVar ?? 'MIGRATE_DATABASE_URL');
  const address = deployAddressProblem(url, deploy);
  if (address) throw new Error(`nothing applied: ${address}`);

  const db = await connectTo(url);
  try {
    // 3. And the database agrees.
    const who = (await db.query('select current_user as u')).rows[0].u as string;
    if (who !== deploy) throw new Error(`nothing applied: logged in as ${who}, not ${deploy}`);

    // 4. The applied files are still the files that were applied.
    const ledger = (await db.query(`select filename, fingerprint from ${opts.ledger}`)).rows as { filename: string; fingerprint: string | null }[];
    const problems = fingerprintProblems(opts.dir, ledger);
    if (problems.length) throw new Error(`nothing applied: ${problems.join('; ')}`);

    // 5. One live step at a time.
    const done = new Set(ledger.map((r) => r.filename));
    const files = migrationFiles(opts.dir);
    const plan = planMigrations(files, done, opts.until);
    if ('refuse' in plan) throw new Error(`nothing applied: ${plan.refuse}`);

    // 6. Each file in its own transaction, as the owner.
    const applied: string[] = [];
    for (const file of plan.apply) {
      const bytes = readFileSync(join(opts.dir, file));   // the fingerprint is of exactly the bytes that ran
      try {
        for (const sql of step.enter) await db.query(sql);
        await db.query(bytes.toString('utf8'));
        const role = (await db.query('select current_user as u')).rows[0].u as string;
        if (role !== step.expectedRole) throw new Error(`the file left the transaction or the role (now ${role}, expected ${step.expectedRole})`);
        await db.query(step.record, [file, sha256OfBytes(bytes), deploy]);
        await db.query('commit');
      } catch (e) {
        await db.query('rollback').catch(() => {});
        const before = applied.length ? ` (applied before it: ${applied.join(', ')})` : '';
        throw new Error(`${file} failed and was rolled back${before}: ${describeDbError(e)}`);
      }
      applied.push(file);
    }
    return { applied, already: files.filter((f) => done.has(f)), beforeTheGate: gate.skipped.length };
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
    console.log(`Done: ${r.applied.length} applied now, ${r.already.length} already there (${r.beforeTheGate} from before the gate).`);
  } catch (e) {
    console.error(`❌ ${describeDbError(e)}`);
    process.exitCode = 1;
  }
}
