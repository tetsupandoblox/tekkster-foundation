// My account (0.8.0): which action each app row offers, from the role key alone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HAND_OVER_FIRST, placeAction, stepDownDetail, stepDownFor } from './account.ts';
import { OstiarchError } from './ostiarch-core.ts';

test('placeAction: an Admin may step down', () => {
  assert.deepEqual(placeAction('admin'), { kind: 'step_down' });
});

test('placeAction: an App owner must hand the app over first, and the platform owner does that today', () => {
  assert.deepEqual(placeAction('app_owner'), { kind: 'hand_over_first', text: HAND_OVER_FIRST });
  assert.equal(HAND_OVER_FIRST, 'To step down, the app has to be handed over to someone else first. For now, the platform owner does that for you.');
  // Final review I1: App settings has no hand-over control, so the line never sends anyone there.
  assert.doesNotMatch(HAND_OVER_FIRST, /App settings|\/settings/);
});

test('placeAction: any other role, or no role (the platform owner), offers nothing', () => {
  for (const role of ['member', null, undefined, 'custom_helper']) {
    assert.deepEqual(placeAction(role), { kind: 'none' });
  }
});

// Step down to Member (0.8.0). The detail is built on the server from the caller's own id; the role is always 'member'.
test('stepDownDetail: the caller\'s own id, and the role is always member', () => {
  assert.deepEqual(stepDownDetail('m-1'), { member: 'm-1', role: 'member' });
});

type Sent = { kind: string; app: string | null; detail: Record<string, unknown> };
const recorder = (refuse?: unknown) => {
  const sent: Sent[] = [];
  const send = async (kind: string, app: string | null, detail: Record<string, unknown>) => {
    sent.push({ kind, app, detail });
    if (refuse !== undefined) throw refuse;
  };
  return { sent, send };
};

test('stepDownFor: sends set_role for the caller\'s own id, role member, and reports done', async () => {
  const r = recorder();
  assert.deepEqual(await stepDownFor('palimpath', 'm-1', r.send), { error: null, done: true });
  assert.deepEqual(r.sent, [{ kind: 'set_role', app: 'palimpath', detail: { member: 'm-1', role: 'member' } }]);
});

test('stepDownFor: signed out, or not a guest, sends nothing', async () => {
  for (const id of [null, undefined, '']) {
    const r = recorder();
    assert.deepEqual(await stepDownFor('palimpath', id, r.send), { error: "You're not signed in." });
    assert.equal(r.sent.length, 0);
  }
});

test('stepDownFor: an app that is not a plain non-empty string sends nothing', async () => {
  for (const app of [null, undefined, '', 42, { id: 'palimpath' }, ['palimpath']]) {
    const r = recorder();
    const out = await stepDownFor(app, 'm-1', r.send);
    assert.equal(typeof out.error, 'string');
    assert.notEqual(out.done, true);
    assert.equal(r.sent.length, 0);
  }
});

test('stepDownFor: a refusal from the database is shown word for word, never as success', async () => {
  const words = 'Someone must still be able to manage people in this app.';
  const r = recorder(new OstiarchError(words));
  assert.deepEqual(await stepDownFor('palimpath', 'm-1', r.send), { error: words });
});

test('stepDownFor: any other failure is the generic line, and its text is never shown', async () => {
  const r = recorder(new Error('row for jane.doe@example.invalid'));
  const original = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(await stepDownFor('palimpath', 'm-1', r.send), { error: 'Something went wrong. Nothing was changed.' });
  } finally { console.error = original; }
});
