// Ostiarch's sign-in callback, sign-out and redirect status, driven as plain functions (no browser, no database).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleCallback } from '../ostiarch/lib/callback-core.ts';
import { handleSignOut } from '../ostiarch/lib/signout-core.ts';
import { redirectStatus } from '../ostiarch/lib/door.ts';

const SITE = 'https://ostiarch.example.invalid';
const get = (qs: string) => new Request(`${SITE}/auth/callback${qs}`);
const post = (origin?: string) => new Request(`${SITE}/auth/signout`, { method: 'POST', headers: origin ? { origin } : {} });

test('callback: a good code goes home to "/"', async () => {
  let seen = '';
  const res = await handleCallback(get('?code=abc'), async (c) => { seen = c; return { error: null }; });
  assert.equal(seen, 'abc');
  assert.equal(res.headers.get('location'), `${SITE}/`);
});
test('callback: a refused exchange goes to /login with the fixed code "failed"', async () => {
  const res = await handleCallback(get('?code=abc'), async () => ({ error: new Error('secret detail') }));
  assert.equal(res.headers.get('location'), `${SITE}/login?reason=failed`);
  assert.ok(!(res.headers.get('location') ?? '').includes('secret'));
});
test('callback: no `next` or redirect parameter is honoured, on success or failure', async () => {
  for (const ok of [true, false]) {
    const res = await handleCallback(get('?code=abc&next=https://evil.example.invalid/x&redirect_to=//evil.example.invalid&redirect=/account'), async () => ({ error: ok ? null : new Error('no') }));
    const loc = res.headers.get('location') ?? '';
    assert.ok(loc === `${SITE}/` || loc === `${SITE}/login?reason=failed`, loc);
    assert.ok(!loc.includes('evil'));
  }
});
test('callback: the guest-list refusal and any other refusal map to fixed codes, and their text is never copied', async () => {
  const never = async () => { throw new Error('exchange must not run without a code'); };
  const a = await handleCallback(get('?error=access_denied&error_description=Not+on+the+guest+list'), never);
  assert.equal(a.headers.get('location'), `${SITE}/login?reason=guest-list`);
  const b = await handleCallback(get('?error=server_error&error_description=<script>alert(1)</script>'), never);
  assert.equal(b.headers.get('location'), `${SITE}/login?reason=other`);
  const c = await handleCallback(get(''), never);
  assert.equal(c.headers.get('location'), `${SITE}/login?reason=other`);
});

test('signout: a same-origin POST signs out and answers 303 to /login', async () => {
  let calls = 0;
  const res = await handleSignOut(post(SITE), async () => { calls++; });
  assert.equal(calls, 1);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), `${SITE}/login`);
});
test('signout: a POST with no Origin header (a plain same-site form in some browsers) is let through', async () => {
  let calls = 0;
  assert.equal((await handleSignOut(post(), async () => { calls++; })).status, 303);
  assert.equal(calls, 1);
});
test('signout: a POST from another origin is refused 403 and signs no one out', async () => {
  let calls = 0;
  for (const o of ['https://evil.example.invalid', 'https://sibling.tekkster.example.invalid', 'http://ostiarch.example.invalid']) {
    const res = await handleSignOut(post(o), async () => { calls++; });
    assert.equal(res.status, 403, o);
  }
  assert.equal(calls, 0);
});
test('signout: the route file posts only, and signs out with scope "local"', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../ostiarch/app/auth/signout/route.ts', import.meta.url), 'utf8');
  assert.match(src, /export async function POST\b/);
  assert.doesNotMatch(src, /export (async )?(function|const) (GET|PUT|PATCH|DELETE|HEAD)\b/);
  assert.match(src, /signOut\(\{ scope: "local" \}\)/);
});

test('redirect status: GET and HEAD keep 307; any other method gets 303', () => {
  assert.equal(redirectStatus('GET'), 307);
  assert.equal(redirectStatus('HEAD'), 307);
  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(redirectStatus(m), 303, m);
});
test('the door answers a non-GET redirect with 303, and the leave action ends on the "left" notice', async () => {
  const { readFileSync } = await import('node:fs');
  const proxy = readFileSync(new URL('../ostiarch/proxy.ts', import.meta.url), 'utf8');
  assert.match(proxy, /redirectStatus\(request\.method\) === 303 \? new NextResponse\(null, \{ status: 303, headers: redirect\.headers \}\)/);
  const act = readFileSync(new URL('../ostiarch/app/account/actions.ts', import.meta.url), 'utf8');
  assert.match(act, /redirect\("\/login\?reason=left"\)/);
  assert.ok(act.indexOf('catch {') > act.indexOf('signOut'), 'signOut is wrapped');
  const login = readFileSync(new URL('../ostiarch/app/login/page.tsx', import.meta.url), 'utf8');
  assert.match(login, /left: "You've left the guest list/);
});
