// The final re-review's nine minors (final fix wave 2, 10 Dec 2026). Pure: no database. The database half is in
// scripts/test-scratch.ts and scripts/login-proof.ts, run on scratch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyHandover, type HandoverSuite } from '../src/db/verified-handover.ts';
import { OWNERSHIP } from '../db/roles/ownership.ts';

const PEOPLE = { owner: 'o@t.example.com', admin: 'a@t.example.com', member: 'm@t.example.com', stranger: 's@t.example.com' };
const suite = (owner: HandoverSuite['owner'], extra: Partial<HandoverSuite> = {}): HandoverSuite =>
  ({ owner, people: PEOPLE, world: async (db) => { await db.query(`-- world ${owner}`); }, probes: [{ name: `${owner} p`, visitor: 'server', sql: 'select 1' }], ...extra });
const same = async () => ({ 'a probe': [{ r: true }], 'another': [{ r: 'x' }] });
function recorder() {
  const calls: string[] = [];
  return { calls, db: { query: async (sql: string) => { calls.push(sql); return { rows: [] }; } } as never };
}

// ---- N9: a database error inside the check never prints a row's values on live ----

// What Postgres can say when the real owner's row is rejected: a trigger's own words naming the row, a quoted
// value, and the "Failing row contains" form (which a message can carry when a raise copies it in).
const ROW_ERROR = Object.assign(new Error('guard_members: real.owner@person.invalid may not become "Real Owner Name"; Failing row contains (7, real.owner@person.invalid, Real Owner Name, owner)'), { code: '23514' });
const breaks = (owner: HandoverSuite['owner']) => suite(owner, { world: async () => { throw ROW_ERROR; } });

test('N9: on live, a database error inside the check is shown by its code and words, never its values', async () => {
  await assert.rejects(verifyHandover(recorder().db, { map: OWNERSHIP, suites: [suite('foundation'), breaks('palimpath'), suite('vehiclecomparo')], showValues: false, snapshotFn: same }),
    (e: Error) => {
      assert.match(e.message, /^handover refused, nothing written: checking palimpath's probes stopped \(database error 23514: guard_members: /);
      assert.doesNotMatch(e.message, /person\.test/, 'no address');
      assert.doesNotMatch(e.message, /Real Owner Name/, 'no quoted or listed value');
      assert.doesNotMatch(e.message, /Failing row contains \(/, 'no row');
      assert.match(e.message, /values hidden on live/);
      return true;
    });
});

test('N9: on scratch the whole message is shown (the people there are made up)', async () => {
  await assert.rejects(verifyHandover(recorder().db, { map: OWNERSHIP, suites: [suite('foundation'), breaks('palimpath'), suite('vehiclecomparo')], showValues: true, snapshotFn: same }),
    /checking palimpath's probes stopped \(guard_members: real\.owner@person\.test may not become "Real Owner Name"; Failing row contains/);
});

test('N9: an error that is not the database\'s (no code) keeps its words, still with no address', async () => {
  const bug = suite('palimpath', { world: async () => { throw new Error('world broke near x@y.invalid'); } });
  await assert.rejects(verifyHandover(recorder().db, { map: OWNERSHIP, suites: [suite('foundation'), bug, suite('vehiclecomparo')], showValues: false, snapshotFn: same }),
    (e: Error) => /checking palimpath's probes stopped \(world broke near <address>/.test(e.message));
});

// ---- N2: one picture of other people's data, from "before" to "after" ----

test('N2: every db:roles command is one repeatable-read transaction, so a visitor\'s write between before and after is not a difference', async () => {
  const { runRolesCommand } = await import('../src/db/roles-cli.ts');
  const { ROLES_ISOLATION } = await import('../src/db/roles.ts');
  assert.equal(ROLES_ISOLATION, 'repeatable read');
  const r = recorder();
  await runRolesCommand({ command: 'setup', scratch: false }, r.db);
  assert.equal(r.calls[0], 'begin isolation level repeatable read', 'the isolation is chosen at begin, before any query takes a snapshot');
  const h = recorder();
  await runRolesCommand({ command: 'handover', scratch: true, apps: [] }, h.db, { suites: [suite('foundation'), suite('palimpath'), suite('vehiclecomparo')], snapshotFn: same, notes: [] });
  assert.equal(h.calls[0], 'begin isolation level repeatable read');
  assert.ok(h.calls.indexOf('savepoint handover_check') > 0, 'the check runs inside that one transaction');
});

test('N2: runAsOneTransaction takes only the isolation levels it knows', async () => {
  const { runAsOneTransaction } = await import('../src/db/roles.ts');
  const OPTS = { rollbackAtEnd: true, describe: (i: number) => `statement ${i + 1}`, failed: (w: string, e: unknown) => new Error(`${w} failed: ${(e as Error).message}`) };
  const plain = recorder();
  await runAsOneTransaction(plain.db, async () => ({ sql: [] }), OPTS);
  assert.equal(plain.calls[0], 'begin', 'without it, the database default');
  await assert.rejects(runAsOneTransaction(recorder().db, async () => ({ sql: [] }), { ...OPTS, isolation: 'read committed; drop table x' as never }), /isolation/);
});
