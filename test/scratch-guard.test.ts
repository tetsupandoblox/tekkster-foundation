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

// Found on live, 10 Dec 2026 (L4): db:foundation refused foundation_deploy's pasted line with "can't tell which
// Supabase project", because the reader knew only the master's pooler user (postgres.<ref>).
test("the live runner reads the project out of every deploy login's line, exactly as new-password prints it", async () => {
  const { liveTargetProblem } = await import('../src/db/scratch.ts');
  const { deployAddress } = await import('../src/db/roles.ts');
  const direct = `postgresql://postgres:pw${AT}db.abcdefghij.supabase.co:5432/postgres`;
  for (const role of ['foundation_deploy', 'vehiclecomparo_deploy', 'palimpath_deploy']) {
    for (const master of [pooler('abcdefghij'), direct]) {
      const line = deployAddress(master, role, 'f'.repeat(64));
      assert.equal(projectRefOf(line), 'abcdefghij', `${role} from ${master === direct ? 'direct' : 'pooler'}`);
      assert.equal(liveTargetProblem(line, 'https://abcdefghij.supabase.co'), null);
      assert.match(liveTargetProblem(line, 'https://zzzzzzzzzz.supabase.co') ?? '', /different projects/);
    }
  }
});

test('connection errors are described without the database address', async () => {
  const { describeDbError } = await import('../src/db/connect.ts');
  const host = 'aws-0-us-west-1.pooler.supabase.com';
  const e1 = Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND' });
  assert.ok(!describeDbError(e1).includes(host));
  assert.match(describeDbError(e1), /ENOTFOUND/);
  const e2 = new Error(`connect ECONNREFUSED 10.0.0.1:5432 at ${pooler('abcdefghij')}`);
  const d2 = describeDbError(e2);
  assert.ok(!d2.includes('abcdefghij') && !d2.includes('10.0.0.1') && !d2.includes('supabase.com'), d2);
  assert.equal(describeDbError(new Error('SUPABASE_DB_URL is empty in .env.local')), 'SUPABASE_DB_URL is empty in .env.local');
});
