// The two shapes every change helper checks before sending (F10): an app id and a request id.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isAppId, isRequestId } from './change-state.ts';

test('isAppId: a non-empty string only', () => {
  assert.equal(isAppId('palimpath'), true);
  for (const bad of ['', 3, null, undefined, { id: 'palimpath' }, ['palimpath']]) assert.equal(isAppId(bad), false, String(bad));
});

test('isRequestId: a positive safe whole number only', () => {
  assert.equal(isRequestId(3), true);
  assert.equal(isRequestId(1), true);
  for (const bad of ['3', '1; drop', -1, 0, 1.5, NaN, Infinity, 2 ** 53, null, undefined]) {
    assert.equal(isRequestId(bad), false, String(bad));
  }
});
