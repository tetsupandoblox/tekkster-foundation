// The sunset-register check (src/checks/sunset.ts) on temp folders, plus the real repo, plus the Supabase-only guard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { checkSunsetRegister, checkSupabaseSweep, parseRegister, SWEEP_ALLOW, tagsIn } from '../src/checks/sunset.ts';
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

test('tags in tests or docs are not counted; only src/, db/, scripts/, ostiarch/app/ and ostiarch/lib/', () => {
  const r = checkSunsetRegister(repo({ 'test/t.ts': tag('leaving-supabase'), 'docs/other.md': tag('leaving-supabase'), 'docs/sunset-register.md': register(['One', ['test/t.ts']]) }));
  assert.equal(r.ok, false);
});

test('a tag under ostiarch/app or ostiarch/lib counts: red with no entry, green once the register names it', () => {
  for (const f of ['ostiarch/app/api/x/route.ts', 'ostiarch/app/page.tsx', 'ostiarch/lib/x.ts']) {
    const files = { 'src/a.ts': tag('leaving-supabase'), [f]: tag('moving-house') };
    const entries = register(['One', ['src/a.ts']]);
    const bare = checkSunsetRegister(repo({ ...files, 'docs/sunset-register.md': entries }));
    assert.equal(bare.ok, false, f);
    assert.ok(lines(bare).includes(`missing: ${f}`), lines(bare));
    const named = checkSunsetRegister(repo({ ...files, 'docs/sunset-register.md': `${entries}\n## Condition: moving-house\n\n### 1. X\n\n**Foundation files:** \`${f}\`\n` }));
    assert.equal(named.ok, true, lines(named));
  }
});

test('nothing else under ostiarch/ is read for tags: not node_modules, .next, or its other folders', () => {
  const t = tag('moving-house');
  const root = repo({ 'src/a.ts': tag('leaving-supabase'), 'ostiarch/node_modules/x/i.ts': t, 'ostiarch/app/node_modules/x/i.ts': t, 'ostiarch/.next/i.js': t, 'ostiarch/app/.next/i.js': t, 'ostiarch/scripts/i.ts': t });
  assert.deepEqual([...tagsIn(root).keys()], ['leaving-supabase']);
});

test('the real repo: green', () => {
  const r = checkSunsetRegister('.');
  assert.equal(r.ok, true, lines(r));
  assert.match(lines(r), /entry for supabase-paid .*\(1\/1\)/, 'the free plan\'s one entry (the daily keep-awake job, 0.8.2)');
  assert.match(lines(r), /entry for leaving-supabase .*\(10\/10\)/, 'all ten entries seen (entry 9, the extensions line, added 10 Dec 2026; entry 10, the declare check, added 11 Dec 2026)');
});

// Spots found by reading the code for Supabase's names (auth.*, anon/authenticated, request.jwt.claims,
// supabase_auth_admin, the sb- cookie, the @supabase/ssr ban, the CA file): each must be tagged AND named under
// the entry that explains it. Guards against the inventory drifting from the code, not just the tags from the register.
const KNOWN_SPOTS: [string, number][] = [
  ['scripts/scratch-roles.ts', 6], ['scripts/scratch-roles.ts', 7], ['scripts/scratch-snapshot.ts', 5], ['scripts/scratch-snapshot.ts', 6],
  ['scripts/scratch-snapshot.ts', 7], ['scripts/test-scratch.ts', 5], ['scripts/test-scratch.ts', 6],
  ['src/checks/install.ts', 1], ['src/cookie.ts', 1], ['src/db/index.ts', 2], ['src/db/connect.ts', 2],
];
test('the real repo: the scratch scripts, the install check, the cookie name and the CA export are tagged and named', () => {
  const tags = tagsIn('.').get('leaving-supabase') ?? new Set<string>();
  const entries = parseRegister(readFileSync('docs/sunset-register.md', 'utf8')).get('leaving-supabase') ?? [];
  for (const [file, n] of KNOWN_SPOTS) {
    assert.ok(tags.has(file), `${file} holds a tag`);
    const entry = entries.find((e) => e.title.startsWith(`${n}.`));
    assert.ok(entry?.files.includes(file), `${file} is named under entry ${n}`);
  }
});

