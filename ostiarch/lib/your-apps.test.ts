// The old "⌂ Your apps" address, /account#your-apps, lands on Apps (final review I2).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { yourAppsTarget } from './your-apps.ts';

test('yourAppsTarget: exactly #your-apps goes to Apps (/)', () => {
  assert.equal(yourAppsTarget('#your-apps'), '/');
});

test('yourAppsTarget: any other hash, or none, stays on My account', () => {
  for (const hash of ['', '#', '#your-apps-x', '#Your-Apps', '#elsewhere', 'your-apps', '#your-apps ']) {
    assert.equal(yourAppsTarget(hash), null, JSON.stringify(hash));
  }
});

// The redirect only works if My account mounts it, in every branch: loaded, load failed, and not on the guest list.
// A page with server code can't be imported under tsx, so its source is read as text.
test('app/account/page.tsx mounts <YourAppsRedirect /> in every branch of AccountPage', () => {
  const src = readFileSync(join(import.meta.dirname, '..', 'app', 'account', 'page.tsx'), 'utf8');
  assert.match(src, /import YourAppsRedirect from "@\/components\/YourAppsRedirect";/);
  const body = src.slice(src.indexOf('export default async function AccountPage'));
  assert.ok(body.length < src.length, 'AccountPage is found');
  const returns = body.split(/\breturn\b/).slice(1);
  assert.equal(returns.length, 3, 'AccountPage has three branches: load failed, not on the guest list, loaded');
  for (const r of returns) assert.match(r, /<YourAppsRedirect \/>/);
});
