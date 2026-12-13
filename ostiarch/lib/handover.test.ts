// Hand over (0.8.1 Task 8): who sees the box, whom it offers, what it sends, and the confirm's words.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FOUNDATION_NOT_HERE, handOverCandidates, handOverConfirm, handOverFor, mayHandOver } from './handover.ts';
import type { GridRow, Square } from './grid.ts';
import { OstiarchError } from './ostiarch-core.ts';

test('mayHandOver: never for Ostiarch itself, not even for the platform owner who is its App owner', () => {
  assert.equal(mayHandOver(true, 'foundation', 'app_owner'), false);
  assert.equal(mayHandOver(false, 'foundation', 'app_owner'), false);
  assert.equal(mayHandOver(true, 'foundation', null), false);
});

test('mayHandOver: the App owner, or the platform owner with no role there', () => {
  assert.equal(mayHandOver(false, 'palimpath', 'app_owner'), true);
  assert.equal(mayHandOver(true, 'palimpath', null), true);
  assert.equal(mayHandOver(true, 'palimpath', undefined), true);
});

test('mayHandOver: an Admin, a Member or nobody may not', () => {
  assert.equal(mayHandOver(false, 'palimpath', 'admin'), false);
  assert.equal(mayHandOver(false, 'palimpath', 'member'), false);
  assert.equal(mayHandOver(false, 'palimpath', null), false);
  assert.equal(mayHandOver(false, 'palimpath', undefined), false);
});

const sq = (role: string): Square => ({ role, label: role, setAt: '2026-12-01T00:00:00Z', setByName: null });
const row = (memberId: string, name: string, squares: Record<string, string>): GridRow => ({
  memberId, name, email: null, whitelistedAt: '2026-12-01T00:00:00Z',
  squares: Object.fromEntries(Object.entries(squares).map(([app, role]) => [app, sq(role)])),
});

test('handOverCandidates: people in that app but its App owner, sorted by name; other apps are left out', () => {
  const rows = [
    row('m-joan', 'Joan Anderson', { palimpath: 'member' }),
    row('m-jane', 'Jane Doe', { palimpath: 'app_owner', other: 'member' }),
    row('m-yuri', 'Yuri Yellow', { other: 'admin' }),
    row('m-john', 'John Smith', { palimpath: 'admin' }),
    row('m-none', 'Nobody Here', {}),
  ];
  assert.deepEqual(handOverCandidates(rows, 'palimpath'), [
    { id: 'm-joan', name: 'Joan Anderson' },
    { id: 'm-john', name: 'John Smith' },
  ]);
});

test('handOverCandidates: an app with only its owner offers nobody', () => {
  assert.deepEqual(handOverCandidates([row('m-jane', 'Jane Doe', { palimpath: 'app_owner' })], 'palimpath'), []);
  assert.deepEqual(handOverCandidates([], 'palimpath'), []);
});

test('handOverCandidates: one entry per person, even if the rows repeat them', () => {
  const rows = [row('m-john', 'John Smith', { palimpath: 'member' }), row('m-john', 'John Smith', { palimpath: 'member' })];
  assert.deepEqual(handOverCandidates(rows, 'palimpath'), [{ id: 'm-john', name: 'John Smith' }]);
});

type Sent = [string, string | null, Record<string, unknown>];
const recorder = () => {
  const sent: Sent[] = [];
  return { sent, send: async (kind: string, app: string | null, detail: Record<string, unknown>) => { sent.push([kind, app, detail]); return 1; } };
};

test('handOverFor: sends exactly (transfer_app_owner, app, {member})', async () => {
  const r = recorder();
  assert.deepEqual(await handOverFor('palimpath', 'm-john', r.send), { error: null, done: true });
  assert.deepEqual(r.sent, [['transfer_app_owner', 'palimpath', { member: 'm-john' }]]);
});

