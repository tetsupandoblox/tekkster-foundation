// Requests for Admin (0.8.1): the note's length rule and the tab's count. Made-up people only.
// Which characters a note may hold is the database's rule alone (request_note_problem, 0011; NOTE_CASES is checked
// against it by the scratch suite). Here only length, emptiness and trimming are judged.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { noteProblem, toDecide } from './requests.ts';
import type { RequestRow } from './ostiarch-core.ts';

test('noteProblem: no note, or only spaces, is fine (it means no note)', () => {
  assert.equal(noteProblem(''), null);
  assert.equal(noteProblem('   '), null);
  assert.equal(noteProblem('Happy to help with the map tiles'), null);
});
test('noteProblem: at most 280 characters, and the words say so', () => {
  assert.equal(noteProblem('a'.repeat(280)), null);
  assert.equal(noteProblem('a'.repeat(281)), 'A note is at most 280 characters.');
});
test('noteProblem trims plain spaces only, before counting', () => {
  assert.equal(noteProblem('  hi  '), null);
  assert.equal(noteProblem(`  ${'a'.repeat(280)}  `), null);
  // A tab is not a plain space: it stays, so it counts toward the length.
  assert.equal(noteProblem(`\t${'a'.repeat(280)}`), 'A note is at most 280 characters.');
});
test('noteProblem counts code points: 280 emoji fit, 281 do not', () => {
  assert.equal(noteProblem(String.fromCodePoint(0x1f600).repeat(280)), null);
  assert.equal(noteProblem(String.fromCodePoint(0x1f600).repeat(281)), 'A note is at most 280 characters.');
});

const src = readFileSync(new URL('./requests.ts', import.meta.url), 'utf8');
test('requests.ts has no server imports and never calls a trim', () => {
  assert.ok(!/server-only|from ['"]\.\/ostiarch['"]|supabase/.test(src), 'requests.ts imports something server-side');
  assert.ok(!/\.trim\w*\(/.test(src), 'requests.ts calls a trim');
});
test('requests.ts holds no character rule of its own: the database is the only judge of which characters a note holds', () => {
  // No character class naming code points (\u, \x or \p escapes) and no list of controls or direction marks.
  assert.ok(!/\\u|\\x|\\p\{/.test(src), 'requests.ts names code points: the character rule belongs to the database alone');
  assert.ok(!/fromCodePoint|charCodeAt|codePointAt/.test(src), 'requests.ts inspects code points');
});

const row = (id: number, i_abstained: boolean): RequestRow => ({
  id, app: 'palimpath', app_name: 'Palimpath', requester_name: 'John Smith', note: null, asked_at: '2026-12-13T14:05:00Z',
  abstained: i_abstained ? ['Jane Doe'] : [], i_abstained, on_you: false, may_abstain: !i_abstained,
});
test('toDecide counts only the requests you have not abstained from', () => {
  assert.equal(toDecide([]), 0);
  assert.equal(toDecide([row(1, false), row(2, true), row(3, false)]), 2);
  assert.equal(toDecide([row(1, true)]), 0);
});
