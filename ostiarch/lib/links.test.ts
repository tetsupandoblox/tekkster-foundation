// Tests for the link helper: an app's address is a link only when it is a plain http or https address.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { safeLink } from './links.ts';

test('http and https addresses become links', () => {
  assert.equal(safeLink('https://sketch.example.invalid'), 'https://sketch.example.invalid/');
  assert.equal(safeLink('http://sketch.example.invalid/app?x=1'), 'http://sketch.example.invalid/app?x=1');
  assert.equal(safeLink('  https://sketch.example.invalid  '), 'https://sketch.example.invalid/');
});
test('anything else is plain text: no link', () => {
  for (const bad of ['javascript:alert(1)', 'JavaScript:alert(1)', ' javascript:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'ftp://x.example.invalid',
    '//sketch.example.invalid', 'sketch.example.invalid', 'not a url', '', 'https://', 'https://user:pw@sketch.example.invalid']) {
    assert.equal(safeLink(bad), null, bad);
  }
  assert.equal(safeLink(null), null);
  assert.equal(safeLink(undefined), null);
});
