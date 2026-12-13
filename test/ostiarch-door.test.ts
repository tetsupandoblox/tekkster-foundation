// The door: one pure function. Path + who is asking -> let through, or send elsewhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, PUBLIC_PATHS, DOOR_ROUTES } from '../ostiarch/lib/door.ts';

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

test('"/loginx" is not under "/login"', () => {
  assert.deepEqual(decide({ path: '/loginx', ...out }), go('/login'));
});

test('signed out: everything else goes to /login', () => {
  for (const path of ['/', '/account', '/apps', '/log', '/not-invited', '/auth/signout', '/anything-new'])
    assert.deepEqual(decide({ path, ...out }), go('/login'), path);
});

test('signed in but not on the guest list: only /not-invited and sign-out are reachable', () => {
  assert.deepEqual(decide({ path: '/not-invited', ...stranger }), allow);
  assert.deepEqual(decide({ path: '/auth/signout', ...stranger }), allow);
  for (const path of ['/', '/account', '/apps', '/anything-new']) assert.deepEqual(decide({ path, ...stranger }), go('/not-invited'), path);
});

test('a guest who lands on /not-invited is sent home', () => {
  assert.deepEqual(decide({ path: '/not-invited', ...guest, hasApps: true }), go('/'));
});

test('a guest reaches account, apps, sign-out and unknown pages (the page itself 404s)', () => {
  for (const path of ['/account', '/auth/signout', '/apps', '/anything-new']) assert.deepEqual(decide({ path, ...guest }), allow, path);
});

test('"/" with apps goes to the grid; without apps (or not known) goes to /account', () => {
  assert.deepEqual(decide({ path: '/', ...guest, hasApps: true }), allow);
  assert.deepEqual(decide({ path: '/', ...guest, hasApps: false }), go('/account'));
  assert.deepEqual(decide({ path: '/', ...guest }), go('/account'));
});

test('every listed door route is judged, and none is public', () => {
  assert.ok(DOOR_ROUTES.length >= 4);
  for (const r of DOOR_ROUTES) assert.ok(!(PUBLIC_PATHS as readonly string[]).includes(r), r);
});
