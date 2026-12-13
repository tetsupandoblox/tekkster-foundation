// The typed wrappers: each calls the same-named database doorway and throws the database's own words on refusal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doorways, OstiarchError } from '../ostiarch/lib/ostiarch-core.ts';

type Call = { name: string; args: unknown };
function fake(answer: { data?: unknown; error?: { message: string; code?: string } | null }) {
  const calls: Call[] = [];
  const supabase = { rpc: async (name: string, args?: unknown) => { calls.push({ name, args }); return { data: answer.data ?? null, error: answer.error ?? null }; } };
  return { calls, d: doorways(supabase as never) };
}

test('each wrapper calls its own doorway with the right argument names', async () => {
  const { calls, d } = fake({ data: [] });
  await d.grid(); await d.apps(); await d.appRoles('palimpath'); await d.log(); await d.log(50);
  assert.deepEqual(calls.map((c) => c.name), ['ostiarch_grid', 'ostiarch_apps', 'ostiarch_app_roles', 'ostiarch_log', 'ostiarch_log']);
  assert.deepEqual(calls[2].args, { app: 'palimpath' });
  assert.deepEqual(calls[3].args, {});
  assert.deepEqual(calls[4].args, { max_rows: 50 });
});

test('requests calls ostiarch_requests with no arguments, and an empty answer is an empty list', async () => {
  const { calls, d } = fake({ data: null });
  assert.deepEqual(await d.requests(), []);
  assert.deepEqual(calls, [{ name: 'ostiarch_requests', args: {} }]);
});

test('requestChange sends kind, app and detail, and returns the log line number', async () => {
  const { calls, d } = fake({ data: 7 });
  assert.equal(await d.requestChange('leave', null, {}), 7);
  assert.deepEqual(calls[0], { name: 'request_change', args: { kind: 'leave', app: null, detail: {} } });
});

test('a refusal throws OstiarchError carrying the database words, whatever the doorway', async () => {
  const words = 'Not allowed: you need manage_people.';
  const { d } = fake({ error: { message: words, code: '42501' } });
  for (const run of [() => d.grid(), () => d.apps(), () => d.appRoles('x'), () => d.log(), () => d.myAccount(), () => d.requests(), () => d.requestChange('leave', null, {})]) {
    await assert.rejects(run, (e: unknown) => e instanceof OstiarchError && e.message === words && e.code === '42501');
  }
});

test('myAccount returns null for someone who is not a guest', async () => {
  assert.equal(await fake({ data: null }).d.myAccount(), null);
});

test('myAccount returns the name, email and apps', async () => {
  const mine = { name: 'Jane Doe', email: 'jane@example.invalid', apps: [{ id: 'palimpath', name: 'Palimpath', address: 'x', role_label: 'Member' }] };
  assert.deepEqual(await fake({ data: mine }).d.myAccount(), mine);
});

test('a throw from the client becomes an OstiarchError, never a silent empty answer', async () => {
  const d = doorways({ rpc: async () => { throw new Error('network down'); } } as never);
  await assert.rejects(() => d.grid(), (e: unknown) => e instanceof OstiarchError);
});
