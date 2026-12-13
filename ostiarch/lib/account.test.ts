// My account (0.8.0): which action each app row offers, from the role key alone.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  cancelRequestFor, HAND_OVER_FIRST, leaveAppFor, PLATFORM_OWNER_ROW, placeActions, requestAdminFor, requestStatusWords, stepDownDetail, stepDownFor,
} from './account.ts';
import { OstiarchError, type MyAccount, type MyRequest } from './ostiarch-core.ts';
import { wordsText } from './when.ts';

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

// Request Admin rights (0.8.1 Task 6). placeActions adds the button or the status line; times are instants, never days.
const MINUTE = 60 * 1000;
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
const req = (status: MyRequest['status'], extra: Partial<MyRequest> = {}): MyRequest =>
  ({ id: 7, status, note: null, asked_at: '2026-12-06T09:00:00Z', decided_at: null, ask_again_from: null, ...extra });
const member = (request: MyRequest | null, may_request: boolean): App => ({ ...app('palimpath', 'member'), request, may_request });
const kinds = (out: ReturnType<typeof placeActions>) => out.map((a) => a.kind);

test('placeActions: may_request offers Request Admin rights, after Leave', () => {
  assert.deepEqual(kinds(placeActions(member(null, true), false, NOW)), ['leave_app', 'request_admin']);
  assert.deepEqual(kinds(placeActions(member(null, false), false, NOW)), ['leave_app']);
  assert.deepEqual(kinds(placeActions(app('palimpath', 'member'), false, NOW)), ['leave_app']);
});

test('placeActions: a waiting request shows its status (with the request), never the button', () => {
  const r = req('waiting');
  const out = placeActions(member(r, false), false, NOW);
  assert.deepEqual(out, [{ kind: 'leave_app' }, { kind: 'request_status', request: r }]);
});

test('placeActions: approved shows only while may_request is false (F15)', () => {
  const r = req('approved', { decided_at: at(-MINUTE) });
  assert.deepEqual(kinds(placeActions({ ...app('palimpath', 'admin'), request: r, may_request: false }, false, NOW)), ['step_down', 'leave_app', 'request_status']);
  assert.deepEqual(kinds(placeActions(member(r, true), false, NOW)), ['leave_app', 'request_admin']);
});

test('placeActions: declined shows until ask_again_from, compared as instants', () => {
  const later = req('declined', { decided_at: at(-7 * 24 * 60 * MINUTE + MINUTE), ask_again_from: at(MINUTE) });
  assert.deepEqual(kinds(placeActions(member(later, false), false, NOW)), ['leave_app', 'request_status']);
  const earlier = req('declined', { decided_at: at(-7 * 24 * 60 * MINUTE - MINUTE), ask_again_from: at(-MINUTE) });
  assert.deepEqual(kinds(placeActions(member(earlier, true), false, NOW)), ['leave_app', 'request_admin']);
  assert.deepEqual(kinds(placeActions(member(earlier, false), false, NOW)), ['leave_app']);
  const noTime = req('declined', { decided_at: at(-MINUTE), ask_again_from: null });
  assert.deepEqual(kinds(placeActions(member(noTime, false), false, NOW)), ['leave_app']);
});

test('placeActions: cancelled and no_longer_needed show nothing', () => {
  for (const status of ['cancelled', 'no_longer_needed'] as const) {
    assert.deepEqual(kinds(placeActions(member(req(status), false), false, NOW)), ['leave_app'], status);
    assert.deepEqual(kinds(placeActions(member(req(status), true), false, NOW)), ['leave_app', 'request_admin'], status);
  }
});

test('placeActions: an App owner, and a row with no role, never get request parts', () => {
  assert.deepEqual(kinds(placeActions({ ...app('palimpath', 'app_owner'), request: req('waiting'), may_request: true }, false, NOW)), ['hand_over_first']);
  assert.deepEqual(placeActions({ ...app('palimpath', null), request: req('waiting'), may_request: true }, true, NOW), []);
});