test('handOverFor: sends nothing for an empty or missing member, or a bad app', async () => {
  for (const [app, member] of [['palimpath', ''], ['palimpath', undefined], ['palimpath', 3], ['', 'm-john'], [null, 'm-john']] as [unknown, unknown][]) {
    const r = recorder();
    const out = await handOverFor(app, member, r.send);
    assert.equal(out.done, undefined);
    assert.ok(out.error);
    assert.deepEqual(r.sent, [], JSON.stringify([app, member]));
  }
});

test('handOverFor: Ostiarch itself is refused before anything is sent (a direct post to the action included)', async () => {
  const r = recorder();
  assert.deepEqual(await handOverFor('foundation', 'm-john', r.send), { error: FOUNDATION_NOT_HERE });
  assert.deepEqual(r.sent, []);
  assert.equal(FOUNDATION_NOT_HERE, "Ostiarch itself isn't handed over here. That's done by hand, with the platform owner.");
});

test("handOverFor: a refusal comes back in the database's own words", async () => {
  const words = 'Not allowed: only the App owner of palimpath, or the platform owner, hands it over.';
  const out = await handOverFor('palimpath', 'm-john', async () => { throw new OstiarchError(words, '42501'); });
  assert.deepEqual(out, { error: words });
});

test("handOverConfirm: the App owner's words", () => {
  assert.equal(handOverConfirm({ appName: 'Palimpath', targetName: 'John Smith', currentOwnerName: 'Jane Doe', callerIsOwner: true }),
    "Hand Palimpath over to John Smith? You'll become its Admin. Only they, or the platform owner, can hand it back.");
});

test("handOverConfirm: the platform owner, handing over someone else's app, names the current owner", () => {
  assert.equal(handOverConfirm({ appName: 'Palimpath', targetName: 'John Smith', currentOwnerName: 'Jane Doe', callerIsOwner: false }),
    'Hand Palimpath over to John Smith? Jane Doe will become its Admin. Only they, or the platform owner, can hand it back.');
});

test('handOverConfirm: an app with no App owner leaves the middle sentence out', () => {
  for (const callerIsOwner of [false, true]) {
    assert.equal(handOverConfirm({ appName: 'Palimpath', targetName: 'John Smith', currentOwnerName: null, callerIsOwner }),
      'Hand Palimpath over to John Smith? Only they, or the platform owner, can hand it back.');
  }
});

// The wiring on screen and on the server (source tests, as account.test.ts does).
const source = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('handOver: sends through handOverFor and refreshes App settings, People & Roles and My account', () => {
  const src = source('../app/actions.ts');
  const body = src.slice(src.indexOf('export async function handOver('));
  assert.match(body, /^export async function handOver\(app: string, member: string\): Promise<ChangeState>/);
  for (const call of ['handOverFor(app, member, requestChange)', 'revalidatePath("/settings")', 'revalidatePath("/people")', 'revalidatePath("/account")', 'revalidatePath("/", "layout")']) {
    assert.ok(body.includes(call), call);
  }
});

test('HandOverForm: the box, the confirm from handOverConfirm, "Yes, hand it over", Cancel, and the empty line', () => {
  const src = source('../components/HandOverForm.tsx');
  assert.match(src, /Hand over/);
  assert.match(src, /<select/);
  assert.match(src, /handOverConfirm\(/);
  assert.match(src, /"Yes, hand it over"/);
  assert.match(src, />Cancel</);
  assert.ok(src.includes('Nobody else is in {appName} yet.'));
  assert.match(src, /handOver\(appId, /);
});

test('App settings: the box shows only when mayHandOver, and the grid is read only then', () => {
  const src = source('../app/settings/page.tsx');
  assert.match(src, /mayHandOver\(/);
  assert.match(src, /<HandOverForm /);
  assert.match(src, /handOver \? await grid\(\)\.then\(toGridRows, /);
  assert.match(src, /\{handOver && \(people \? <HandOverForm /);
});
