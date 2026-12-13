// The deferred minors from the reviews of steps 1 and 2a (foundation 0.2.2), each pinned by a test.
// Strings that the release check itself would flag are assembled at run time, so this file stays clean.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { appCodeFiles } from '../src/checks/files.ts';
import { checkFoundationInstall, checkNothingPersonal } from '../src/checks/index.ts';

function folder(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'tf-'));
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), body);
  }
  return root;
}
function personal(files: Record<string, string>) {
  const root = folder(files);
  try { return checkNothingPersonal(root, Object.keys(files).filter((f) => f !== '.private-words')); } finally { rmSync(root, { recursive: true }); }
}
const wordHit = (r: { lines: string[] }) => r.lines.some((l) => l.startsWith('❌') && /private word/.test(l));
const secretHit = (r: { lines: string[] }) => r.lines.some((l) => l.startsWith('❌') && /keys or sign-in tokens/.test(l));

// ── 1. The private-words matcher ──────────────────────────────────────────────────────────────────────
test('private words: a word starting or ending with a non-ASCII letter is still found', () => {
  assert.ok(wordHit(personal({ '.private-words': 'Zoë\n', 'a.md': 'thanks, Zoë!' })));
  assert.ok(wordHit(personal({ '.private-words': 'Émile\n', 'a.md': 'met Émile today' })));
});
test('private words: never matches inside a longer word, accented or not', () => {
  assert.ok(!wordHit(personal({ '.private-words': 'Zoë\n', 'a.md': 'Zoëlle is someone else' })));
  assert.ok(!wordHit(personal({ '.private-words': 'Ann\n', 'a.md': 'Annéa and Hannah' })));
});
test('private words: a line starting with # is a note, not a word', () => {
  const r = personal({ '.private-words': '# friends\nzorblax\n', 'a.md': 'see the # friends section' });
  assert.ok(!wordHit(r), r.lines.join('\n'));
  assert.ok(r.lines.some((l) => /1 on the list/.test(l)), r.lines.join('\n'));
});
test('secrets: Anthropic and GitHub keys are caught', () => {
  for (const key of ['sk-' + 'ant-api03-abcdefghijklmnop', 'gh' + 'p_' + 'a'.repeat(36), 'github' + '_pat_' + '11ABCDEFG0123456789_abcdef'])
    assert.ok(secretHit(personal({ '.private-words': 'zorblax\n', 'a.ts': `const k = '${key}';` })), key.slice(0, 6));
});

// ── 2. The install check ──────────────────────────────────────────────────────────────────────────────
const PIN = 'github:tetsupandoblox/tekkster-foundation#v0.1.0';
const lock = (version: string) => JSON.stringify({ packages: {
  '': { dependencies: { 'tekkster-foundation': PIN } },
  'node_modules/tekkster-foundation': { version, resolved: 'git+ssh://git' + '@' + 'github.com/tetsupandoblox/tekkster-foundation.git#' + 'a'.repeat(40) },
} });
const app: Record<string, string> = {
  'package.json': JSON.stringify({ dependencies: { 'tekkster-foundation': PIN } }),
  'package-lock.json': lock('0.1.0'),
  'node_modules/tekkster-foundation/package.json': JSON.stringify({ version: '0.1.0' }),
  'next.config.ts': "const c = { transpilePackages: ['tekkster-foundation'] }; export default c;",
};
test('install: the lockfile (what Vercel builds from) must hold the pinned version too', () => {
  assert.ok(checkFoundationInstall(folder(app)).ok);
  const r = checkFoundationInstall(folder({ ...app, 'package-lock.json': lock('0.0.9') }));
  assert.ok(!r.ok);
  assert.equal(r.lines.filter((l) => l.startsWith('❌')).length, 1, r.lines.join('\n'));
  assert.ok(r.lines.some((l) => l.startsWith('❌') && /lockfile/.test(l)), r.lines.join('\n'));
});
test('install: a missing lockfile is a ❌', () => {
  const { 'package-lock.json': _, ...noLock } = app;
  assert.ok(!checkFoundationInstall(folder(noLock)).ok);
});
test('app files: data, public and assets are skipped only at the app root', () => {
  const root = folder({ 'data/a.ts': '', 'public/b.js': '', 'assets/c.ts': '', 'lib/data/d.ts': '', 'src/assets/e.tsx': '', 'x/node_modules/f.ts': '' });
  assert.deepEqual(appCodeFiles(root).sort(), ['lib/data/d.ts', 'src/assets/e.tsx']);
});

