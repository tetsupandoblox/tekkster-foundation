// The re-review r2's six minors (final fix wave 3, 10 Dec 2026). Pure: no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const PEOPLE = { owner: 'o@t.example.com', admin: 'a@t.example.com', member: 'm@t.example.com', stranger: 's@t.example.com' };

// ---- M4: a line comment in one statement cannot hide the statements after it ----

test('M4: a trailing -- comment ends at its own statement; the next statement still runs', async () => {
  const { snapshot } = await import('../src/checks/snapshot.ts');
  const sent: string[] = [];
  const db = { query: async (sql: string) => {
    sent.push(sql);
    if (/relowner/.test(sql)) return { rows: [{ o: 'postgres' }] };
    if (/^select id from/.test(sql)) return { rows: [{ id: '00000000-0000-0000-0000-000000000001' }] };
    return { rows: [] };
  } } as never;
  await snapshot(db, [{ name: 'a', visitor: 'member', sql: ['set local role {tableOwner} -- step into the owner', 'select 1 as r -- the question'] }], PEOPLE);
  const batch = sent.find((q) => /^savepoint snapshot_probe/.test(q))!;
  // What Postgres would execute: a line comment runs to the end of its LINE. Take each away, then split on ";".
  const executed = batch.split('\n').map((l) => l.replace(/--.*$/, '')).join('\n').split(';').map((s) => s.trim()).filter(Boolean);
  assert.deepEqual(executed.slice(-2), ['set local role postgres', 'select 1 as r'], 'both statements survive their own comments');
  assert.ok(executed.some((s) => /^set local role authenticated$/.test(s)), "the visitor's role is set");
});

// ---- M6: Supabase Queues' two schemas ----

test('M6: pgmq and pgmq_public (Supabase Queues) are reserved, owned or read', async () => {
  const { policyProblems } = await import('../src/db/fence.ts');
  for (const s of ['pgmq', 'pgmq_public', 'PGMQ']) {
    assert.equal(policyProblems({ own: ['palimpath', s], reads: [] }).length, 1, `own ${s}`);
    assert.equal(policyProblems({ own: ['palimpath'], reads: [s] }).length, 1, `reads ${s}`);
  }
});
