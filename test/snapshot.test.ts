// The snapshot's pure parts: how answers are compared, and what counts as an answer with substance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerCounts, answerKind, snapshotDiff, substanceFailures } from '../src/checks/index.ts';

test('a null, a false and an empty list are not substance; a name is', () => {
  assert.equal(answerKind([{ e: null }]), 'null or false');
  assert.equal(answerKind([{ m: false }]), 'null or false');
  assert.equal(answerKind([]), 'empty');
  assert.equal(answerKind({ error: '42501' }), 'refused');
  assert.equal(answerKind([{ e: 'a@example.com' }]), 'substantive');
  assert.equal(answerKind([{ m: true }]), 'substantive');
  assert.deepEqual(answerCounts({ a: [{ e: null }], b: [{ e: 'x' }], c: [], d: { error: 'P0001' } }), { substantive: 1, 'null or false': 1, empty: 1, refused: 1 });
});

test('the anchors go red on today-shaped answers that are quietly empty (sabotage: every anchored answer nulled)', () => {
  assert.ok(substanceFailures({}).length > 10, 'with no answers, every anchor fails');
  assert.ok(substanceFailures({ 'foundation.is_member() as owner': [{ m: false }] }).some((f) => /is_member true for the owner/.test(f)));
});

test('a P0001 raise is compared by its words, a permission refusal by its code only', () => {
  const raised = (message: string) => ({ x: { error: 'P0001', message } });
  assert.deepEqual(snapshotDiff(raised('same'), raised('same')), []);
  assert.equal(snapshotDiff(raised('one'), raised('two')).length, 1, 'same code, other words: seen');
  assert.deepEqual(snapshotDiff({ x: { error: '42501' } }, { x: { error: '42501' } }), []);
  assert.equal(snapshotDiff({ x: { error: '42501' } }, { x: [] }).length, 1);
});
