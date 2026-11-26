// memberFor: who is signed in, and their guest-list row — decided by the database, failing closed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { memberFor } from '../src/member.ts';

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
