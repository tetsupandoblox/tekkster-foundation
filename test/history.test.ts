// The release check reads the WHOLE history, not just today's files: a name or address that was committed
// and later deleted is still public. Each test builds a throwaway git repository. Strings the release check
// itself would flag are assembled at runtime, so this file stays clean.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { checkPublicHistory } from '../src/checks/index.ts';

const noreply = 'someone' + '@' + 'users.noreply.github.com';
const leakEmail = 'jane.doe' + '@' + 'mail.test';
const key = 'sb_' + 'secret_' + 'abc123';
const word = 'Zorblax'; // a stand-in private word

type Commit = { files: Record<string, string>; name?: string; email?: string; message?: string };
function repo(commits: Commit[], accepted?: (hashes: string[]) => string): string {
  const root = mkdtempSync(join(tmpdir(), 'tfh-'));
  const git = (...a: string[]) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q');
  writeFileSync(join(root, '.private-words'), word + '\n');
  const hashes: string[] = [];
  for (const c of commits) {
    for (const [f, body] of Object.entries(c.files)) writeFileSync(join(root, f), body);
    git('add', '-A', '--', ...Object.keys(c.files));
    git('-c', `user.name=${c.name ?? 'tekkster'}`, '-c', `user.email=${c.email ?? noreply}`, 'commit', '-q', '-m', c.message ?? 'x');
    hashes.push(git('rev-parse', 'HEAD'));
  }
  if (accepted) writeFileSync(join(root, '.history-accepted'), accepted(hashes));
  return root;
}
const run = (root: string) => { try { return checkPublicHistory(root); } finally { rmSync(root, { recursive: true, force: true }); } };
const fails = (r: ReturnType<typeof checkPublicHistory>) => r.lines.filter((l) => l.startsWith('❌'));

test('history: a clean history passes, with positive counts', () => {
  const r = run(repo([{ files: { 'a.md': 'hello' } }, { files: { 'a.md': 'hello again' } }]));
  assert.equal(r.ok, true, r.lines.join('\n'));
  assert.match(r.lines[0], /2 commits scanned/);
});

test('history: an email committed and later deleted is still caught', () => {
  const r = run(repo([{ files: { 'a.md': `mail ${leakEmail}` } }, { files: { 'a.md': 'gone' } }]));
  assert.equal(fails(r).length, 1, r.lines.join('\n'));
  assert.ok(!r.lines.join('\n').includes(leakEmail), 'the address itself is never printed');
});

test('history: a key committed and later deleted is still caught', () => {
  const r = run(repo([{ files: { 'a.md': key } }, { files: { 'a.md': 'gone' } }]));
  assert.equal(fails(r).length, 1, r.lines.join('\n'));
  assert.ok(!r.lines.join('\n').includes(key));
});

test('history: a commit signed with a personal email is caught', () => {
  const r = run(repo([{ files: { 'a.md': 'hi' }, email: leakEmail }]));
  assert.equal(fails(r).length, 1, r.lines.join('\n'));
  assert.ok(!r.lines.join('\n').includes(leakEmail));
});

test('history: a private word as the author name, or in a deleted line, is caught', () => {
  const r = run(repo([{ files: { 'a.md': `by ${word}` } }, { files: { 'a.md': 'gone' }, name: word }]));
  assert.equal(fails(r).length, 1, r.lines.join('\n'));
  assert.ok(!r.lines.join('\n').includes(word));
});

test('history: private-word hits in commits listed in .history-accepted pass, and are counted', () => {
  const r = run(repo([{ files: { 'a.md': `by ${word}` }, name: word }, { files: { 'a.md': 'gone' } }],
    (h) => `# accepted 2026-11-26\n${h[0].slice(0, 7)}  first name in a comment and as author\n`));
  assert.equal(r.ok, true, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /1 accepted commit/);
});

test('history: .history-accepted never excuses a key or an email', () => {
  const r = run(repo([{ files: { 'a.md': `${key} ${leakEmail}` } }], (h) => `${h[0]}  oops\n`));
  assert.equal(fails(r).length, 2, r.lines.join('\n'));
});

test('history: a private word in a commit MESSAGE is caught', () => {
  const r = run(repo([{ files: { 'a.md': 'hi' }, message: `notes from ${word}` }]));
  assert.equal(fails(r).length, 1, r.lines.join('\n'));
  assert.ok(!r.lines.join('\n').includes(word));
});

test('history: a personal email or a key in a commit MESSAGE is caught', () => {
  const r = run(repo([{ files: { 'a.md': 'hi' }, message: `ask ${leakEmail}` }, { files: { 'b.md': 'x' }, message: `oops ${key}` }]));
  assert.equal(fails(r).length, 2, r.lines.join('\n'));
  assert.ok(!r.lines.join('\n').includes(leakEmail) && !r.lines.join('\n').includes(key));
});

test('history: a no-reply co-author line in a message is fine', () => {
  const r = run(repo([{ files: { 'a.md': 'hi' }, message: 'feat: x\n\nCo-Authored-By: Claude <' + 'noreply' + '@' + 'anthropic.com>' }]));
  assert.equal(r.ok, true, r.lines.join('\n'));
});

test('history: the named role address passes in a file and a message; another on its domain is caught, and it never signs a commit', () => {
  const at = '@' + 'tekkster.works';
  const ok = run(repo([{ files: { 'a.md': 'mail notices' + at }, message: 'ask Notices' + at }]));
  assert.equal(ok.ok, true, ok.lines.join('\n'));
  const other = run(repo([{ files: { 'a.md': 'mail someone' + at } }, { files: { 'a.md': 'mail xnotices' + at } }]));
  assert.equal(fails(other).length, 1, other.lines.join('\n'));
  assert.match(fails(other)[0], /in commits /);
  const signed = run(repo([{ files: { 'a.md': 'hi' }, email: 'notices' + at }]));
  assert.equal(fails(signed).length, 1, signed.lines.join('\n'));
});
