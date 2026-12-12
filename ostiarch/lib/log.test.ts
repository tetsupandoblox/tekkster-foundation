// Tests for the log's pure sentence-maker. Made-up people only; no email is written literally (built at run time).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeChange, LOG_DEFAULT_CAP } from './log.ts';

const mail = `jane.doe@example${'.'}invalid`;
const d = (kind: string, detail: Record<string, unknown> = {}, subjectName: string | null = 'Jane Doe') => describeChange({ kind, detail, subjectName });

test('whitelist names the role it started with', () => {
  assert.equal(d('whitelist', { role: 'member' }), 'whitelisted as Member');
});
test('set_role says the new role, or that the square was taken away', () => {
  assert.equal(d('set_role', { role: 'admin' }), 'role set to Admin');
  assert.equal(d('set_role', { role: null }), 'role taken away');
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
  for (const kind of ['whitelist', 'set_role', 'remove_from_guest_list', 'leave', 'new_role', 'role_capability', 'add_app', 'transfer_app_owner', 'teleport']) {
    const s = d(kind, { email: mail, role: 'member', name: mail, label: 'x', address: null });
    assert.ok(!s.includes(mail) && !s.includes('@'), `${kind}: ${s}`);
  }
});
test('the default cap is 500', () => assert.equal(LOG_DEFAULT_CAP, 500));
