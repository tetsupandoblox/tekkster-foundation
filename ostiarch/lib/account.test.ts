// My account (0.8.0): which action each app row offers, from the role key alone.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { HAND_OVER_FIRST, leaveAppFor, PLATFORM_OWNER_ROW, placeActions, stepDownDetail, stepDownFor } from './account.ts';
import { OstiarchError, type MyAccount } from './ostiarch-core.ts';

// Every placeActions call passes this fixed now (Task 6's request parts use it; F7).
const NOW = new Date('2026-12-13T12:00:00Z');
type App = MyAccount['apps'][number];
const app = (id: string, role: string | null, label: string | null = role): App =>
  ({ id, name: id === 'foundation' ? 'Ostiarch' : 'Palimpath', address: null, role, role_label: label });

test('placeActions: an Admin may step down, then leave', () => {
  assert.deepEqual(placeActions(app('palimpath', 'admin'), false, NOW), [{ kind: 'step_down' }, { kind: 'leave_app' }]);
});

test('placeActions: an Admin of Ostiarch itself may step down or leave it too', () => {
  assert.deepEqual(placeActions(app('foundation', 'admin'), false, NOW), [{ kind: 'step_down' }, { kind: 'leave_app' }]);
});

test('placeActions: a Member, or any other role, may leave', () => {
  for (const role of ['member', 'custom_helper']) {
    const out = placeActions(app('palimpath', role), false, NOW);
    assert.ok(out.some((a) => a.kind === 'leave_app'), role);
    assert.ok(!out.some((a) => a.kind === 'step_down'), role);
  }
});

test('placeActions: an App owner hands the app over first, from App settings, and never leaves', () => {
  for (const po of [false, true]) {
    const out = placeActions(app('palimpath', 'app_owner'), po, NOW);
    assert.deepEqual(out, [{ kind: 'hand_over_first', href: '/settings?app=palimpath' }]);
    assert.ok(!out.some((a) => a.kind === 'leave_app'));
  }
  assert.equal(HAND_OVER_FIRST, 'To step down, hand the app over first (App settings).');
});

test('placeActions: the App settings link carries the app id safely', () => {
  assert.deepEqual(placeActions(app('a b&c', 'app_owner'), false, NOW), [{ kind: 'hand_over_first', href: '/settings?app=a%20b%26c' }]);
});

test("placeActions: the platform owner's Ostiarch row is the one sentence, nothing else", () => {
  assert.deepEqual(placeActions(app('foundation', 'app_owner', 'App owner'), true, NOW), [{ kind: 'platform_owner_row', text: PLATFORM_OWNER_ROW }]);
  assert.equal(PLATFORM_OWNER_ROW, "You're the platform owner. Ostiarch itself is handed over by hand, with care, never from a screen.");
  assert.doesNotMatch(PLATFORM_OWNER_ROW, /App settings|\/settings/);
});

test("placeActions: the platform owner's row with no role offers nothing", () => {
  assert.deepEqual(placeActions(app('palimpath', null), true, NOW), []);
  assert.deepEqual(placeActions(app('palimpath', undefined as unknown as null), true, NOW), []);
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

// Leave this app (0.8.1). Only the app goes to the server; who is leaving is the database's caller.
test('leaveAppFor: an app that is not a plain non-empty string sends nothing and says so', async () => {
  for (const bad of ['', null, undefined, 42, { id: 'palimpath' }, ['palimpath']]) {
    const r = recorder();
    const out = await leaveAppFor(bad, r.send);
    assert.equal(typeof out.error, 'string');
    assert.notEqual(out.done, true);
    assert.equal(r.sent.length, 0);
  }
});

test('leaveAppFor: sends exactly leave_app for that app, with nothing else, and reports done', async () => {
  const r = recorder();
  assert.deepEqual(await leaveAppFor('palimpath', r.send), { error: null, done: true });
  assert.deepEqual(r.sent, [{ kind: 'leave_app', app: 'palimpath', detail: {} }]);
});

test('leaveAppFor: a refusal from the database comes back word for word, never as success', async () => {
  const words = "Not allowed: the App owner can't leave Palimpath: hand it over to someone else first, then leave as its Admin.";
  const r = recorder(new OstiarchError(words));
  assert.deepEqual(await leaveAppFor('palimpath', r.send), { error: words });
});

test('leaveAppFor: any other failure is the generic line, and its text is never shown', async () => {
  const r = recorder(new Error('row for jane.doe@example.invalid'));
  const original = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(await leaveAppFor('palimpath', r.send), { error: 'Something went wrong. Nothing was changed.' });
  } finally { console.error = original; }
});

// The copy on screen, verbatim (spec): the confirm, its buttons, the empty list, and the App owner line's link.
const source = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('LeaveAppForm: the button, the confirm word for word, "Yes, leave" and Cancel; only the app is sent', () => {
  const src = source('../components/LeaveAppForm.tsx');
  assert.match(src, />Leave this app</);
  assert.ok(src.includes("<strong>Leave {appName}?</strong> You&apos;ll lose access to it. To come back, someone who manages people there would have to add you again."));
  assert.match(src, /"Yes, leave"/);
  assert.match(src, />Cancel</);
  assert.match(src, /leaveApp\(appId\)/);
});

test('My account: no apps reads "You\'re not in any app now.", Leave the guest list stays, App settings is a link', () => {
  const src = source('../app/account/page.tsx');
  assert.ok(src.includes("You&apos;re not in any app now."));
  assert.doesNotMatch(src, /None yet/);
  assert.match(src, /<LeaveForm \/>/);
  assert.match(src, /<Link href=\{action\.href\}>App settings<\/Link>/);
  assert.match(src, /placeActions\(app, isPlatformOwner, now\)/);
});

test('leaveApp: refreshes My account, People & Roles, the home page and the layout (F16)', () => {
  const src = source('../app/account/actions.ts');
  const body = src.slice(src.indexOf('export async function leaveApp'));
  for (const call of ['revalidatePath("/account")', 'revalidatePath("/people")', 'revalidatePath("/")', 'revalidatePath("/", "layout")', 'leaveAppFor(app, requestChange)']) {
    assert.ok(body.includes(call), call);
  }
  assert.match(body, /^export async function leaveApp\(app: string\): Promise<ChangeState>/);
});
