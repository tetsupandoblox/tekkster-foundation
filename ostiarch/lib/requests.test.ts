// Requests for Admin (0.8.1): the note's length rule and the tab's count. Made-up people only.
// Which characters a note may hold is the database's rule alone (request_note_problem, 0011; NOTE_CASES is checked
// against it by the scratch suite). Here only length, emptiness and trimming are judged.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { abstainFor, decideFor, noteProblem, refusalLine, requestView, toDecide } from './requests.ts';
import { OstiarchError, type RequestRow } from './ostiarch-core.ts';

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

// The Requests block on People & Roles (Task 7). One waiting request, seen by someone who could decide it.
const base: RequestRow = {
  id: 3, app: 'palimpath', app_name: 'Palimpath', requester_name: 'Joan Anderson', note: 'Happy to help with the map tiles',
  asked_at: '2026-12-13T14:05:00Z', abstained: [], i_abstained: false, on_you: false, may_abstain: true,
};
test('requestView: may_abstain gives Approve, Decline and Abstain', () => {
  const v = requestView(base);
  assert.deepEqual(v.buttons, ['approve', 'decline', 'abstain']);
  assert.equal(v.onYou, false);
  assert.equal(v.youAbstained, false);
  assert.equal(v.who, 'Joan Anderson');
  assert.equal(v.app, 'Palimpath');
  assert.equal(v.abstainedText, null);
});
test('requestView: on_you gives only Approve and Decline, and It is on you', () => {
  const v = requestView({ ...base, on_you: true, may_abstain: false });
  assert.deepEqual(v.buttons, ['approve', 'decline']);
  assert.equal(v.onYou, true);
});
test('requestView: the platform owner (may_abstain false, on_you false) has no Abstain', () => {
  const v = requestView({ ...base, may_abstain: false });
  assert.deepEqual(v.buttons, ['approve', 'decline']);
  assert.equal(v.onYou, false);
});
test('requestView: i_abstained gives no buttons, and You abstained', () => {
  const v = requestView({ ...base, i_abstained: true, may_abstain: false, abstained: ['Jane Doe'] });
  assert.deepEqual(v.buttons, []);
  assert.equal(v.youAbstained, true);
  assert.equal(v.onYou, false);
});
test('requestView: who abstained, in words', () => {
  assert.equal(requestView({ ...base, abstained: ['Jane Doe'] }).abstainedText, 'Jane Doe abstained');
  assert.equal(requestView({ ...base, abstained: ['Jane Doe', 'John Smith'] }).abstainedText, 'Jane Doe and John Smith abstained');
  assert.equal(requestView({ ...base, abstained: ['A', 'B', 'C'] }).abstainedText, 'A, B and C abstained');
});
test('requestView: askedAt is the row\'s asked_at unchanged (an ISO time for <When>, never a finished date)', () => {
  assert.equal(requestView(base).askedAt, '2026-12-13T14:05:00Z');
  assert.equal(requestView({ ...base, note: null }).note, null);
});

