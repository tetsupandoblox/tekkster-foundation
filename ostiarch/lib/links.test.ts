// Tests for the link helper: an app's address is a link only when the database would accept it (foundation 0010).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mayEditAddress, safeLink } from './links.ts';

test('https addresses, and laptop addresses with a port, become links', () => {
  assert.equal(safeLink('https://sketch.example.invalid'), 'https://sketch.example.invalid/');
  assert.equal(safeLink('https://sketch.example.invalid/app?x=1'), 'https://sketch.example.invalid/app?x=1');
  assert.equal(safeLink('  https://sketch.example.invalid  '), 'https://sketch.example.invalid/');
  assert.equal(safeLink('http://localhost:3100/apps'), 'http://localhost:3100/apps');
  assert.equal(safeLink('http://127.0.0.1:3000'), 'http://127.0.0.1:3000/');
});
test('anything else is plain text: no link', () => {
  for (const bad of ['javascript:alert(1)', 'JavaScript:alert(1)', ' javascript:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'ftp://x.example.invalid',
    '//sketch.example.invalid', 'sketch.example.invalid', 'not a url', '', 'https://', 'https://user:pw@sketch.example.invalid',
    'http://sketch.example.invalid', 'http://localhost', 'https://localhost:3000', 'https://a b.example.invalid', 'https://sketch.example.invalid\\x',
    ['https://someone', 'sketch.example.invalid'].join('@'), `https://${'a'.repeat(300)}.invalid`]) {
    assert.equal(safeLink(bad), null, bad);
  }
  assert.equal(safeLink(null), null);
  assert.equal(safeLink(undefined), null);
});
test('who sees the address field: the platform owner, or the App owner of that app', () => {
  assert.equal(mayEditAddress(true, null), true);
  assert.equal(mayEditAddress(false, 'app_owner'), true);
  for (const role of ['admin', 'member', null, undefined, 'App owner']) assert.equal(mayEditAddress(false, role), false, String(role));
});