test('requestStatusWords: the three lines, verbatim, each time a part (asked and decided without time, ask-again with it)', () => {
  const waiting = req('waiting', { asked_at: '2026-12-13T10:00:00Z' });
  assert.deepEqual(requestStatusWords(waiting), ['Admin requested on ', { iso: '2026-12-13T10:00:00Z', withTime: false }, ': waiting']);
  assert.equal(wordsText(requestStatusWords(waiting), 'UTC'), 'Admin requested on 13 Dec 2026: waiting');
  const approved = req('approved', { decided_at: '2026-12-13T10:00:00Z' });
  assert.equal(wordsText(requestStatusWords(approved), 'UTC'), 'Admin request approved on 13 Dec 2026.');
  const declined = req('declined', { decided_at: '2026-12-13T14:05:00Z', ask_again_from: '2026-12-20T14:05:00Z' });
  assert.deepEqual(requestStatusWords(declined), [
    'Admin request declined on ', { iso: '2026-12-13T14:05:00Z', withTime: false },
    ' (you can ask again from ', { iso: '2026-12-20T14:05:00Z', withTime: true }, ').',
  ]);
  assert.equal(wordsText(requestStatusWords(declined), 'UTC'), 'Admin request declined on 13 Dec 2026 (you can ask again from 20 Dec 2026, 14:05).');
});

test('requestStatusWords: in Auckland, a late-evening UTC time lands on the next day', () => {
  const declined = req('declined', { decided_at: '2026-12-13T23:30:00Z', ask_again_from: '2026-12-20T23:30:00Z' });
  assert.equal(wordsText(requestStatusWords(declined), 'Pacific/Auckland'), 'Admin request declined on 14 Dec 2026 (you can ask again from 21 Dec 2026, 12:30).');
  assert.equal(wordsText(requestStatusWords(req('waiting', { asked_at: '2026-12-13T23:30:00Z' })), 'Pacific/Auckland'), 'Admin requested on 14 Dec 2026: waiting');
});

test('requestStatusWords: never a finished date string, and nothing for cancelled or no_longer_needed', () => {
  const declined = req('declined', { decided_at: '2026-12-13T14:05:00Z', ask_again_from: '2026-12-20T14:05:00Z' });
  for (const w of requestStatusWords(declined)) if (typeof w === 'string') assert.doesNotMatch(w, /\d/);
  assert.deepEqual(requestStatusWords(req('cancelled')), []);
  assert.deepEqual(requestStatusWords(req('no_longer_needed')), []);
});

test('requestAdminFor: sends request_role for Admin, with the note trimmed of plain spaces', async () => {
  const r = recorder();
  assert.deepEqual(await requestAdminFor('palimpath', '  I run the Tuesday rota.  ', r.send), { error: null, done: true });
  assert.deepEqual(r.sent, [{ kind: 'request_role', app: 'palimpath', detail: { role: 'admin', note: 'I run the Tuesday rota.' } }]);
});

test('requestAdminFor: an empty or all-space note is sent as null', async () => {
  for (const note of ['', '   ']) {
    const r = recorder();
    await requestAdminFor('palimpath', note, r.send);
    assert.deepEqual(r.sent, [{ kind: 'request_role', app: 'palimpath', detail: { role: 'admin', note: null } }]);
  }
});

test('requestAdminFor: trims plain spaces only, as noteProblem does', async () => {
  const r = recorder();
  await requestAdminFor('palimpath', '\tok\t', r.send);
  assert.deepEqual(r.sent[0].detail, { role: 'admin', note: '\tok\t' });
});

test('requestAdminFor: a note over 280 characters sends nothing and says why', async () => {
  const r = recorder();
  assert.deepEqual(await requestAdminFor('palimpath', 'x'.repeat(281), r.send), { error: 'A note is at most 280 characters.' });
  assert.equal(r.sent.length, 0);
  const ok = recorder();
  await requestAdminFor('palimpath', '\u{1F600}'.repeat(280), ok.send);
  assert.equal(ok.sent.length, 1);
});

test('requestAdminFor: a bad app or a note that is not text sends nothing', async () => {
  for (const [a, n] of [['', 'x'], [null, 'x'], [42, 'x'], ['palimpath', null], ['palimpath', 42], ['palimpath', undefined]] as [unknown, unknown][]) {
    const r = recorder();
    const out = await requestAdminFor(a, n, r.send);
    assert.equal(typeof out.error, 'string');
    assert.notEqual(out.done, true);
    assert.equal(r.sent.length, 0);
  }
});

test("requestAdminFor: the database's refusal comes back word for word (a second ask, a refused note)", async () => {
  for (const words of ["You already asked on 13 Dec 2026, 14:05 UTC; it's waiting.", 'A note is one line of plain text.']) {
    const r = recorder(new OstiarchError(words, '22023'));
    assert.deepEqual(await requestAdminFor('palimpath', 'hello', r.send), { error: words });
  }
});

test('cancelRequestFor: sends cancel_request with the request id, and reports done', async () => {
  const r = recorder();
  assert.deepEqual(await cancelRequestFor('palimpath', 7, r.send), { error: null, done: true });
  assert.deepEqual(r.sent, [{ kind: 'cancel_request', app: 'palimpath', detail: { request: 7 } }]);
});

