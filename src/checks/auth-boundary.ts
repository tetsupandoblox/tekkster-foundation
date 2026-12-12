// The "who is asking" check (Ostiarch phase 1, Task 6): an app never asks the sign-in system who is asking. Only the
// foundation does (Ostiarch design §6.7), and an app asks the foundation: can(), can_use(), my_member(), or accessFor
// and memberFor in its code. Red, naming the file, on:
//   in the app's judged migrations: any name in the auth schema (auth.uid(), auth.jwt(), auth.users, auth.identities, …)
//     or the sign-in token's claims read OR SET (request. settings: set_config, set [local] request.…), judged exactly as the gate's rule 17 judges them (whoIsAskingProblems:
//     quoted, spaced, any capitals, names inside strings; comments are not references);
//   in its code (app/, lib/, components/ and proxy.ts): auth.uid( auth.jwt( auth.role( auth.email(, the auth schema's
//     tables (auth.users, auth.identities, auth.sessions, …), supabase-js stepping into it (.schema('auth')), and the
//     (createClient's db: { schema: 'auth' }, rpc('auth.…')), and the token's claims (request.jwt.claim…), in any capitals, quoted or spaced. The supabase-js client's own sign-in calls
//     (supabase.auth.getClaims(), signOut(), …) are not the auth schema and stay green. Comments in code are read too:
//     a comment that spells one of these is reworded, so nothing hides behind a "//" inside a string.
// Not read: scripts/ (test scaffolding, which attacks auth on purpose), and a migration applied before the gate while its
// bytes still match its fingerprint (an entry with no sha256 is skipped by name). Positive count: nothing scanned is red.
// SUNSET(leaving-supabase): the auth schema is Supabase's sign-in system, and request.jwt.claims is how its API tells the database who is asking (register entries 5 and 6).
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ASK_THE_FOUNDATION, whoIsAskingProblems } from '../db/fence';
import { appCodeFiles } from './files';
import { type CheckResult, lineCollector } from './types';

const NAME = 'who is asking stays in the foundation (no app reads the sign-in system)';
const CODE_DIRS = ['app', 'lib', 'components'];
const CODE_FILES = ['proxy.ts'];
const Q = `["'\`]?`; // a part may be quoted, in SQL or a JS string
const AUTH = `(?<![\\w$])${Q}auth${Q}\\s*\\.\\s*${Q}`;
const IN_CODE: RegExp[] = [
  new RegExp(`${AUTH}(?:uid|jwt|role|email)${Q}\\s*\\(`, 'gi'),
  new RegExp(`${AUTH}(?:users|identities|sessions|refresh_tokens|one_time_tokens|flow_state|audit_log_entries|instances|schema_migrations|mfa_\\w+|sso_\\w+|saml_\\w+)\\b`, 'gi'),
  /\.schema\s*\(\s*["'`]auth["'`]\s*\)/gi,
  /\bschema\s*:\s*["'`]auth["'`]/gi, // createClient(url, key, { db: { schema: 'auth' } })
  /\brpc\s*\(\s*["'`]\s*auth\s*\./gi, // rpc('auth.uid'), with or without the paren after the name
  /request\.jwt\.claim/gi,
];
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

export function checkAuthStaysInFoundation(appRoot: string, opts: { migrationsDir: string; beforeTheGate: { file: string; sha256?: string }[] }): CheckResult {
  const c = lineCollector();
  const before = new Map(opts.beforeTheGate.map((e) => [e.file, e.sha256?.toLowerCase()]));

  // The judged migrations.
  let migrations = 0, skipped = 0;
  const shownDir = relative(appRoot, opts.migrationsDir) || opts.migrationsDir;
  if (!existsSync(opts.migrationsDir) || !statSync(opts.migrationsDir).isDirectory()) c.expect(`the migrations folder ${shownDir} is not there (the check reads the app's judged migrations from it)`, false);
  else for (const f of readdirSync(opts.migrationsDir).filter((x) => x.endsWith('.sql')).sort()) {
    const bytes = readFileSync(join(opts.migrationsDir, f));
    if (before.has(f) && (before.get(f) === undefined || before.get(f) === sha256(bytes))) { skipped++; continue; }
    migrations++;
    for (const why of whoIsAskingProblems(bytes.toString('utf8'))) c.expect(`${f}: ${why}`, false);
  }

  // The code.
  const files = [
    ...CODE_DIRS.filter((d) => existsSync(join(appRoot, d))).flatMap((d) => appCodeFiles(appRoot, join(appRoot, d))),
    ...CODE_FILES.filter((f) => existsSync(join(appRoot, f))),
  ].sort();
  for (const f of files) {
    const text = readFileSync(join(appRoot, f), 'utf8');
    const found = [...new Set(IN_CODE.flatMap((re) => [...text.matchAll(re)].map((m) => m[0].replace(/\s+/g, ' '))))];
    for (const what of found) c.expect(`${f}: names ${what} (an app never asks the sign-in system who is asking; ${ASK_THE_FOUNDATION})`, false);
  }

  const total = migrations + files.length;
  const counts = `${plural(total, 'file', 'files')} scanned (${plural(migrations, 'migration', 'migrations')}, ${plural(files.length, 'code file', 'code files')}; ${skipped} skipped as applied before the gate; scripts/ not read)`;
  const clean = c.lines.length === 0;
  c.expect(total > 0 ? (clean ? `no file asks the sign-in system who is asking: ${counts}` : counts) : `nothing to scan: no judged migration and no code in ${CODE_DIRS.join('/, ')}/ or ${CODE_FILES.join(', ')} (${counts})`, total > 0);
  return c.result(NAME);
}
