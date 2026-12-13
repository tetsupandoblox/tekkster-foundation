// The gate's helpers: public paths, and a cookie bridge whose redirect/rewrite/next responses carry
// refreshed sign-in cookies and no-cache headers — so a session refreshed mid-request is never lost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { isPublicPath, createCookieBridge } from '../src/proxy.ts';

const P = ['/login', '/privacy'];
const req = () => new NextRequest('https://palimpath.tekkster.works/x?y=1');
const refreshed = [{ name: 'sb-tekkster-auth', value: 'v', options: { path: '/' } }];
const noCache = { 'Cache-Control': 'private, no-store' };

test('public: exact and below', () => { assert.ok(isPublicPath('/login', P)); assert.ok(isPublicPath('/login/x', P)); });
test('public: lookalike is not public', () => { assert.ok(!isPublicPath('/loginx', P)); assert.ok(!isPublicPath('/', P)); });

test('bridge carries cookies and cache headers on redirect', () => {
  const b = createCookieBridge(req());
  b.setAll(refreshed, noCache);
  const r = b.redirect('/login');
  assert.equal(r.cookies.get('sb-tekkster-auth')?.value, 'v');
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  const to = new URL(r.headers.get('location')!);
  assert.equal(to.pathname, '/login');
  assert.equal(to.search, '');
});
test('bridge carries cookies and cache headers on rewrite', () => {
  const b = createCookieBridge(req());
  b.setAll(refreshed, noCache);
  const r = b.rewrite('/settings');
  assert.equal(r.cookies.get('sb-tekkster-auth')?.value, 'v');
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.equal(new URL(r.headers.get('x-middleware-rewrite')!).pathname, '/settings');
});
test('bridge: next() after setAll has the cookie and the cache header', () => {
  const b = createCookieBridge(req());
  b.setAll(refreshed, noCache);
  const r = b.next();
  assert.equal(r.cookies.get('sb-tekkster-auth')?.value, 'v');
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
});
test('bridge: setAll updates the request cookies too', () => {
  const b = createCookieBridge(req());
  b.setAll(refreshed);
  assert.ok(b.getAll().some((c) => c.name === 'sb-tekkster-auth' && c.value === 'v'));
});
test('bridge: nothing refreshed means plain responses', () => {
  const r = createCookieBridge(req()).redirect('/login');
  assert.equal(r.cookies.getAll().length, 0);
  assert.equal(r.headers.get('cache-control'), null);
});
