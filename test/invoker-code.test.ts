// Look before writing as master (foundation 0.8.2, Task 8): where verifyHandover calls the guard, and what a refusal says.
// Pure: no database. The catalog half (each route found, the trap never firing) is in scripts/scratch-security0012.ts, section 7.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HANDOVER_PRECONDITION } from '../src/db/roles.ts';
import { verifyHandover, type HandoverSuite } from '../src/db/verified-handover.ts';
import { invokerCodeReachable, refuseIfInvokerCodeReachable } from '../src/checks/index.ts';
import { OWNERSHIP } from '../db/roles/ownership.ts';

const PEOPLE = { owner: 'o@t.example.com', admin: 'a@t.example.com', member: 'm@t.example.com', stranger: 's@t.example.com' };
const suite = (owner: HandoverSuite['owner']): HandoverSuite =>
  ({ owner, people: PEOPLE, world: async (db) => { await db.query(`-- world ${owner}`); }, probes: [{ name: `${owner} p`, visitor: 'server', sql: 'select 1' }] });
const ALL3 = [suite('foundation'), suite('palimpath'), suite('vehiclecomparo')];
const same = async () => ({ 'a probe': [{ r: true }] });
const GUARD = /^-- invoker code reachable from app tables/;
const FOUND = 'function ops.x() runs with the writer\'s rights (not security definer), reached by trigger t on ops.y (vehiclecomparo)';

function fake(found: string[]) {
  const calls: { sql: string; params?: unknown[] }[] = [];
  const db = { query: async (sql: string, params?: unknown[]) => { calls.push({ sql, params }); return { rows: GUARD.test(sql) ? found.map((line) => ({ line })) : [] }; } } as never;
  return { calls, db };
}

test('verifyHandover asks the guard once, after the precondition and before the first world', async () => {
  const f = fake([]);
  await verifyHandover(f.db, { map: OWNERSHIP, suites: ALL3, showValues: false, snapshotFn: same });
  const sqls = f.calls.map((c) => c.sql);
  const guard = sqls.map((s, i) => (GUARD.test(s) ? i : -1)).filter((i) => i >= 0);
  assert.equal(guard.length, 1, 'once');
  assert.equal(sqls[0], HANDOVER_PRECONDITION);
  assert.ok(guard[0] < sqls.indexOf('-- world foundation'), 'before the first world');
});

test('verifyHandover refuses, naming what the guard found, and builds no world', async () => {
  const f = fake([FOUND]);
  await assert.rejects(verifyHandover(f.db, { map: OWNERSHIP, suites: ALL3, showValues: false, snapshotFn: same }),
    (e: Error) => /^handover refused, nothing written: not writing as master: this code would run with master's rights/.test(e.message) && e.message.includes(FOUND));
  assert.ok(!f.calls.some((c) => /^-- world /.test(c.sql)), 'no world');
  assert.ok(!f.calls.some((c) => /^savepoint /.test(c.sql)), 'no suite started');
});

test("the guard judges the apps' tables by the ownership map, never the foundation's, and says so in its query", async () => {
  const f = fake([]);
  assert.deepEqual(await invokerCodeReachable(f.db), []);
  const q = f.calls.find((c) => GUARD.test(c.sql))!;
  const [schemas, , publics, , roles] = q.params as string[][];
  assert.deepEqual([...schemas].sort(), ['ops', 'palimpath', 'palimpath_ops']);
  assert.ok(publics.includes('settings') && !publics.includes('members'), "VehicleComparo's tables, not the guest list");
  assert.deepEqual([...roles].sort(), ['palimpath_deploy', 'palimpath_owner', 'vehiclecomparo_deploy', 'vehiclecomparo_owner']);
  assert.doesNotMatch(q.sql, /relowner/, 'never asks who owns a table now');
  const builtins = (q.params as string[][])[6];
  for (const b of ['query_to_xml(', 'query_to_xmlschema(', 'query_to_xml_and_xmlschema(', 'ts_stat(text)', 'ts_stat(text, text)', 'ts_rewrite(tsquery, text)', 'table_to_xml(', 'set_config(text, text, boolean)'])
    assert.ok(builtins.some((s) => s.startsWith('pg_catalog.') && s.includes(b)), `refused built-in ${b}`);
  assert.match(q.sql, /where true -- every type a column uses/, 'every column type is linked, not only domains');
  assert.match(q.sql, /where true -- every type a route's expression uses/, "the types a route's expression uses are followed too");
  assert.match(q.sql, /where true -- every type an index expression column stores/, "the types an index's expression columns store are followed too");
  for (const b of ['pg_input_is_valid(text, text)', 'pg_input_error_info(text, text)', 'domain_in(cstring, oid, integer)', 'array_in(cstring, oid, integer)',
    'record_in(cstring, oid, integer)', 'range_in(cstring, oid, integer)', 'multirange_in(cstring, oid, integer)'])
    assert.ok(builtins.includes(`pg_catalog.${b}`), `refused built-in ${b}`);
  assert.match(q.sql, /' :funcid ' \|\| b\.oid::text/, "the refused built-ins are found by oid in each route's stored tree (Postgres keeps no pg_depend link to them)");
  for (const route of ['pg_range', 'pg_trigger', 'pg_attrdef', 'pg_constraint', 'pg_index', 'pg_rewrite', 'pg_policy', 'contypid', 'pg_depend', 'pg_operator', 'pg_cast', "prokind = 'a'", 'prosecdef', "deptype = 'e'"])
    assert.ok(q.sql.includes(route), route);
  assert.doesNotMatch(q.sql, /prosrc|pg_get_functiondef|pg_get_expr/, 'never reads text');
});

test('refuseIfInvokerCodeReachable names each one', async () => {
  await refuseIfInvokerCodeReachable(fake([]).db);
  await assert.rejects(refuseIfInvokerCodeReachable(fake([FOUND, 'operator ops.===(integer, integer) belongs to vehiclecomparo']).db),
    /these 2 pieces of code .*reached by trigger t on ops\.y.*operator ops\.===/);
});
