// Tests for the address rule and the link helper: the same cases the database is held to (lib/address-cases.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ADDRESS_CASES } from './address-cases.ts';
import { addressProblem, mayEditAddress, safeLink } from './links.ts';

test('addressProblem accepts and refuses exactly the shared cases (the database is held to the same table)', () => {
  assert.ok(ADDRESS_CASES.filter(([, ok]) => ok).length >= 5 && ADDRESS_CASES.filter(([, ok]) => !ok).length >= 15);
  for (const [address, ok] of ADDRESS_CASES) assert.equal(addressProblem(address) === null, ok, JSON.stringify(address));
});
test('safeLink draws a link for exactly the accepted cases', () => {
  for (const [address, ok] of ADDRESS_CASES) assert.equal(safeLink(address) !== null, ok, JSON.stringify(address));
});
test('safeLink: trimmed, normalised, and http://localhost:80 is still a link', () => {
  assert.equal(safeLink('  https://sketch.example.invalid  '), 'https://sketch.example.invalid/');
  assert.equal(safeLink('http://localhost:80'), 'http://localhost/');
  assert.equal(safeLink('http://localhost:3100/apps'), 'http://localhost:3100/apps');
});
test('safeLink: nothing, or only spaces, is no link', () => {
  for (const none of [null, undefined, '', '   ']) assert.equal(safeLink(none), null, String(none));
});
test('who sees the address field: the platform owner, or the App owner of that app', () => {
  assert.equal(mayEditAddress(true, null), true);
  assert.equal(mayEditAddress(false, 'app_owner'), true);
  for (const role of ['admin', 'member', null, undefined, 'App owner']) assert.equal(mayEditAddress(false, role), false, String(role));
});