test('cancelRequestFor: a request id that is not a positive whole number, or a bad app, sends nothing', async () => {
  for (const [a, id] of [['palimpath', '1; drop'], ['palimpath', -1], ['palimpath', '7'], ['palimpath', 1.5], ['', 7], [null, 7]] as [unknown, unknown][]) {
    const r = recorder();
    const out = await cancelRequestFor(a, id, r.send);
    assert.equal(typeof out.error, 'string');
    assert.notEqual(out.done, true);
    assert.equal(r.sent.length, 0);
  }
});

test("cancelRequestFor: the database's refusal comes back word for word", async () => {
  const words = 'Already answered: this request is no longer waiting.';
  const r = recorder(new OstiarchError(words));
  assert.deepEqual(await cancelRequestFor('palimpath', 7, r.send), { error: words });
});

test('RequestAdminForm: the button, the label, "Send request" and Cancel, verbatim; no maxLength; noteProblem as they type', () => {
  const src = source('../components/RequestAdminForm.tsx');
  assert.ok(src.startsWith('"use client";'));
  assert.match(src, />Request Admin rights</);
  assert.ok(src.includes('Why? (optional, up to 280 characters)'));
  assert.match(src, /"Send request"/);
  assert.match(src, />Cancel</);
  assert.doesNotMatch(src, /maxLength=|maxlength=|\bmaxLength:/);
  assert.match(src, /noteProblem\(note\)/);
  assert.match(src, /requestAdmin\(appId, note\)/);
  assert.match(src, /state\.error/);
});

// Fix round 1: closing the form and opening it again starts clean. The action state (an old refusal) and the note live
// in NoteForm, which is drawn only while the form is open, so Cancel unmounts it and both go.
test('RequestAdminForm: reopening starts clean (the note and any refusal live in NoteForm, drawn only while open)', () => {
  const src = source('../components/RequestAdminForm.tsx');
  const outer = src.slice(src.indexOf('export default function RequestAdminForm'));
  const inner = src.slice(src.indexOf('function NoteForm'), src.indexOf('export default function RequestAdminForm'));
  assert.ok(src.indexOf('function NoteForm') >= 0 && inner.length > 0, 'no NoteForm before the default export');
  assert.match(inner, /useActionState/);
  assert.match(inner, /useState\(""\)/);
  assert.doesNotMatch(outer, /useActionState|setNote/);
  assert.match(outer, /if \(!asking\) return <button/);
  assert.match(outer, /<NoteForm appId=\{appId\} onClose=\{\(\) => setAsking\(false\)\} \/>/);
});

test('CancelRequestForm: "Cancel request", one click, sends cancelRequest(appId, requestId), no confirm; refusals shown', () => {
  const src = source('../components/CancelRequestForm.tsx');
  assert.ok(src.startsWith('"use client";'));
  assert.match(src, /cancelRequest\(appId, requestId\)/);
  assert.match(src, />\{pending \? "Cancelling request\\u2026" : "Cancel request"\}</);
  assert.doesNotMatch(src, /useState|confirm\(/);
  assert.match(src, /state\.error/);
});

test('My account draws the status words with <When>, and Cancel only while waiting', () => {
  const src = source('../app/account/page.tsx');
  assert.match(src, /requestStatusWords\(action\.request\)/);
  assert.match(src, /<When key=\{i\} iso=\{w\.iso\} withTime=\{w\.withTime\} \/>/);
  assert.match(src, /action\.request\.status === "waiting" && <CancelRequestForm/);
  assert.match(src, /<RequestAdminForm appId=\{app\.id\} \/>/);
});

test('requestAdmin and cancelRequest: each refreshes My account and People & Roles', () => {
  const src = source('../app/account/actions.ts');
  for (const [name, call, sig] of [
    ['requestAdmin', 'requestAdminFor(app, note, requestChange)', /^export async function requestAdmin\(app: string, note: string\): Promise<ChangeState>/],
    ['cancelRequest', 'cancelRequestFor(app, request, requestChange)', /^export async function cancelRequest\(app: string, request: number\): Promise<ChangeState>/],
  ] as const) {
    const body = src.slice(src.indexOf(`export async function ${name}(`));
    const fn = body.slice(0, body.indexOf('\n}\n') + 2);
    assert.match(fn, sig);
    for (const c of [call, 'revalidatePath("/account")', 'revalidatePath("/people")']) assert.ok(fn.includes(c), `${name}: ${c}`);
  }
});