test('migration 0006 keeps its tag for good, and the check stays green with only that tag left', () => {
  assert.ok((tagsIn('.').get('leaving-supabase') ?? new Set()).has('db/migrations/0006_signin_chokepoints_and_bridges.sql'));
  const root = repo({
    'db/migrations/0006_x.sql': `-- ${tag('leaving-supabase').slice(3)}\nselect 1;`,
    'docs/sunset-register.md': '## Condition: leaving-supabase\n\n### 1. Only the permanent record\n\n**Foundation files:** `db/migrations/0006_x.sql`\n',
  });
  assert.equal(checkSunsetRegister(root).ok, true, lines(checkSunsetRegister(root)));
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

// ---- the sweep ----
const T = tag('leaving-supabase');
test('sweep: an untagged hit is red, naming file, line and pattern', () => {
  const r = checkSupabaseSweep(repo({ 'src/a.ts': `${T}\ngrant x to anon;\n`, 'src/b.ts': 'const a = 1;\nconst b = "service_role";\n' }), []);
  assert.equal(r.ok, false);
  assert.match(lines(r), /untagged: src\/b\.ts:2 \(service_role\)/);
  assert.doesNotMatch(lines(r), /untagged: .*src\/a\.ts/);
});
test('sweep: every pattern in the brief hits', () => {
  const words = ['select auth.users', 'authenticated', 'anon', 'service_role', 'request.jwt.claims', 'supabase_auth_admin', 'hook_before_user_created',
    '`${role}.${suffix}`', 'postgres.<ref>', 'db/supabase-ca.crt'];
  for (const w of words) {
    const r = checkSupabaseSweep(repo({ 'src/b.ts': `x ${w} y\n` }), []);
    assert.equal(r.ok, false, `${w} should hit`);
  }
});
test('sweep: a tagged file is green', () => {
  const r = checkSupabaseSweep(repo({ 'src/a.ts': `${T}\ngrant x to anon;\n` }), []);
  assert.equal(r.ok, true, lines(r));
});
test('sweep: an allow-listed file is green', () => {
  const r = checkSupabaseSweep(repo({ 'db/migrations/0001_x.sql': 'grant x to anon;\n' }), [{ file: 'db/migrations/0001_x.sql', reason: 'fingerprinted migration; listed in register entry 6' }]);
  assert.equal(r.ok, true, lines(r));
});
test('sweep: a stale allow-list entry (no hit left) is red', () => {
  const r = checkSupabaseSweep(repo({ 'src/a.ts': `${T}\nanon\n`, 'src/clean.ts': 'export {};\n' }), [{ file: 'src/clean.ts', reason: 'was once needed' }]);
  assert.equal(r.ok, false);
  assert.match(lines(r), /stale: src\/clean\.ts/);
});
test('sweep: an allow-list entry without a reason is red', () => {
  const r = checkSupabaseSweep(repo({ 'src/a.ts': 'anon\n' }), [{ file: 'src/a.ts', reason: ' ' }]);
  assert.equal(r.ok, false);
  assert.match(lines(r), /gives a reason/);
});
test('sweep: zero hits overall is red (a check that saw nothing)', () => {
  const r = checkSupabaseSweep(repo({ 'src/a.ts': 'export {};\n' }), []);
  assert.equal(r.ok, false);
  assert.match(lines(r), /❌ the sweep found/);
});
test('sweep: anonymous, authenticate(), authenticated_at, author. and oauth.x do not hit', () => {
  const r = checkSupabaseSweep(repo({ 'src/a.ts': 'const anonymous = 1; authenticate(); const authenticated_at = 2; author.name; oauth.token; anonymize(); myauth.x;\n' }), []);
  assert.match(lines(r), /❌ the sweep found/, 'no hit at all');
  assert.match(lines(r), /0 hit line/);
});
test('sweep: tests and docs are not scanned', () => {
  const r = checkSupabaseSweep(repo({ 'src/a.ts': `${T}\nanon\n`, 'test/t.ts': 'anon\n', 'docs/x.md': 'service_role\n' }), []);
  assert.equal(r.ok, true, lines(r));
});
test('sweep: ostiarch/ is not scanned, though its tags are', () => {
  const r = checkSupabaseSweep(repo({ 'src/a.ts': `${T}\nanon\n`, 'ostiarch/app/page.tsx': 'anon\n', 'ostiarch/lib/x.ts': 'service_role\n' }), []);
  assert.equal(r.ok, true, lines(r));
  assert.match(lines(r), /in 1 of 1 scanned files/);
});
test('sweep: the real repo is green, with a reason on every allow-list entry', () => {
  const r = checkSupabaseSweep('.');
  assert.equal(r.ok, true, lines(r));
  assert.ok(SWEEP_ALLOW.length > 0 && SWEEP_ALLOW.every((a) => a.reason.length > 10));
});

// ---- the sweep, round 3 ----
test('sweep r3: quoted and spaced schema names hit; oauth., author., myauth. still do not', () => {
  for (const w of ['"auth"."users"', '"auth".users', 'auth . users', 'AUTH . "identities"', 'auth."users"', '"auth" . "users"']) {
    const r = checkSupabaseSweep(repo({ 'src/b.ts': `select * from ${w};\n` }), []);
    assert.equal(r.ok, false, `${w} should hit`);
    assert.match(lines(r), /untagged: src\/b\.ts:1/, w);
  }
  const clean = checkSupabaseSweep(repo({ 'src/a.ts': 'oauth.token; author.name; myauth.x; "oauth"."x"; the auth. Then more\n' }), []);
  assert.match(lines(clean), /0 hit line/);
});
test('sweep r3: Supabase hostnames hit', () => {
  for (const w of ['https://abc.supabase.co/x', 'aws-0-x.pooler.supabase.com', 'supabase.com', 'SUPABASE.CO']) {
    const r = checkSupabaseSweep(repo({ 'src/b.ts': `const u = "${w}";\n` }), []);
    assert.equal(r.ok, false, `${w} should hit`);
    assert.match(lines(r), /supabase host/);
  }
  const clean = checkSupabaseSweep(repo({ 'src/a.ts': 'supabase.auth.getClaims; notsupabase.co; supabase.company\n' }), []);
  assert.match(clean.lines.join('\n'), /untagged: src\/a\.ts:1 \(auth\./, 'only the auth. hit, no host hit');
  assert.doesNotMatch(lines(clean), /supabase host/);
});
test('sweep r3: every untagged hit is named, not only the first', () => {
  const r = checkSupabaseSweep(repo({ 'src/a.ts': 'const a = 1;\ngrant x to anon;\nconst b = 2;\nconst k = "service_role";\nselect auth.users;\n' }), []);
  assert.equal(r.ok, false);
  const out = lines(r);
  assert.match(out, /src\/a\.ts:2 \(anon\)/);
  assert.match(out, /src\/a\.ts:4 \(service_role\)/);
  assert.match(out, /src\/a\.ts:5 \(auth\./);
});
test('sweep r3: a Supabase spot added to the sweep\'s own file (a copy) is red', () => {
  const root = mkdtempSync(join(tmpdir(), 'tf-sunset-copy-'));
  for (const d of ['src', 'db', 'scripts']) cpSync(d, join(root, d), { recursive: true });
  assert.equal(checkSupabaseSweep(root).ok, true, 'the untouched copy is green');
  const f = join(root, 'src/checks/sunset.ts');
  writeFileSync(f, readFileSync(f, 'utf8') + '\nconst sneaky = "grant select to anon";\n');
  const r = checkSupabaseSweep(root);
  assert.equal(r.ok, false, lines(r));
  assert.match(lines(r), /untagged: .*src\/checks\/sunset\.ts:\d+ \(anon\)/);
});
test('sweep r3: stripping the tag from a real hit file (a copy of the real repo) is red, naming it', () => {
  const root = mkdtempSync(join(tmpdir(), 'tf-sunset-real-'));
  for (const d of ['src', 'db', 'scripts']) cpSync(d, join(root, d), { recursive: true });
  const f = join(root, 'src/db/fence.ts');
  const before = readFileSync(f, 'utf8');
  assert.match(before, /SUNSET\(leaving-supabase\)/, 'fence.ts holds a tag to strip');
  writeFileSync(f, before.replaceAll('SUNSET(leaving-supabase)', 'SUNSET-STRIPPED'));
  const r = checkSupabaseSweep(root);
  assert.equal(r.ok, false, lines(r));
  assert.match(lines(r), /untagged: .*src\/db\/fence\.ts:\d+/);
});
