// The light each role gives (lib/look.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { myPlace, toneFor } from './look.ts';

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
  assert.equal(toneFor('chief'), 'none'); // rank unknown: neutral, never a wrong colour
});

const me = (is_platform_owner: boolean, role: string | null, role_label: string | null) =>
  ({ is_platform_owner, apps: [{ id: 'palimpath', name: 'Palimpath', address: null, role, role_label }] });

test('myPlace: the platform owner has an owner\'s light, also in an app where nobody gave them a role', () => {
  assert.deepEqual(myPlace(me(true, null, null), 'palimpath'), { tone: 'owner', label: 'Platform owner' });
  assert.deepEqual(myPlace(me(true, 'app_owner', 'App owner'), 'palimpath'), { tone: 'owner', label: 'App owner' });
  assert.deepEqual(myPlace(me(true, 'member', 'Member'), 'palimpath'), { tone: 'member', label: 'Member' }); // the role they were given
});

test('myPlace: everyone else sees their own role, and Member on Ostiarch where they only manage an app', () => {
  assert.deepEqual(myPlace(me(false, 'admin', 'Admin'), 'palimpath'), { tone: 'admin', label: 'Admin' });
  assert.deepEqual(myPlace(me(false, 'chief', 'Chief'), 'palimpath'), { tone: 'none', label: 'Chief' });
  assert.deepEqual(myPlace(me(false, 'admin', 'Admin'), 'foundation'), { tone: 'member', label: 'Member' });
});
