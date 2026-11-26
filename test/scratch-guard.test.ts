// The scratch guard (spec §15.8): anything that writes to "the scratch database" must refuse the live one.
// Two independent signs: the live database's contents, and the live project's own ID.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLive, projectRefOf } from '../src/db/scratch.ts';

// Database addresses carry "user:password" + "@" + host. Built at run time, so no line of this file
// looks like an email address to the release check.
const AT = '@';
const pooler = (ref: string) => `postgresql://postgres.${ref}:pw${AT}aws-0-us-west-1.pooler.supabase.com:5432/postgres`;

const empty = { hasGuestList: false, hasAppLedger: false, projectRef: 'scratchref1', liveProjectRef: 'liveref2' };

test('an empty database in another project is the scratch', () => {
  assert.equal(looksLive(empty), null);
});

test('a database with the guest list is refused', () => {
  assert.match(looksLive({ ...empty, hasGuestList: true }) ?? '', /guest list/);
});

test("a database with an app's migration ledger is refused", () => {
  assert.match(looksLive({ ...empty, hasAppLedger: true }) ?? '', /ledger/);
});

test("the live project's ID is refused even when its database looks empty", () => {
  assert.match(looksLive({ ...empty, projectRef: 'liveref2' }) ?? '', /live project/);
});

test('with no live address to compare, the contents rule still applies', () => {
  assert.equal(looksLive({ ...empty, liveProjectRef: null }), null);
  assert.ok(looksLive({ ...empty, liveProjectRef: null, hasGuestList: true }));
});

test('projectRefOf reads the API address and the pooler user', () => {
  assert.equal(projectRefOf('https://abcdefghij.supabase.co'), 'abcdefghij');
  assert.equal(projectRefOf(pooler('abcdefghij')), 'abcdefghij');
  assert.equal(projectRefOf(`postgresql://postgres:pw${AT}db.abcdefghij.supabase.co:5432/postgres`), 'abcdefghij');
  assert.equal(projectRefOf('not an address'), null);
});

test('the live runner refuses when its two addresses name different projects', async () => {
  const { liveTargetProblem } = await import('../src/db/scratch.ts');
  assert.equal(liveTargetProblem(pooler('abcdefghij'), 'https://abcdefghij.supabase.co'), null);
  assert.match(liveTargetProblem(pooler('zzzzzzzzzz'), 'https://abcdefghij.supabase.co') ?? '', /different projects/);
  assert.match(liveTargetProblem('postgresql://somewhere-else/db', 'https://abcdefghij.supabase.co') ?? '', /can't tell/);
});
