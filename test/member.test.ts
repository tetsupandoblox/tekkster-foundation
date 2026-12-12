// memberFor: who is signed in, and their guest-list row — decided by the database, failing closed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { accessFor, memberFor } from '../src/member.ts';

type Canned = { claims: object | null; email?: string | null; rows?: unknown[] | null; error?: boolean };
let calls: string[] = [];
function fake(c: Canned): SupabaseClient {
  calls = [];
  const err = c.error ? { message: 'boom' } : null;
  return {
    auth: { getClaims: async () => ({ data: c.claims ? { claims: c.claims } : null, error: null }) },
    rpc: async (name: string) => {
      calls.push(name);
      if (name === 'current_email') return { data: c.error ? null : (c.email ?? null), error: err };
      return { data: c.error ? null : (c.rows ?? null), error: err };
    },
  } as unknown as SupabaseClient;
}

test('signed out', async () =>
  assert.deepEqual(await memberFor(fake({ claims: null })), { signedIn: false, email: null, member: null }));
test('member row returned, email normalised', async () =>
  assert.deepEqual(await memberFor(fake({ claims: {}, email: '  A@Example.com ', rows: [{ name: 'A' }] })),
    { signedIn: true, email: 'a@example.com', member: { name: 'A' } }));
test('database error fails closed', async () =>
  assert.deepEqual(await memberFor(fake({ claims: {}, error: true })), { signedIn: true, email: null, member: null }));
test('not on the list', async () =>
  assert.equal((await memberFor(fake({ claims: {}, email: 'x@example.com', rows: [] }))).member, null));
test('calls current_email then my_member, nothing else', async () => {
  await memberFor(fake({ claims: {}, email: 'x@example.com', rows: [] }));
  assert.deepEqual(calls, ['current_email', 'my_member']);
});

// ---- accessFor: memberFor, then may they use this app? (Ostiarch phase 1, Task 6) ----
// canUse is true only when can_use answers exactly true. Any error (an rpc error, a thrown exception, an answer that
// is not a boolean) is false, and nothing is logged: an error's text may hold an email.
const JANE = ['jane.doe', 'example.invalid'].join('@'), X = ['x', 'example.invalid'].join('@'); // built at run time: no addresses in files
type CanUse = { data?: unknown; error?: { message: string } | null; throws?: boolean };
let canUseArgs: unknown[] = [];
function fakeAccess(c: Canned & { canUse?: CanUse }): SupabaseClient {
  const base = fake(c) as unknown as { auth: unknown; rpc: (name: string) => Promise<unknown> };
  canUseArgs = [];
  return {
    auth: base.auth,
    rpc: async (name: string, args?: unknown) => {
      if (name !== 'can_use') return base.rpc(name);
      calls.push(name);
      canUseArgs.push(args);
      if (c.canUse?.throws) throw new Error(`network down for ${JANE}`);
      return { data: c.canUse?.data ?? null, error: c.canUse?.error ?? null };
    },
  } as unknown as SupabaseClient;
}
const MEMBER = { claims: {}, email: X, rows: [{ name: 'Jane Doe' }] };

test('accessFor: a member the database says may use the app', async () => {
  const r = await accessFor(fakeAccess({ ...MEMBER, canUse: { data: true } }), 'palimpath');
  assert.deepEqual(r, { signedIn: true, email: X, member: { name: 'Jane Doe' }, canUse: true });
  assert.deepEqual(calls, ['current_email', 'my_member', 'can_use']);
  assert.deepEqual(canUseArgs, [{ app: 'palimpath' }]);
});
test('accessFor: a member who may not use the app', async () =>
  assert.equal((await accessFor(fakeAccess({ ...MEMBER, canUse: { data: false } }), 'palimpath')).canUse, false));
test('accessFor: signed out asks nothing more and cannot use', async () => {
  assert.deepEqual(await accessFor(fakeAccess({ claims: null, canUse: { data: true } }), 'palimpath'), { signedIn: false, email: null, member: null, canUse: false });
  assert.deepEqual(calls, []);
});
test('accessFor: not on the guest list cannot use, whatever can_use would say', async () => {
  const r = await accessFor(fakeAccess({ claims: {}, email: X, rows: [], canUse: { data: true } }), 'palimpath');
  assert.equal(r.canUse, false);
  assert.equal(r.member, null);
});
for (const [what, canUse] of [
  ['an rpc error', { data: true, error: { message: 'permission denied' } }],
  ['a thrown exception', { throws: true }],
  ['a string "true"', { data: 'true' }],
  ['the number 1', { data: 1 }],
  ['an array [true]', { data: [true] }],
  ['null', { data: null }],
] as [string, CanUse][])
  test(`accessFor: canUse is false on ${what}`, async () => {
    const r = await accessFor(fakeAccess({ ...MEMBER, canUse }), 'palimpath');
    assert.equal(r.canUse, false);
    assert.deepEqual(r.member, { name: 'Jane Doe' }, 'the member lookup still stands');
  });
test('accessFor: logs nothing, even when can_use fails with an email in the error', async () => {
  const seen: unknown[] = [];
  const orig = [console.log, console.error, console.warn, console.info, console.debug];
  console.log = console.error = console.warn = console.info = console.debug = (...a: unknown[]) => { seen.push(a); };
  try {
    await accessFor(fakeAccess({ ...MEMBER, canUse: { throws: true } }), 'palimpath');
    await accessFor(fakeAccess({ ...MEMBER, canUse: { error: { message: JANE } } }), 'palimpath');
  } finally { [console.log, console.error, console.warn, console.info, console.debug] = orig; }
  assert.deepEqual(seen, []);
});

// accessFor never rejects (fix round 1, M3): a throw from the member lookup is "signed out, not a member, cannot use".
const NOBODY = { signedIn: false, email: null, member: null, canUse: false };
test('accessFor: a getClaims that throws resolves to nobody, never rejects', async () => {
  const c = { auth: { getClaims: async () => { throw new Error(`down for ${JANE}`); } }, rpc: async () => ({ data: true, error: null }) } as unknown as SupabaseClient;
  assert.deepEqual(await accessFor(c, 'palimpath'), NOBODY);
});
test('accessFor: an rpc (current_email / my_member) that throws resolves to nobody, never rejects', async () => {
  const c = { auth: { getClaims: async () => ({ data: { claims: {} } }) }, rpc: async () => { throw new Error(`down for ${JANE}`); } } as unknown as SupabaseClient;
  assert.deepEqual(await accessFor(c, 'palimpath'), NOBODY);
});
test('accessFor: a lookup that throws logs nothing', async () => {
  const seen: unknown[] = [];
  const orig = [console.log, console.error, console.warn, console.info, console.debug];
  console.log = console.error = console.warn = console.info = console.debug = (...a: unknown[]) => { seen.push(a); };
  try {
    const c = { auth: { getClaims: async () => { throw new Error(`down for ${JANE}`); } }, rpc: async () => ({}) } as unknown as SupabaseClient;
    await accessFor(c, 'palimpath');
  } finally { [console.log, console.error, console.warn, console.info, console.debug] = orig; }
  assert.deepEqual(seen, []);
});
