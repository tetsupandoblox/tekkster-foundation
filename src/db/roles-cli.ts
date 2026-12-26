// db:roles (migration-safety design §8): the master-run setup. An app's package.json has
//   "db:roles": "tsx node_modules/tekkster-foundation/src/db/roles-cli.ts"
// and the owner runs, from that app's folder:
//   npm run db:roles -- setup                         L1: roles, sign-in chokepoints, ledgers, start-locked defaults
//                                                     (stops if it would change a live sign-in function, unless told
//                                                     to with --change-sign-in-rule)
//   npm run db:roles -- new-password palimpath_deploy one deploy login's password, shown once
//   npm run db:roles -- handover . ../MapsInteractiveFun   L3, from VehicleComparo's folder: ownership to the owner
//                                                     roles, checked before and after with both apps' probes
//                                                     (src/db/verified-handover.ts); undo: npm run db:roles -- undo
//   npm run db:roles -- fingerprint palimpath         L4, from that owner's own app folder: the ledger's fingerprints
// --scratch rehearses on the scratch database (openScratch: refuses anything that looks live), inside one
// transaction that is ALWAYS rolled back. Without it: SUPABASE_DB_URL, only when it names the same project as
// the app (liveTargetProblem), only on Supabase, and only after the owner types the word go. Each command is
// one transaction: it applies completely or not at all. Never prints an address: errors go through
// describeDbError, and new-password's paste line is shown only in a terminal.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline/promises';
import type pg from 'pg';
import { OWNERSHIP } from '../../db/roles/ownership';
import { loadOwnership } from './ownership-source';
import { connectTo, describeDbError, envValue, FOUNDATION_DIR } from './connect';
import { appOwnerOfPackage, confirmLiveProblem, deployAddress, fingerprintFolderProblem, fingerprintRows, gitDriftProblem, handoverSql, LEDGER_OWNER_SQL, LIVE_LOCK_TIMEOUT, newPasswordProblem, onSupabaseProblem, ownersOf, parseRolesArgs, passwordSql, ROLES_ISOLATION, runAsOneTransaction, setupSql, signInRuleStop, undoSql, type Owner, type RolesArgs } from './roles';
import { liveTargetProblem, openScratch } from './scratch';
import { changedSignInFunctions } from './sign-in-functions';
import { suitesProblem, verifyHandover, type HandoverSuite, type SnapshotFn } from './verified-handover';

// This folder's foundation: the version whose sign-in functions setup makes.
const VERSION = JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8')).version as string;

const optionalEnv = (name: string): string | undefined => { try { return envValue(name); } catch { return undefined; } };

// Where each owner's migration files are, read from the folder db:roles is run in (an app's), except the
// foundation's own, which come with the installed package.
const dirOf = (owner: Owner) => (owner === 'foundation' ? FOUNDATION_DIR : 'supabase/migrations');

// The variable each deploy login's address goes in (design §5.6).
const variableFor = (role: string) => (role === 'foundation_deploy' ? 'FOUNDATION_MIGRATE_DATABASE_URL' : 'MIGRATE_DATABASE_URL');

// The package name of the folder db:roles runs in (an app's, or the foundation's own).
export function packageNameOf(dir: string): string | undefined {
  try { return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name; } catch { return undefined; }
}

// handover's app folders: each one's probes, from its own scripts/snapshot-probes.ts (export HANDOVER_SUITE). Read
// from the disk, never fetched. Refuses a folder that isn't one of the apps, or whose suite names another owner.
export async function loadSuites(folders: string[]): Promise<HandoverSuite[]> {
  const out: HandoverSuite[] = [];
  for (const f of folders) {
    const dir = resolve(f);
    const owner = appOwnerOfPackage(packageNameOf(dir));
    if (!owner) throw new Error(`handover refused, nothing written: ${f} is not one of the apps' folders (no package.json naming palimpath or vehiclecomparo)`);
    const file = join(dir, 'scripts', 'snapshot-probes.ts');
    if (!existsSync(file)) throw new Error(`handover refused, nothing written: ${f} has no scripts/snapshot-probes.ts (its probes)`);
    const suite = (await import(pathToFileURL(file).href)).HANDOVER_SUITE as HandoverSuite | undefined;
    if (!suite) throw new Error(`handover refused, nothing written: ${f}'s scripts/snapshot-probes.ts exports no HANDOVER_SUITE (that app's foundation 0.6.0 upgrade adds it)`);
    if (suite.owner !== owner) throw new Error(`handover refused, nothing written: ${f} is ${owner}'s folder, but its probes say they are ${suite.owner}'s`);
    out.push(suite);
  }
  return out;
}

