// The sunset-register check (src/checks/sunset.ts) on temp folders, plus the real repo, plus the Supabase-only guard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkSunsetRegister } from '../src/checks/sunset.ts';
import { onSupabaseProblem } from '../src/db/roles.ts';

// The tag is built in pieces here so this test file never reads as a tag itself.
const tag = (cond: string) => `// SUNSET${'('}${cond}${')'}: because of where we live`;
function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'tf-sunset-'));
  for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); }
  return root;
}
const register = (...entries: [string, string[]][]) => `# Register\n\n## Condition: leaving-supabase\n\n${entries.map(([t, fs]) => `### ${t}\n\n**Foundation files:** ${fs.map((f) => `\`${f}\``).join(', ')}\n`).join('\n')}`;
const lines = (r: { lines: string[] }) => r.lines.join('\n');

test('a tag and an entry that names its file: green', () => {
  const r = checkSunsetRegister(repo({ 'src/a.ts': tag('leaving-supabase'), 'docs/sunset-register.md': register(['One', ['src/a.ts']]) }));
  assert.equal(r.ok, true, lines(r));
});

test('a tag with no entry for its condition: red, naming the file', () => {
  const r = checkSunsetRegister(repo({ 'src/a.ts': tag('leaving-supabase'), 'src/b.ts': tag('moving-house'), 'docs/sunset-register.md': register(['One', ['src/a.ts']]) }));
  assert.equal(r.ok, false);
  assert.match(lines(r), /moving-house/);
  assert.match(lines(r), /src\/b\.ts/);
});

test('a tagged file the register does not name (under a condition it has): red, naming the file', () => {
  const r = checkSunsetRegister(repo({ 'src/a.ts': tag('leaving-supabase'), 'db/x.sql': tag('leaving-supabase').replace('//', '--'), 'docs/sunset-register.md': register(['One', ['src/a.ts']]) }));
  assert.equal(r.ok, false);
  assert.match(lines(r), /missing: db\/x\.sql/);
});

test('an entry whose files hold no tag: red, naming the entry', () => {
  const r = checkSunsetRegister(repo({ 'src/a.ts': tag('leaving-supabase'), 'src/gone.ts': 'export {};\n', 'docs/sunset-register.md': register(['One', ['src/a.ts']], ['Forgotten piece', ['src/gone.ts']]) }));
  assert.equal(r.ok, false);
  assert.match(lines(r), /Forgotten piece/);
});

test('an entry that names a file that does not hold the tag, beside one that does: red, naming the file', () => {
  const r = checkSunsetRegister(repo({ 'src/a.ts': tag('leaving-supabase'), 'src/b.ts': 'export {};\n', 'docs/sunset-register.md': register(['One', ['src/a.ts', 'src/b.ts']]) }));
  assert.equal(r.ok, false);
  assert.match(lines(r), /src\/b\.ts, which holds no/);
});

test('an entry that names no file at all: red', () => {
  const r = checkSunsetRegister(repo({ 'src/a.ts': tag('leaving-supabase'), 'docs/sunset-register.md': register(['One', ['src/a.ts']]) + '\n### Empty\n\nNo files line.\n' }));
  assert.equal(r.ok, false);
  assert.match(lines(r), /Empty" names no file/);
});

test('neither tags nor entries: red (a check that saw nothing)', () => {
  const r = checkSunsetRegister(repo({ 'src/a.ts': 'export {};\n', 'docs/sunset-register.md': '# Register\n' }));
  assert.equal(r.ok, false);
  assert.match(lines(r), /❌ at least one sunset tag/);
  assert.match(lines(r), /❌ the register has at least one entry/);
});

test('no register file at all: red', () => {
  const r = checkSunsetRegister(repo({ 'src/a.ts': tag('leaving-supabase') }));
  assert.equal(r.ok, false);
  assert.match(lines(r), /❌ the register exists/);
});

test('tags in tests or docs are not counted; only src/, db/ and scripts/', () => {
  const r = checkSunsetRegister(repo({ 'test/t.ts': tag('leaving-supabase'), 'docs/other.md': tag('leaving-supabase'), 'docs/sunset-register.md': register(['One', ['test/t.ts']]) }));
  assert.equal(r.ok, false);
});

test('the real repo: green', () => {
  const r = checkSunsetRegister('.');
  assert.equal(r.ok, true, lines(r));
  assert.match(lines(r), /\(8\/8\)/, 'all eight entries seen');
});

// ---- the Supabase-only guard ----

const NOT_SUPABASE = "This database isn't Supabase. Before going on, read docs/sunset-register.md, condition leaving-supabase: every entry there was built for Supabase and must be re-addressed.";
const stub = (row: Record<string, boolean>, seen: string[] = []) => ({ query: async (sql: string) => { seen.push(sql); return { rows: [row] }; } }) as never;

test('onSupabaseProblem: a catalog with no auth schema → exactly the register message', async () => {
  assert.equal(await onSupabaseProblem(stub({ auth_schema: false, identities: false, auth_admin: false })), NOT_SUPABASE);
});

test('onSupabaseProblem: one read-only catalog query, and null when everything is there', async () => {
  const seen: string[] = [];
  assert.equal(await onSupabaseProblem(stub({ auth_schema: true, identities: true, auth_admin: true }, seen)), null);
  assert.equal(seen.length, 1);
  assert.match(seen[0], /^\s*select\b/i);
  assert.doesNotMatch(seen[0], /\b(insert|update|delete|create|alter|drop|grant|revoke)\b/i);
});
