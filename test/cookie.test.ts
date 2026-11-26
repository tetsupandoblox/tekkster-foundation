// The shared sign-in cookie: the same host cases both apps' preflight checked before the move.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sharedCookieOptions, SHARED_COOKIE_NAME } from '../src/cookie.ts';

const family = { name: 'sb-tekkster-auth', domain: '.tekkster.works', secure: true };
const alone = { name: 'sb-tekkster-auth' };
for (const h of ['tekkster.works', 'palimpath.tekkster.works', 'vehiclecomparo.tekkster.works', 'TEKKSTER.WORKS', 'tekkster.works:443'])
  test(`family: ${h}`, () => assert.deepEqual(sharedCookieOptions(h), family));
for (const h of ['localhost:3100', 'palimpath.vercel.app', 'eviltekkster.works', 'tekkster.works.evil.com', '', null, undefined])
  test(`alone: ${String(h)}`, () => assert.deepEqual(sharedCookieOptions(h as string), alone));
test('name is not the library default', () => assert.ok(!/-auth-token$/.test(SHARED_COOKIE_NAME)));
