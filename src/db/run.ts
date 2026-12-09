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

// Every way the ledger and the folder disagree: an applied file changed or missing, a new file sorting before
// the last applied one (it would run out of order, after files that were written assuming it didn't exist),
// or rows with no fingerprint yet (filled once by db:roles --fingerprint, in the handover).
export function fingerprintProblems(dir: string, ledger: { filename: string; fingerprint: string | null }[]): string[] {
  const problems: string[] = [];
  const onDisk = migrationFiles(dir);
  const present = new Set(onDisk);
  const applied = new Set(ledger.map((r) => r.filename));
  const unfingerprinted: string[] = [];
  for (const { filename, fingerprint } of [...ledger].sort((a, b) => (a.filename < b.filename ? -1 : 1))) {
    if (!present.has(filename)) { problems.push(`${filename} was applied but is missing from ${dir}`); continue; }
    if (fingerprint === null) { unfingerprinted.push(filename); continue; }
    if (sha256Of(join(dir, filename)) !== fingerprint.toLowerCase())
      problems.push(`${filename} has changed since it was applied (its bytes no longer match the ledger's fingerprint): put it back, and make the change in a new file`);
  }
  if (unfingerprinted.length)
    problems.push(`${unfingerprinted.length} applied migration(s) not fingerprinted yet: run db:roles --fingerprint (${unfingerprinted.join(', ')})`);
  const last = [...applied].sort().at(-1);
  if (last !== undefined)
    for (const f of onDisk)
      if (!applied.has(f) && f < last) problems.push(`${f} is new but was inserted before an applied migration (${last}): rename it to sort after it`);
  return problems;
}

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
  return {
    enter: ['begin', `set local role ${owner}_owner`, "set local search_path = ''"],
    expectedRole: `${owner}_owner`,
    record: `insert into ${ledger} (filename, fingerprint, applied_by) values ($1, $2, $3)`,
    appliedBy: `${owner}_deploy`,
  };
}

// npm run db:migrate -- --until 0017_x.sql. A bare --until reads as '' (which names no file, so it's refused).
export function untilFromArgv(argv: string[]): string | undefined {
  const at = argv.indexOf('--until');
  return at > 0 ? argv[at + 1] ?? '' : undefined;
}