const runGit = (args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

export interface CommandOptions {
  suites?: HandoverSuite[];           // handover: the apps' probes (the foundation's are added)
  snapshotFn?: SnapshotFn;            // tests replace the real snapshot
  cwdPackage?: string;                // fingerprint: the package name of the folder it runs in
  git?: (args: string[]) => string;   // fingerprint: tests replace git
  notes?: string[];                   // filled with what the command checked, to show after it commits
}

async function statementsFor(args: RolesArgs, db: pg.Client, o: CommandOptions): Promise<{ sql: string[]; params?: unknown[][]; secret?: string }> {
  switch (args.command) {
    // The app list: foundation.apps once 0007 is applied (so a fourth app is handled like the first three), else the code
    // map (live, until 0007 is applied). Read inside the command's own transaction, so the plan and the data agree.
    case 'setup': {
      // Before anything else: setup makes the two sign-in functions, and every app asks them who is there.
      const changed = await changedSignInFunctions(db);
      if (changed.length && !args.changeSignInRule) throw new Error(signInRuleStop(changed, VERSION));
      if (changed.length) o.notes?.push(`the sign-in functions were replaced by this folder's (${VERSION}): ${changed.join(', ')}`);
      const { map, source } = await loadOwnership(db);
      return { sql: setupSql(map, { standardBridges: source === 'table' }) };
    }
    case 'handover': {
      const { map } = await loadOwnership(db);
      // The offline check (before connecting) saw only the code's apps: the table may name more.
      const missing = suitesProblem(map, o.suites ?? []);
      if (missing) throw new Error(`handover refused, nothing written: ${missing}`);
      // Inside the transaction, before the real statements: the trial handovers and their before-and-after probes.
      const lines = await verifyHandover(db, { map, suites: o.suites ?? [], showValues: args.scratch, snapshotFn: o.snapshotFn });
      o.notes?.push(...lines);
      return { sql: handoverSql(map) };
    }
    case 'undo': return { sql: undoSql((await loadOwnership(db)).map) };
    case 'new-password': {
      const secret = randomBytes(32).toString('hex');
      return { sql: [passwordSql(args.role, secret, ownersOf((await loadOwnership(db)).map))], secret };
    }
    case 'fingerprint': {
      const wrongFolder = fingerprintFolderProblem(args.owner, o.cwdPackage);
      if (wrongFolder) throw new Error(wrongFolder);
      const drift = gitDriftProblem(dirOf(args.owner), o.git ?? runGit);
      if (drift) throw new Error(drift);
      const { map } = await loadOwnership(db);
      const ledger = map.ledgers[args.owner];
      if (!ledger) throw new Error(`${args.owner} is not one of the apps (${ownersOf(map).join(', ')})`);
      // After the handover the ledger is the owner's (master no longer has rights on it): act as the owner.
      const owner = (await db.query(LEDGER_OWNER_SQL, ledger.split('.'))).rows[0]?.o as string | undefined;
      if (!owner) throw new Error(`${ledger} doesn't exist: run db:roles setup first`);
      const asOwner = owner === `${args.owner}_owner` ? [`set local role ${args.owner}_owner`] : [];
      for (const s of asOwner) await db.query(s);
      const rows = (await db.query(`select filename, fingerprint from ${ledger}`)).rows as { filename: string; fingerprint: string | null }[];
      const plan = fingerprintRows(dirOf(args.owner), rows);
      if ('refuse' in plan) throw new Error(plan.refuse);
      const update = `update ${ledger} set fingerprint = $2 where filename = $1 and fingerprint is null`;
      return { sql: plan.rows.map(() => update), params: plan.rows.map((r) => [r.filename, r.sha256]) };
    }
  }
}

// The one door every db:roles command goes through: its statements are planned and then run by
// runAsOneTransaction, so each command applies completely or not at all (design Review Focus 5). Exported so
// a test can prove that no command bypasses it.
export async function runRolesCommand(args: RolesArgs, db: pg.Client, o: CommandOptions = {}): Promise<{ done: number; secret?: string }> {
  return runAsOneTransaction(db, () => statementsFor(args, db, o), {
    rollbackAtEnd: args.scratch,
    // On scratch too, so the rehearsal runs what live runs (final review M1).
    lockTimeout: LIVE_LOCK_TIMEOUT,
    // One picture of other people's data from the check's "before" to its "after" (final re-review N2).
    isolation: ROLES_ISOLATION,
    // Never repeat a password statement: its text holds the verifier.
    describe: (i, sql) => (args.command === 'new-password' ? 'the password statement' : `statement ${i + 1} (${sql.split('\n')[0].slice(0, 80)})`),
    failed: (what, e) => new Error(`${what} failed: ${describeDbError(e)}`),
  });
}

async function confirmLive(command: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`db:roles ${command} will write to the LIVE database, in one transaction. Type go to continue: `);
    return answer.trim() === 'go';
  } finally {
    rl.close();
  }
}

