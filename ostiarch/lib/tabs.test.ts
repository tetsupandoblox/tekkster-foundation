// The header's tabs (0.8.0): Apps first for everyone, My account last for everyone, the manager and log tabs between.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { currentTab, visibleTabs } from './tabs.ts';

const tabs = (managesAnApp: boolean, readsALogLine: boolean) => visibleTabs({ managesAnApp, readsALogLine });

test('tabs: a plain member (manages nothing, reads no log) gets Apps and My account', () => {
  assert.deepEqual(tabs(false, false), [{ href: '/', label: 'Apps' }, { href: '/account', label: 'My account' }]);
});
test('tabs: a manager who reads the log gets all five, in order, with the exact labels', () => {
  assert.deepEqual(tabs(true, true), [
    { href: '/', label: 'Apps' },
    { href: '/people', label: 'People & Roles' },
    { href: '/settings', label: 'App settings' },
    { href: '/log', label: 'Log' },
    { href: '/account', label: 'My account' },
  ]);
});
test('tabs: a manager with no log lines to read gets no Log tab', () => {
  assert.deepEqual(tabs(true, false).map((t) => t.label), ['Apps', 'People & Roles', 'App settings', 'My account']);
});
test('tabs: a custom role with only read_log keeps its Log tab', () => {
  assert.deepEqual(tabs(false, true).map((t) => t.label), ['Apps', 'Log', 'My account']);
});
test('tabs: no tab uses a #part', () => {
  for (const t of tabs(true, true)) assert.ok(!t.href.includes('#'), t.href);
});
test('tabs: the current tab is the one whose path matches; none for an unknown path', () => {
  const t = tabs(true, true);
  assert.equal(currentTab(t, '/people'), '/people');
  assert.equal(currentTab(t, '/'), '/');
  assert.equal(currentTab(t, '/settings'), '/settings');
  assert.equal(currentTab(t, '/account'), '/account');
  assert.equal(currentTab(t, '/nowhere'), null);
});
test('tabs: requests waiting on you show their count on People & Roles; none shows no count; the link stays /people', () => {
  const people = (requestsToDecide?: number) => visibleTabs({ managesAnApp: true, readsALogLine: true, requestsToDecide }).find((t) => t.href === '/people');
  assert.deepEqual(people(2), { href: '/people', label: 'People & Roles (2)' });
  assert.deepEqual(people(0), { href: '/people', label: 'People & Roles' });
  assert.deepEqual(people(undefined), { href: '/people', label: 'People & Roles' });
  assert.equal(currentTab(visibleTabs({ managesAnApp: true, readsALogLine: false, requestsToDecide: 2 }), '/people'), '/people');
});
