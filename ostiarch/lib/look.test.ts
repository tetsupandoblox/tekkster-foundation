// The light each role gives (lib/look.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toneFor } from './look.ts';

test('toneFor: the three built-in roles, whatever rank they come with', () => {
  assert.equal(toneFor('member', 10), 'member');
  assert.equal(toneFor('member', 90), 'member');
  assert.equal(toneFor('admin', 50), 'admin');
  assert.equal(toneFor('admin'), 'admin');
  assert.equal(toneFor('app_owner', 100), 'owner');
});

test('toneFor: no role gives no light', () => {
  for (const r of [null, undefined, '']) assert.equal(toneFor(r, 100), 'none');
});

test("toneFor: an app's own role takes the light of the nearest built-in one, and never an owner's", () => {
  assert.equal(toneFor('editor', 30), 'member');
  assert.equal(toneFor('editor', 49), 'member');
  assert.equal(toneFor('chief', 50), 'admin');
  assert.equal(toneFor('chief', 99), 'admin');
  assert.equal(toneFor('unknown_rank'), 'member');
});
