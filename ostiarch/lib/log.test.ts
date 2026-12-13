// Tests for the log's pure sentence-maker. Made-up people only; no email is written literally (built at run time).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chainFooter, describeChange, labelsByApp, LOG_DEFAULT_CAP, toLogLines, viewLog, type LogLine } from './log.ts';
import type { LogRow } from './ostiarch-core.ts';

const mail = `jane.doe@example${'.'}invalid`;
const d = (kind: string, detail: Record<string, unknown> = {}, subjectName: string | null = 'Jane Doe') => describeChange({ kind, detail, subjectName });

test('whitelist names the role it started with', () => {
  assert.equal(d('whitelist', { role: 'member' }), 'whitelisted as Member');
});
test('set_role shows the change as an arrow when the old role is known', () => {
  assert.equal(d('set_role', { role: 'admin', from_role: 'member' }), 'role: Member → Admin');
});
test('set_role falls back to "role set to" with no old role (an old line, or no square before)', () => {
  assert.equal(d('set_role', { role: 'admin' }), 'role set to Admin');
  assert.equal(d('set_role', { role: 'admin', from_role: null }), 'role set to Admin');
});
test('set_role taken away says what it was, when known', () => {
  assert.equal(d('set_role', { role: null, from_role: 'admin' }), 'role taken away (was Admin)');
  assert.equal(d('set_role', { role: null }), 'role taken away');
  assert.equal(d('set_role', { role: null, from_role: null }), 'role taken away');
});
test('a custom role shows its label when it is known, its key otherwise', () => {
  const labels = { editor: 'Editor', steward: 'Steward' };
  const t = (detail: Record<string, unknown>, kind = 'set_role') => describeChange({ kind, detail, subjectName: null, roleLabels: labels });
  assert.equal(t({ role: 'steward', from_role: 'editor' }), 'role: Editor → Steward');
  assert.equal(t({ role: 'editor' }), 'role set to Editor');
  assert.equal(t({ role: 'whitelist-me' }, 'whitelist'), 'whitelisted as whitelist-me');
  assert.equal(t({ role: 'editor', capability: 'use', on: true }, 'role_capability'), 'Editor: use granted');
  assert.equal(d('set_role', { role: 'editor' }), 'role set to editor');
});
test('declare says the app declared its roles and capabilities', () => {
  assert.equal(d('declare', { roles: ['a', 'b'], capabilities: ['x'] }, null), 'declared its roles and capabilities');
  assert.equal(d('declare', {}, null), 'declared its roles and capabilities');
});
test('remove_from_guest_list and leave', () => {
  assert.equal(d('remove_from_guest_list'), 'removed from the guest list');
  assert.equal(d('leave', {}), 'left the guest list');
});
test('new_role gives key, label and rank', () => {
  assert.equal(d('new_role', { role: 'editor', label: 'Editor', rank: 30 }, null), 'new role: Editor (editor, rank 30)');
});
test('role_capability says granted or taken away', () => {
  assert.equal(d('role_capability', { role: 'admin', capability: 'read_log', on: true }, null), 'Admin: read_log granted');
  assert.equal(d('role_capability', { role: 'member', capability: 'use', on: false }, null), 'Member: use taken away');
});
test('add_app names the app and its address', () => {
  assert.equal(d('add_app', { name: 'Sketchbook', address: 'https://sketch.example.invalid' }, null), 'app added: Sketchbook (https://sketch.example.invalid)');
  assert.equal(d('add_app', { name: 'Sketchbook', address: null }, null), 'app added: Sketchbook');
});
test('set_app_address says what the address became and what it was (0010), as plain text', () => {
  const a = 'https://sketch.example.invalid', b = 'http://localhost:3300';
  assert.equal(d('set_app_address', { address: a, from_address: null }, null), `address set to ${a} (was empty)`);
  assert.equal(d('set_app_address', { address: b, from_address: a }, null), `address set to ${b} (was ${a})`);
  assert.equal(d('set_app_address', { address: null, from_address: a }, null), `address cleared (was ${a})`);
  assert.equal(d('set_app_address', {}, null), 'address cleared');
  // An address that is there but can't be shown (not text, or it holds an @) is "changed", never "cleared".
  assert.equal(d('set_app_address', { address: 42, from_address: a }, null), `address changed (was ${a})`);
  assert.equal(d('set_app_address', { address: `https://x${'@'}y.example.invalid`, from_address: null }, null), 'address changed');
  // Text only: no markup is added around the address (the Log table prints the sentence as text, never as a link).
  assert.ok(!/<|href/i.test(d('set_app_address', { address: a, from_address: b }, null)));
});
test('transfer_app_owner names the new owner, never an ID', () => {
  const s = d('transfer_app_owner', { from: '4f0c1d52-0000-4000-8000-000000000001' }, 'John Smith');
  assert.equal(s, 'App owner handed to John Smith');
  assert.ok(!s.includes('4f0c'));
  assert.equal(d('transfer_app_owner', { from: null }, null), 'App owner handed over');
});
test('setting is named, not described', () => {
  assert.equal(d('setting', {}, null), 'setting');
});
test('an unknown kind gives its name', () => {
  assert.equal(d('teleport', { x: 1 }), 'teleport');
});
test('an email in detail never reaches the sentence, for any kind', () => {
  for (const kind of ['whitelist', 'set_role', 'remove_from_guest_list', 'leave', 'new_role', 'role_capability', 'add_app', 'set_app_address', 'transfer_app_owner', 'declare', 'teleport', ...NEW_KINDS]) {
    const s = describeChange({ kind, detail: { email: mail, role: 'member', from_role: mail, name: mail, label: 'x', address: mail, from_address: mail, decision: 'approve' }, subjectName: 'Jane Doe', appName: mail });
    assert.ok(!s.includes(mail) && !s.includes('@'), `${kind}: ${s}`);
  }
});
// 0.8.1's kinds: asking for Admin, deciding, abstaining, cancelling, and leaving one app. The subject is the requester
// or the leaver; the app is named by its name when known, by its id otherwise.
const NEW_KINDS = ['request_role', 'decide_request', 'abstain_request', 'cancel_request', 'leave_app'];
const n = (kind: string, detail: Record<string, unknown> = {}) => describeChange({ kind, detail, subjectName: 'John Smith', appName: 'Palimpath' });
test('each 0.8.1 kind says its sentence, word for word', () => {
  assert.equal(n('request_role', { request: 7, role: 'admin', note_sha256: null, closed: null }), 'asked to be Admin of Palimpath');
  assert.equal(n('decide_request', { request: 7, decision: 'approve', role: 'admin', from_role: 'member' }), "approved John Smith's request to be Admin of Palimpath");
  assert.equal(n('decide_request', { request: 7, decision: 'decline', role: 'admin' }), "declined John Smith's request to be Admin of Palimpath");
  assert.equal(n('abstain_request', { request: 7 }), "abstained from John Smith's request to be Admin of Palimpath");
  assert.equal(n('cancel_request', { request: 7 }), 'cancelled their request to be Admin of Palimpath');
  assert.equal(n('leave_app', { from_role: 'member', cancelled: null }), 'left Palimpath');
});
test('request_role with a note says so, and never more than that', () => {
  assert.equal(n('request_role', { request: 7, role: 'admin', note_sha256: 'ab'.repeat(32) }), 'asked to be Admin of Palimpath, with a note');
});
test('a note carried in a detail never reaches the sentence, for any kind', () => {
  const note = 'Ready to look after the volunteers';
  for (const kind of [...NEW_KINDS, 'set_role', 'whitelist', 'teleport']) {
    const s = n(kind, { request: 7, role: 'admin', decision: 'approve', note, note_sha256: 'ab'.repeat(32) });
    assert.ok(!s.includes(note) && !s.includes('ab'.repeat(32)), `${kind}: ${s}`);
  }
});
test('with no app name known, the sentence uses the app id', () => {
  const row: LogRow = { id: 1, at: '2026-12-13T14:05:00Z', actor_name: 'Jane Doe', kind: 'decide_request', app: 'palimpath', subject_name: 'John Smith', detail: { request: 7, decision: 'decline', role: 'admin' } };
  assert.equal(toLogLines([row])[0].what, "declined John Smith's request to be Admin of palimpath");
  assert.equal(toLogLines([row], {}, { vehiclecomparo: 'VehicleComparo' })[0].what, "declined John Smith's request to be Admin of palimpath");
  assert.equal(toLogLines([row], {}, { palimpath: 'Palimpath' })[0].what, "declined John Smith's request to be Admin of Palimpath");
  assert.equal(toLogLines([{ ...row, kind: 'leave_app', detail: { from_role: 'member', cancelled: null } }])[0].what, 'left palimpath');
});
test('the 0.8.1 kinds with no subject or no app still read as a sentence', () => {
  assert.equal(describeChange({ kind: 'decide_request', detail: { decision: 'approve' }, subjectName: null }), 'approved a request to be Admin of an app');
  assert.equal(describeChange({ kind: 'leave_app', detail: {}, subjectName: null }), 'left an app');
});
test('every kind has words: no kind falls back to its bare name', () => {
  for (const kind of ['whitelist', 'set_role', 'remove_from_guest_list', 'leave', 'new_role', 'role_capability', 'add_app', 'set_app_address', 'transfer_app_owner', 'declare', ...NEW_KINDS]) {
    assert.notEqual(n(kind, { role: 'admin', decision: 'approve' }), kind);
  }
});
test('the default cap is 500', () => assert.equal(LOG_DEFAULT_CAP, 500));
test('a name that is an email is left out of the sentence, and an actor like it out of the Who', () => {
  assert.equal(d('transfer_app_owner', { from: null }, mail), 'App owner handed over');
  const row: LogRow = { id: 1, at: '2026-12-11T10:00:00Z', actor_name: mail, kind: 'leave', app: null, subject_name: 'John Smith', detail: {} };
  const [line] = toLogLines([row]);
  assert.equal(line.who, '');
  assert.ok(!JSON.stringify(line).includes('@'));
  assert.equal(toLogLines([{ ...row, actor_name: 'Jane Doe', subject_name: mail }])[0].person, '');
});
test('toLogLines learns role labels from the new_role lines of the same app', () => {
  const at = '2026-12-11T10:00:00Z';
  const rows: LogRow[] = [
    { id: 2, at, actor_name: 'Jane Doe', kind: 'set_role', app: 'palimpath', subject_name: 'John Smith', detail: { role: 'editor', from_role: 'member' } },
    { id: 1, at, actor_name: 'Jane Doe', kind: 'new_role', app: 'palimpath', subject_name: null, detail: { role: 'editor', label: 'Editor', rank: 30 } },
  ];
  assert.equal(toLogLines(rows)[0].what, 'role: Member → Editor');
  assert.equal(toLogLines([{ ...rows[0], app: 'vehiclecomparo' }])[0].what, 'role: Member → editor');
});
test('role labels come from the app\'s roles list: a role the log page never mentions still shows its label', () => {
  const at = '2026-12-11T10:00:00Z';
  const row: LogRow = { id: 2, at, actor_name: 'Jane Doe', kind: 'set_role', app: 'palimpath', subject_name: 'John Smith', detail: { role: 'editor', from_role: 'steward' } };
  const labels = labelsByApp({ palimpath: [{ role: 'editor', label: 'Editor' }, { role: 'steward', label: 'Steward' }], vehiclecomparo: [{ role: 'editor', label: 'Different' }] });
  assert.equal(toLogLines([row], labels)[0].what, 'role: Steward → Editor');
  assert.equal(toLogLines([{ ...row, app: 'vehiclecomparo' }], labels)[0].what, 'role: steward → Different');
  assert.equal(toLogLines([row])[0].what, 'role: steward → editor');
});
test('the roles list wins over a label learned from a new_role line, and a lost list leaves the learned one', () => {
  const at = '2026-12-11T10:00:00Z';
  const made: LogRow = { id: 1, at, actor_name: 'Jane Doe', kind: 'new_role', app: 'palimpath', subject_name: null, detail: { role: 'editor', label: 'Old label', rank: 30 } };
  const set: LogRow = { id: 2, at, actor_name: 'Jane Doe', kind: 'set_role', app: 'palimpath', subject_name: 'John Smith', detail: { role: 'editor' } };
  assert.equal(toLogLines([set, made], labelsByApp({ palimpath: [{ role: 'editor', label: 'Editor' }] }))[0].what, 'role set to Editor');
  assert.equal(toLogLines([set, made], labelsByApp({}))[0].what, 'role set to Old label');
});
test('a person who has left keeps their name in the Person column, "(left)" included', () => {
  const row: LogRow = { id: 1, at: '2026-12-11T10:00:00Z', actor_name: 'Jane Doe (left)', kind: 'set_role', app: 'palimpath', subject_name: 'John Smith (left)', detail: { role: 'member' } };
  const [line] = toLogLines([row]);
  assert.equal(line.who, 'Jane Doe (left)');
  assert.equal(line.person, 'John Smith (left)');
});