// ── 5. Where /checks loads pg at run time ────────────────────────────────────────────────────────────────
// Until 0.6.0 nothing under src/checks loaded pg. Since then two check files reach it through src/db/connect.ts:
// snapshot.ts (addMadeUpSignIn, via src/db/scratch.ts) and foundation-read.ts (describeDbError), and every file that
// imports one of those. That is fine: pg is a peer dependency, so every app that installs the foundation has it.
// The guard: the set of check files that load pg is exactly this list, only connect.ts loads pg itself, and pg stays
// a peer dependency. A new path to pg turns this red until someone looks and updates the list on purpose.
const LOADS_PG = ['access-integrity.ts', 'declaration.ts', 'foundation-read.ts', 'index.ts', 'snapshot.ts'];
// Every run-time import: "import … from", "export … from" and a bare side-effect "import '…'", in either quote style.
// "import type" and "export type" load nothing, so they are skipped.
function runtimeImports(file: string): string[] {
  const src = readFileSync(file, 'utf8');
  const from = [...src.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+(['"])([^'"]+)\1/gm)].map((m) => m[2]);
  const bare = [...src.matchAll(/^import\s+(['"])([^'"]+)\1/gm)].map((m) => m[2]);
  return [...from, ...bare];
}
const isPg = (spec: string) => spec === 'pg' || spec.startsWith('pg/');
// Every module a file loads at run time (relative imports followed, .ts added), and which of them import pg by name.
function pgLoaders(start: string, seen = new Set<string>()): string[] {
  if (seen.has(start)) return [];
  seen.add(start);
  const found: string[] = [];
  for (const spec of runtimeImports(start)) {
    if (isPg(spec)) found.push(start);
    else if (spec.startsWith('.')) {
      const next = join(dirname(start), spec).replace(/(\.ts)?$/, '.ts');
      found.push(...pgLoaders(next, seen));
    }
  }
  return found;
}
test('checks: only the listed check files load pg at run time, and only through src/db/connect.ts', () => {
  const files = readdirSync('src/checks').filter((f) => f.endsWith('.ts')).sort();
  assert.ok(files.length >= 16, `read ${files.length} check files`);
  const loading = files.filter((f) => pgLoaders(join('src/checks', f)).length > 0);
  assert.deepEqual(loading, LOADS_PG);
  const loaders = new Set(files.flatMap((f) => pgLoaders(join('src/checks', f))));
  assert.deepEqual([...loaders], [join('src/db', 'connect.ts')], 'pg is imported by name only in src/db/connect.ts');
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.ok(pkg.peerDependencies?.pg, 'pg stays a peer dependency, so every app that uses /checks has it');
});

// ── 8. The scratch guard's project-ID rule never goes silently off ─────────────────────────────────────
test('scratch: an address whose project the guard cannot read is refused when a live address is given', async () => {
  const { scratchProjectProblem } = await import('../src/db/scratch.ts');
  const at = '@';
  const pooler = (ref: string) => `postgresql://postgres.${ref}:pw${at}aws-0-us-west-1.pooler.supabase.com:5432/postgres`;
  assert.equal(scratchProjectProblem(pooler('scratchref1'), 'https://liveref2.supabase.co'), null);
  assert.equal(scratchProjectProblem(pooler('scratchref1'), undefined), null); // no live address to compare: the contents rule alone
  assert.match(scratchProjectProblem('postgresql://somewhere-else/db', 'https://liveref2.supabase.co') ?? '', /can't tell/);
  assert.match(scratchProjectProblem(pooler('scratchref1'), 'not an address') ?? '', /can't tell/);
});

// ── 9. Versions with a pre-release part ────────────────────────────────────────────────────────────────
test('versions: pre-releases come before their release, and compare sensibly', async () => {
  const { newerVersion } = await import('../src/version.ts');
  assert.equal(newerVersion('0.3.0', '0.3.0-rc.1'), true);
  assert.equal(newerVersion('0.3.0-rc.1', '0.3.0'), false);
  assert.equal(newerVersion('0.3.0-rc.1', '0.2.9'), true);
  assert.equal(newerVersion('0.3.0-rc.2', '0.3.0-rc.1'), true);
  assert.equal(newerVersion('0.3.0-rc.10', '0.3.0-rc.9'), true);
  assert.equal(newerVersion('0.3.0-rc.1', '0.3.0-rc.1'), false);
  assert.equal(newerVersion('0.10.0', '0.9.3'), true);
  assert.equal(newerVersion('1.0.0', '0.99.99'), true);
});

// ── 10. A major-version mismatch says which upgrade to run ─────────────────────────────────────────────
const fakeDb = (installed: string) => ({ query: async (sql: string) => ({ rows: [/to_regclass/.test(sql) ? { ok: true } : { version: installed }] }) });
test('version check: a database on a newer major version says to upgrade the app', async () => {
  const { checkFoundationDatabase } = await import('../src/checks/database.ts');
  const r = await checkFoundationDatabase(fakeDb('1.0.0') as never, '0.2.2');
  assert.ok(!r.ok);
  assert.ok(r.lines.some((l) => l.startsWith('❌') && /upgrade this app's tekkster-foundation/.test(l)), r.lines.join('\n'));
});
test('version check: an app on a newer major version says to run db:foundation', async () => {
  const { checkFoundationDatabase } = await import('../src/checks/database.ts');
  const r = await checkFoundationDatabase(fakeDb('0.2.2') as never, '1.0.0');
  assert.ok(!r.ok);
  assert.ok(r.lines.some((l) => l.startsWith('❌') && /major.*npm run db:foundation/.test(l)), r.lines.join('\n'));
});
