// My account (0.8.0): which action each app row offers, from the role key alone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeAction } from './account.ts';

test('placeAction: an Admin may step down', () => {
  assert.deepEqual(placeAction('admin'), { kind: 'step_down' });
});

test('placeAction: an App owner must hand the app over first', () => {
  assert.deepEqual(placeAction('app_owner'), { kind: 'hand_over_first' });
});

test('placeAction: any other role, or no role (the platform owner), offers nothing', () => {
  for (const role of ['member', null, undefined, 'custom_helper']) {
    assert.deepEqual(placeAction(role), { kind: 'none' });
  }
});