const L = (id: number, at: string, who: string, what: string, person: string, app: string): LogLine => ({ id, at, who, what, person, app });
const lines = [
  L(1, '2026-12-09T08:00:00Z', 'Jane Doe', 'whitelisted as Member', 'John Smith', 'palimpath'),
  L(2, '2026-12-10T08:00:00Z', 'Joan Anderson', 'role: Member → Admin', 'John Smith', 'palimpath'),
  L(3, '2026-12-11T08:00:00Z', 'Jane Doe', 'left the guest list', 'Joan Anderson', ''),
  L(4, '2026-12-11T08:00:00Z', '', 'declared its roles and capabilities', '', 'vehiclecomparo'),
];
const ids = (ls: LogLine[]) => ls.map((l) => l.id).join(',');
const view = (v: Partial<Parameters<typeof viewLog>[1]> = {}) => viewLog(lines, { sort: { column: 'at', dir: 'desc' }, filters: {}, ...v });
test('viewLog sorts by When, newest first by default, and keeps ties newest first', () => {
  assert.equal(ids(view()), '4,3,2,1');
  assert.equal(ids(view({ sort: { column: 'at', dir: 'asc' } })), '1,2,4,3');
});
test('viewLog sorts text columns ignoring capitals, and never changes the list it was given', () => {
  assert.equal(ids(view({ sort: { column: 'who', dir: 'asc' } })), '4,3,1,2');
  assert.equal(ids(view({ sort: { column: 'app', dir: 'desc' } })), '4,2,1,3');
  assert.equal(ids(lines), '1,2,3,4');
});
test('viewLog filters each column by "contains", ignoring capitals and spaces at the ends', () => {
  assert.equal(ids(view({ filters: { who: ' JANE ' } })), '3,1');
  assert.equal(ids(view({ filters: { what: 'admin' } })), '2');
  assert.equal(ids(view({ filters: { person: 'smith' } })), '2,1');
  assert.equal(ids(view({ filters: { app: 'palim' } })), '2,1');
});
test('viewLog combines filters, and "from" keeps lines on or after that date (UTC when no zone is given)', () => {
  assert.equal(ids(view({ filters: { who: 'jane', person: 'smith' } })), '1');
  assert.equal(ids(view({ from: '2026-12-10' })), '4,3,2');
  assert.equal(ids(view({ from: '2026-12-11', filters: { who: 'jane' } })), '3');
  assert.equal(ids(view({ filters: { who: 'nobody' } })), '');
});
test('viewLog: "on or after" compares the day in the viewer\'s zone, as the When column shows it', () => {
  // 07:30 UTC on 14 Dec is still the evening of 13 Dec in Los Angeles (23:30 PST).
  const late = [L(1, '2026-12-14T07:30:00Z', 'Jane Doe', 'left the guest list', 'John Smith', '')];
  const on = (from: string, zone?: string) => ids(viewLog(late, { sort: { column: 'at', dir: 'desc' }, filters: {}, from }, zone));
  assert.equal(on('2026-12-14', 'America/Los_Angeles'), '');
  assert.equal(on('2026-12-13', 'America/Los_Angeles'), '1');
  assert.equal(on('2026-12-14', 'UTC'), '1');
  assert.equal(on('2026-12-14'), '1');
  assert.equal(on('2026-12-14', 'Pacific/Auckland'), '1');
  assert.equal(on('2026-12-15', 'Pacific/Auckland'), '');
});
test('chainFooter: nothing for anyone but the platform owner', () => {
  assert.equal(chainFooter(null), null);
});
test('chainFooter: verified with the number of lines', () => {
  assert.equal(chainFooter({ ok: true, checked: 42, first_bad: null }), 'chain verified: 42 lines');
  assert.equal(chainFooter({ ok: true, checked: '42' }), 'chain verified: 42 lines');
});
test('chainFooter: broken names the line', () => {
  assert.equal(chainFooter({ ok: false, checked: 42, first_bad: 17 }), '⚠️ chain broken at line 17');
  assert.equal(chainFooter({ ok: false, checked: 42, first_bad: '17' }), '⚠️ chain broken at line 17');
});
test('chainFooter: broken with no line named still says so, with the count', () => {
  assert.equal(chainFooter({ ok: false, checked: 42, first_bad: null }), '⚠️ chain broken (checked 42 lines)');
  assert.equal(chainFooter({ ok: false, checked: 42 }), '⚠️ chain broken (checked 42 lines)');
});