async function main() {
  const args = parseRolesArgs(process.argv.slice(2), { anyApp: true });
  if ('problem' in args) { console.error(`❌ ${args.problem}`); process.exitCode = 1; return; }

  // Everything that can be refused without the database is refused before connecting (and before asking go).
  const opts: CommandOptions = { notes: [], cwdPackage: packageNameOf('.') };
  if (args.command === 'fingerprint') {
    const wrongFolder = fingerprintFolderProblem(args.owner, opts.cwdPackage);
    if (wrongFolder) { console.error(`❌ ${wrongFolder}`); process.exitCode = 1; return; }
  }
  if (args.command === 'handover') {
    try { opts.suites = await loadSuites(args.apps); } catch (e) { console.error(`❌ ${(e as Error).message}`); process.exitCode = 1; return; }
    const missing = suitesProblem(OWNERSHIP, opts.suites);
    if (missing) { console.error(`❌ handover refused, nothing written: ${missing}`); process.exitCode = 1; return; }
  }

  let db: pg.Client;
  let masterUrl: string | undefined;
  if (args.scratch) {
    db = await openScratch({ liveUrl: optionalEnv('SUPABASE_DB_URL') });
  } else {
    masterUrl = envValue('SUPABASE_DB_URL');
    const problem = liveTargetProblem(masterUrl, envValue('NEXT_PUBLIC_SUPABASE_URL'));
    if (problem) { console.error(`❌ nothing written: ${problem}`); process.exitCode = 1; return; }
    const noKeyboard = confirmLiveProblem({ stdinIsTTY: process.stdin.isTTY });
    if (noKeyboard) { console.error(`❌ ${noKeyboard}`); process.exitCode = 1; return; }
    if (args.command === 'new-password') {
      const notHere = newPasswordProblem({ scratch: false, isTTY: process.stdout.isTTY });
      if (notHere) { console.error(`❌ ${notHere}`); process.exitCode = 1; return; }
    }
    db = await connectTo(masterUrl);
  }

  try {
    // Before anything else, and before asking: only on Supabase (design §5.8).
    const notSupabase = await onSupabaseProblem(db);
    if (notSupabase) throw new Error(`nothing written: ${notSupabase}`);
    if (!args.scratch && !(await confirmLive(args.command))) { console.log('Nothing written (go was not typed).'); return; }
    if (args.command === 'handover') console.log('Checking first: every probe of the foundation and both apps, before and after a trial handover (about a minute and a half; three times, for about 25 to 30 seconds, signed-in visitors of both sites wait; between those, only brief locks)...');
    const { done, secret } = await runRolesCommand(args, db, opts);
    for (const n of opts.notes ?? []) console.log(`   ✅ ${n}`);
    if (args.scratch) {
      console.log(`✅ rehearsed on scratch: ${args.command}, ${done} statement(s) ran, then all rolled back (scratch is unchanged).`);
      if (secret) console.log('   (a rehearsal password was set and rolled back: nothing to paste)');
      return;
    }
    console.log(`✅ ${args.command}: ${done} statement(s), committed.`);
    if (secret && args.command === 'new-password' && newPasswordProblem({ scratch: false, isTTY: process.stdout.isTTY }) === null) {
      console.log(`\nPaste this line into the app's .env.local (it is shown only this once; never on Vercel or GitHub):\n`);
      console.log(`${variableFor(args.role)}=${deployAddress(masterUrl!, args.role, secret)}\n`);
    }
  } finally {
    await db.end();
  }
}

// Run only when started as the command, not when a test imports runRolesCommand.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().catch((e) => {
    const said = describeDbError(e);
    console.error(`❌ ${said}`);
    // A lock timeout (final review M1): something else was using those tables for more than 5 seconds.
    if (/lock timeout/i.test(said)) console.error('   Nothing was written: something else was busy with those tables. Wait a minute, then run the same command again.');
    process.exitCode = 1;
  });
}
