// The pure parts of the one runner every app uses (migration-safety design §5.5): which files to apply now,
// whether the applied files are still the files that were applied, whether the address is this owner's deploy
// login, and the exact statements each file's transaction runs. No database here: app-migrate.ts only carries
// these decisions out, so everything it decides is tested in test/run.test.ts.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Which migration files db:migrate applies now. One live step at a time: with more than one file waiting it
// refuses unless told the last one to apply (--until), so a step can never run the next step's change too.
// (Moved verbatim from VehicleComparo's scripts/migrate-plan.ts.)
export type MigrationPlan = { apply: string[] } | { refuse: string };

export function planMigrations(files: string[], done: Set<string>, until?: string): MigrationPlan {
  const waiting = files.filter((f) => !done.has(f));
  if (until !== undefined) {
    if (!files.includes(until)) return { refuse: `--until ${until} names no migration file (the files are named like ${files.at(-1) ?? "0001_name.sql"})` };
    return { apply: waiting.filter((f) => f <= until) };
  }
  if (waiting.length > 1) {
    return { refuse: `${waiting.length} migrations are waiting (${waiting.join(", ")}): apply one live step at a time, naming the last file to apply now: npm run db:migrate -- --until <file>` };
  }
  return { apply: waiting };
}

export const sha256OfBytes = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');
export function sha256Of(path: string): string {
  return sha256OfBytes(readFileSync(path));
}

// The migration files in a folder, in the order they apply. Only .sql files: a manifest or note is not one.
export const migrationFiles = (dir: string): string[] => readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();

// The folder read once: each migration's bytes and their fingerprint. The runner judges and runs exactly these
// bytes, so a file edited while the gate was reading can never run unjudged.
export type Snapshot = { file: string; bytes: Buffer; sha256: string }[];
export function snapshotOf(dir: string): Snapshot {
  return migrationFiles(dir).map((file) => {
    const bytes = readFileSync(join(dir, file));
    return { file, bytes, sha256: sha256OfBytes(bytes) };
  });
}

// After the gate has read the folder: is it still exactly the snapshot? Any file changed, appeared or vanished
// means the gate may have judged other bytes than the ones that would run.
export function snapshotProblems(dir: string, snapshot: Snapshot): string[] {
  const problems: string[] = [];
  const now = new Map(snapshotOf(dir).map((f) => [f.file, f.sha256]));
  const then = new Set(snapshot.map((f) => f.file));
  for (const { file, sha256 } of snapshot) {
    if (!now.has(file)) problems.push(`${file} vanished while the gate was reading the folder: run again`);
    else if (now.get(file) !== sha256) problems.push(`${file} changed while the gate was reading it (the gate may have judged other bytes): run again`);
  }
  for (const file of now.keys()) if (!then.has(file)) problems.push(`${file} appeared while the gate was reading the folder: run again`);
  return problems;
}

// Every way the ledger and the folder disagree: an applied file changed or missing, a new file sorting before
// the last applied one (it would run out of order, after files that were written assuming it didn't exist),
// or rows with no fingerprint yet (filled once by `npm run db:roles -- fingerprint <owner>`, in the handover).
export function fingerprintProblems(dir: string, ledger: { filename: string; fingerprint: string | null }[], owner?: string): string[] {
  return fingerprintProblemsIn(snapshotOf(dir), dir, ledger, owner);
}

// The same, judged on a snapshot (dir only names the folder in messages; owner names the real command to run).
export function fingerprintProblemsIn(snapshot: Snapshot, dir: string, ledger: { filename: string; fingerprint: string | null }[], owner?: string): string[] {
  const problems: string[] = [];
  const onDisk = snapshot.map((f) => f.file);
  const shaOf = new Map(snapshot.map((f) => [f.file, f.sha256]));
  const applied = new Set(ledger.map((r) => r.filename));
  const unfingerprinted: string[] = [];
  for (const { filename, fingerprint } of [...ledger].sort((a, b) => (a.filename < b.filename ? -1 : 1))) {
    if (!shaOf.has(filename)) { problems.push(`${filename} was applied but is missing from ${dir}`); continue; }
    if (fingerprint === null) { unfingerprinted.push(filename); continue; }
    if (shaOf.get(filename) !== fingerprint.toLowerCase())
      problems.push(`${filename} has changed since it was applied (its bytes no longer match the ledger's fingerprint): put it back, and make the change in a new file`);
  }
  if (unfingerprinted.length)
    problems.push(`${unfingerprinted.length} applied migration(s) not fingerprinted yet: run: npm run db:roles -- fingerprint ${owner ?? '<owner>'} (${unfingerprinted.join(', ')})`);
  const last = [...applied].sort().at(-1);
  if (last !== undefined)
    for (const f of onDisk)
      if (!applied.has(f) && f < last) problems.push(`${f} is new but was inserted before an applied migration (${last}): rename it to sort after it`);
  return problems;
}

