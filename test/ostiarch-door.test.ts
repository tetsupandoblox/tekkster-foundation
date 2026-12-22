// The door: one pure function. Path + who is asking -> let through, or send elsewhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, isManagerPath, PUBLIC_PATHS, EXACT_PUBLIC_PATHS, DOOR_ROUTES } from '../ostiarch/lib/door.ts';

const out = { signedIn: false, isGuest: false };
const stranger = { signedIn: true, isGuest: false };
const guest = { signedIn: true, isGuest: true };
const allow = { action: 'allow' };
const go = (to: string) => ({ action: 'redirect', to });

test('the public list is exactly these three', () => {
  assert.deepEqual([...PUBLIC_PATHS], ['/login', '/auth/callback', '/privacy']);
});

test('public paths are open to everyone: signed out, stranger, guest', () => {
  for (const path of PUBLIC_PATHS) for (const who of [out, stranger, guest]) assert.deepEqual(decide({ path, ...who }), allow, `${path}`);
});

test('the exact public list is exactly the daily job', () => {
  assert.deepEqual([...EXACT_PUBLIC_PATHS], ['/api/keepalive']);
});

test('an exact public path is open to everyone: signed out, stranger, guest', () => {
  for (const path of EXACT_PUBLIC_PATHS) for (const who of [out, stranger, guest]) assert.deepEqual(decide({ path, ...who }), allow, path);
});

test('only that exact address is open: nothing below it, beside it or above it', () => {
  for (const path of ['/api/keepalive/x', '/api/keepalive/', '/api/keepalivex', '/api']) {
    assert.deepEqual(decide({ path, ...out }), go('/login'), path);
    assert.deepEqual(decide({ path, ...stranger }), go('/not-invited'), path);
  }
});

test('"/loginx" is not under "/login"', () => {
  assert.deepEqual(decide({ path: '/loginx', ...out }), go('/login'));
});

test('signed out: everything else goes to /login', () => {
  for (const path of ['/', '/people', '/settings', '/account', '/log', '/not-invited', '/auth/signout', '/anything-new'])
    assert.deepEqual(decide({ path, ...out }), go('/login'), path);
});

test('signed in but not on the guest list: only /not-invited and sign-out are reachable', () => {
  assert.deepEqual(decide({ path: '/not-invited', ...stranger }), allow);
  assert.deepEqual(decide({ path: '/auth/signout', ...stranger }), allow);
  for (const path of ['/', '/people', '/settings', '/account', '/anything-new']) assert.deepEqual(decide({ path, ...stranger }), go('/not-invited'), path);
});

test('a guest who lands on /not-invited is sent home', () => {
  assert.deepEqual(decide({ path: '/not-invited', ...guest, hasApps: true }), go('/'));
});

test('a guest reaches account, sign-out and unknown pages (the page itself 404s)', () => {
  for (const path of ['/account', '/auth/signout', '/anything-new']) assert.deepEqual(decide({ path, ...guest }), allow, path);
});

test('"/" (the Apps launch pad) is open to every guest, with or without apps', () => {
  assert.deepEqual(decide({ path: '/', ...guest, hasApps: true }), allow);
  assert.deepEqual(decide({ path: '/', ...guest, hasApps: false }), allow);
  assert.deepEqual(decide({ path: '/', ...guest }), allow);
});

test('a guest with no apps to manage is sent from /people and /settings (and below them) to "/"', () => {
  for (const path of ['/people', '/people/x', '/settings', '/settings/x']) {
    assert.deepEqual(decide({ path, ...guest, hasApps: false }), go('/'), path);
    assert.deepEqual(decide({ path, ...guest }), go('/'), `${path} (not known)`);
  }
});

test('a guest who manages an app reaches /people and /settings', () => {
  for (const path of ['/people', '/people/x', '/settings', '/settings/x']) assert.deepEqual(decide({ path, ...guest, hasApps: true }), allow, path);
});

test('"/peoplex" and "/settingsx" are not under the manager pages', () => {
  for (const path of ['/peoplex', '/settingsx']) assert.deepEqual(decide({ path, ...guest, hasApps: false }), allow, path);
});

test('isManagerPath: /people and /settings and below them, nothing else (the proxy asks about apps only for these)', () => {
  for (const p of ['/people', '/people/x', '/settings', '/settings/x']) assert.ok(isManagerPath(p), p);
  for (const p of ['/', '/account', '/log', '/peoplex', '/settingsx', '/apps']) assert.ok(!isManagerPath(p), p);
});

test('the door routes are exactly these', () => {
  assert.deepEqual([...DOOR_ROUTES], ['/', '/people', '/settings', '/account', '/log', '/not-invited', '/auth/signout']);
});

test('every listed door route is judged, and none is public', () => {
  assert.ok(DOOR_ROUTES.length >= 4);
  for (const r of DOOR_ROUTES) assert.ok(!([...PUBLIC_PATHS, ...EXACT_PUBLIC_PATHS] as readonly string[]).includes(r), r);
});
