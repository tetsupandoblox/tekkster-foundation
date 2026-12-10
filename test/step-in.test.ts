// asRole: steps into a role for one piece of work and back out, and when the work fails the ORIGINAL error reaches
// the caller (Task 10 review, M4). The fake below keeps Postgres's rule for an aborted transaction: after an error,
// every command fails with "current transaction is aborted" until a rollback (to a savepoint, or the whole thing).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asRole } from '../src/checks/index.ts';

function fakePg(opts: { rollbackFails?: boolean } = {}) {
  const log: string[] = [];
  let aborted = false;
  const db = {
    log,
    async query(sql: string) {
      log.push(sql);
      if (/^rollback( to savepoint)?/i.test(sql)) {
        if (opts.rollbackFails) throw new Error('connection terminated');
        aborted = false; return { rows: [] };
      }
      if (aborted) throw new Error('current transaction is aborted, commands ignored until end of transaction block');
      if (/1\s*\/\s*0/.test(sql)) { aborted = true; throw Object.assign(new Error('division by zero'), { code: '22012' }); }
      return { rows: [{ v: 1 }] };
    },
    get aborted() { return aborted; },
  };
  return db;
}

test('asRole: an error inside the step-in reaches the caller as itself, and the transaction is usable after', async () => {
  const db = fakePg();
  await assert.rejects(asRole(db, 'foundation_owner', () => db.query('select 1/0')), /division by zero/);
  assert.equal(db.aborted, false);
  assert.deepEqual(db.log, ['savepoint as_role', 'set local role foundation_owner', 'select 1/0', 'rollback to savepoint as_role']);
});
test('asRole: a failing rollback never replaces the original error', async () => {
  const db = fakePg({ rollbackFails: true });
  await assert.rejects(asRole(db, 'foundation_owner', () => db.query('select 1/0')), /division by zero/);
});
test('asRole: on success the work is kept and the role is stepped out of', async () => {
  const db = fakePg();
  assert.deepEqual(await asRole(db, 'foundation_owner', async () => (await db.query('select 1')).rows[0]), { v: 1 });
  assert.deepEqual(db.log, ['savepoint as_role', 'set local role foundation_owner', 'select 1', 'reset role', 'release savepoint as_role']);
});
test('asRole: with no role (the session already owns it) nothing is stepped into', async () => {
  const db = fakePg();
  await asRole(db, null, () => db.query('select 1'));
  assert.deepEqual(db.log, ['savepoint as_role', 'select 1', 'release savepoint as_role']);
});
test('the fake is faithful: the old "reset role in finally" shape hides the error, which is the bug asRole fixes', async () => {
  const db = fakePg();
  await db.query('set local role foundation_owner');
  await assert.rejects((async () => { try { await db.query('select 1/0'); } finally { await db.query('reset role'); } })(), /current transaction is aborted/);
});