// SUNSET(leaving-supabase): the pooler names a login <role>.<project-ref>, and the master is called postgres (register entries 3 and 4).
// The migrations log in only as this owner's deploy user. Refuses master ('postgres', the master account,
// in either Supabase spelling: 'postgres' direct, 'postgres.<project>' through the pooler), any login that
// isn't a deploy login, and another owner's deploy login. Never repeats the address, password, host or
// project suffix: only the role name, which is no secret.
export function deployAddressProblem(url: string, expectedRole: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return "the migration address isn't a database address (postgresql://…)"; }
  if (!/^postgres(?:ql)?:$/i.test(u.protocol)) return "the migration address isn't a database address (postgresql://…)";
  // pg lets ?user=… override the user before the @: only one place may name it.
  for (const key of u.searchParams.keys())
    if (key.toLowerCase() === 'user') return 'the migration address names its user in a ?user= query: name it only before the @';
  let user: string;
  try { user = decodeURIComponent(u.username); } catch { return "the migration address's user can't be read"; }
  if (!user) return 'the migration address names no user: it must be this app\'s deploy login';
  const role = user.split('.')[0].toLowerCase();
  if (role === 'postgres') return 'the migration address is the master account (postgres): use this app\'s deploy login, never the master address';
  if (!/^[a-z][a-z0-9_]*_deploy$/.test(role)) return `the migration address logs in as ${JSON.stringify(role)}, which is not a deploy login: use ${expectedRole}`;
  if (role !== expectedRole) return `the migration address is another owner's deploy login (${role}): this app's is ${expectedRole}`;
  return null;
}

// owner and ledger are interpolated into SQL (set role, insert into), so they must be plain names.
const NAME = /^[a-z][a-z0-9_]*$/;
export function appOptionsProblem(o: { owner: string; ledger: string }): string | null {
  if (!NAME.test(o.owner) || o.owner === 'postgres') return `owner must be a plain lower-case name like palimpath (got ${JSON.stringify(o.owner)})`;
  const parts = o.ledger.split('.');
  if (parts.length !== 2 || !parts.every((p) => NAME.test(p))) return `ledger must be schema.table in plain lower-case names, like palimpath_ops.applied_migrations (got ${JSON.stringify(o.ledger)})`;
  return null;
}

// The statements around each file: its own transaction, stepped into the owner with an empty search path,
// and the ledger row written as the owner (it holds insert on its ledger) before commit.
export function fileStepSql(owner: string, ledger: string) {
  const problem = appOptionsProblem({ owner, ledger });
  if (problem) throw new Error(problem);
  const enter = ['begin', `set local role ${owner}_owner`, "set local search_path = ''"];
  return {
    enter,
    // The deploy login holds no rights of its own, so even the ledger is read stepped into the owner.
    readLedger: [...enter, `select filename, fingerprint from ${ledger}`, 'commit'],
    expectedRole: `${owner}_owner`,
    // Run before and after the file: who we are, and which transaction we're in (its own id, never reused).
    check: 'select current_user as role, pg_current_xact_id()::text as tx',
    record: `insert into ${ledger} (filename, fingerprint, applied_by) values ($1, $2, $3)`,
    appliedBy: `${owner}_deploy`,
  };
}

// The gate skips a before-the-gate file while its bytes match, unjudged, so the runner may never apply one: it
// must already be in the ledger. (Otherwise one manifest line holding a new file's own fingerprint would carry
// it past the gate.)
export function beforeTheGateProblems(skipped: string[], done: Set<string>): string[] {
  return skipped.filter((f) => !done.has(f)).map((f) =>
    `${f} is listed as before the gate but never applied here: run it by hand via the master phrasebook, or remove it from the manifest`);
}

// Compares the check before the file with the check after it. A file that ends the transaction (a top-level
// "end;", which the gate can't tell from plpgsql's) lands later statements in a new one, outside the step-in:
// refuse before recording it. (What it committed stays committed; the gate refuses every other spelling.)
export function afterFileProblem(before: { role: string; tx: string }, after: { role: string; tx: string }, expectedRole: string): string | null {
  if (before.role !== expectedRole) return `couldn't step into ${expectedRole} (still ${before.role})`;
  if (after.tx !== before.tx) return "the file ended the runner's transaction (a top-level end; or commit): whatever it committed stays; fix the file";
  if (after.role !== expectedRole) return `the file changed the role (now ${after.role}, expected ${expectedRole})`;
  return null;
}

// npm run db:migrate -- --until 0017_x.sql. A bare --until reads as '' (which names no file, so it's refused).
export function untilFromArgv(argv: string[]): string | undefined {
  const at = argv.indexOf('--until');
  return at > 0 ? argv[at + 1] ?? '' : undefined;
}
