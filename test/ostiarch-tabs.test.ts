// The header's tab decision (final review I2): a plain member sees only My account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visibleTabs } from '../ostiarch/lib/tabs.ts';

const labels = (managesAnApp: boolean, readsALogLine: boolean) => visibleTabs({ managesAnApp, readsALogLine }).map((t) => t.label).join(',');

test('tabs: a plain member (manages nothing, reads no log) sees only My account', () => {
  assert.equal(labels(false, false), 'My account');
});
test('tabs: someone who manages an app and reads its log sees all four', () => {
  assert.equal(labels(true, true), 'Grid,Apps,Log,My account');
});
test('tabs: a manager with no log lines to read gets Grid and Apps, not Log', () => {
  assert.equal(labels(true, false), 'Grid,Apps,My account');
});
test('tabs: a custom role with only read_log keeps its Log tab', () => {
  assert.equal(labels(false, true), 'Log,My account');
});
test('tabs: every tab points at a page the door knows', () => {
  assert.deepEqual(visibleTabs({ managesAnApp: true, readsALogLine: true }).map((t) => t.href), ['/', '/apps', '/log', '/account']);
});
