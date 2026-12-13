// The header's tab decision (final review I2): a plain member sees only Your apps and My account (Your apps since 0.7.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentTab, visibleTabs } from '../ostiarch/lib/tabs.ts';

const labels = (managesAnApp: boolean, readsALogLine: boolean) => visibleTabs({ managesAnApp, readsALogLine }).map((t) => t.label).join(',');

test('tabs: a plain member (manages nothing, reads no log) sees only Your apps and My account', () => {
  assert.equal(labels(false, false), 'Your apps,My account');
});
test('tabs: someone who manages an app and reads its log sees all five, Your apps after Log', () => {
  assert.equal(labels(true, true), 'Grid,Apps,Log,Your apps,My account');
});
test('tabs: a manager with no log lines to read gets Grid and Apps, not Log', () => {
  assert.equal(labels(true, false), 'Grid,Apps,Your apps,My account');
});
test('tabs: a custom role with only read_log keeps its Log tab', () => {
  assert.equal(labels(false, true), 'Log,Your apps,My account');
});
test('tabs: every tab points at a page the door knows', () => {
  assert.deepEqual(visibleTabs({ managesAnApp: true, readsALogLine: true }).map((t) => t.href), ['/', '/apps', '/log', '/account#your-apps', '/account']);
});
test('tabs: Your apps is there for everyone, always just before My account, and opens My account at its Your apps list', () => {
  for (const [m, l] of [[false, false], [true, false], [false, true], [true, true]] as const) {
    const t = visibleTabs({ managesAnApp: m, readsALogLine: l });
    assert.deepEqual(t.slice(-2), [{ href: '/account#your-apps', label: 'Your apps' }, { href: '/account', label: 'My account' }]);
  }
});
test('tabs: the current tab tells Your apps from My account by the #part (review M5)', () => {
  const t = visibleTabs({ managesAnApp: true, readsALogLine: true });
  assert.equal(currentTab(t, '/account', '#your-apps'), '/account#your-apps');
  assert.equal(currentTab(t, '/account', ''), '/account');
  assert.equal(currentTab(t, '/account', '#elsewhere'), '/account');
  assert.equal(currentTab(t, '/apps', '#your-apps'), '/apps');
  assert.equal(currentTab(t, '/', ''), '/');
  assert.equal(currentTab(t, '/nowhere', ''), null);
});