type Sent = [string, string | null, Record<string, unknown>];
function recorder(err?: unknown) {
  const sent: Sent[] = [];
  return { sent, send: async (kind: string, app: string | null, detail: Record<string, unknown>) => { sent.push([kind, app, detail]); if (err) throw err; return 1; } };
}
test('decideFor: approve sends exactly one decide_request with the request and the decision', async () => {
  const r = recorder();
  assert.deepEqual(await decideFor('palimpath', 3, 'approve', r.send), { error: null, done: true });
  assert.deepEqual(r.sent, [['decide_request', 'palimpath', { request: 3, decision: 'approve' }]]);
  const d = recorder();
  await decideFor('palimpath', 3, 'decline', d.send);
  assert.deepEqual(d.sent, [['decide_request', 'palimpath', { request: 3, decision: 'decline' }]]);
});
test('decideFor: a decision that is not approve or decline sends nothing', async () => {
  for (const decision of ['promote', 'abstain', '', null, undefined, 1]) {
    const r = recorder();
    const out = await decideFor('palimpath', 3, decision, r.send);
    assert.equal(typeof out.error, 'string');
    assert.notEqual(out.done, true);
    assert.equal(r.sent.length, 0, String(decision));
  }
});
test('decideFor and abstainFor: a request of \'3\', -1 or 0, or no app, sends nothing', async () => {
  for (const request of ['3', -1, 0]) {
    const r = recorder();
    assert.notEqual((await decideFor('palimpath', request, 'approve', r.send)).done, true);
    assert.notEqual((await abstainFor('palimpath', request, r.send)).done, true);
    assert.equal(r.sent.length, 0, String(request));
  }
  const r = recorder();
  await decideFor('', 3, 'approve', r.send);
  await abstainFor(null, 3, r.send);
  assert.equal(r.sent.length, 0);
});
test('abstainFor sends exactly one abstain_request with the request', async () => {
  const r = recorder();
  assert.deepEqual(await abstainFor('palimpath', 3, r.send), { error: null, done: true });
  assert.deepEqual(r.sent, [['abstain_request', 'palimpath', { request: 3 }]]);
});
test('decideFor and abstainFor: the database\'s refusal comes back word for word', async () => {
  const words = 'Already answered: this request was approved on 13 Dec 2026, 14:05 UTC.';
  assert.deepEqual(await decideFor('palimpath', 3, 'decline', recorder(new OstiarchError(words)).send), { error: words });
  const last = 'It\'s on you: you are the last person who can decide this request, so you can\'t abstain.';
  assert.deepEqual(await abstainFor('palimpath', 3, recorder(new OstiarchError(last)).send), { error: last });
});

const block = readFileSync(new URL('../components/RequestsBlock.tsx', import.meta.url), 'utf8');
test('RequestsBlock: asked {date} is a <When> in the viewer\'s zone, date only', () => {
  assert.ok(/<When iso=\{v\.askedAt\} withTime=\{false\} \/>/.test(block), 'askedAt is drawn with <When iso={v.askedAt} withTime={false} />');
});
test('RequestsBlock: the copy, and refusals shown inline as alerts', () => {
  assert.ok(block.includes('It&apos;s on you'), 'It\'s on you');
  assert.ok(block.includes('You abstained'));
  for (const b of ['Approve', 'Decline', 'Abstain']) assert.ok(new RegExp(`[>"]${b}[<"]`).test(block), b);
  assert.ok(block.includes('role="alert"'));
  assert.ok(block.includes('decideRequest(') && block.includes('abstainRequest('));
});

// Fix round 1: a refusal must survive the refresh that removes its row, so it lives in the block, above the list.
test('refusalLine: whose request, then the database\'s words unchanged', () => {
  const words = 'Already answered: this request was approved on 13 Dec 2026, 14:05 UTC.';
  assert.equal(refusalLine(requestView(base), words), `Joan Anderson, Palimpath: ${words}`);
});
test('RequestsBlock: the refusal is held by the block and shown above the list, even when no rows are left', () => {
  const top = block.slice(block.indexOf('export default function RequestsBlock'), block.indexOf('function RequestItem'));
  const item = block.slice(block.indexOf('function RequestItem'));
  assert.ok(/useState<string \| null>\(null\)/.test(top), 'the block holds the refusal');
  assert.ok(/rows\.length === 0 && refusal === null\) return null/.test(top), 'the block stays drawn while a refusal shows');
  const alert = top.indexOf('<p className="error" role="alert">{refusal}</p>');
  assert.ok(alert !== -1 && alert < top.indexOf('<ul className="requests">'), 'the refusal sits above the list');
  assert.ok(!item.includes('role="alert"'), 'no row holds its own refusal: it would vanish with the row');
  assert.ok(/onAnswered\(result\.error === null \? null : refusalLine\(v, result\.error\)\)/.test(item), 'each answer hands its outcome up');
});
