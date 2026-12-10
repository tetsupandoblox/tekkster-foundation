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

// ---- M2: on live, a probe that differs because the database refused it names the refusal's code ----

import { verifyHandover, type HandoverSuite } from '../src/db/verified-handover.ts';
import { OWNERSHIP } from '../db/roles/ownership.ts';
const suite = (owner: HandoverSuite['owner']): HandoverSuite =>
  ({ owner, people: PEOPLE, world: async () => {}, probes: [{ name: `${owner} p`, visitor: 'server', sql: 'select 1' }] });
const ALL3 = [suite('foundation'), suite('palimpath'), suite('vehiclecomparo')];
const recorder = () => ({ query: async () => ({ rows: [] }) }) as never;
async function refusalFor(before: unknown, after: unknown, showValues: boolean): Promise<string> {
  let n = 0;
  const snapshotFn = async () => (n++ % 2 === 0 ? { other: [{ r: 1 }], 'settings cap probe': before } : { other: [{ r: 1 }], 'settings cap probe': after }) as Record<string, unknown>;
  try { await verifyHandover(recorder(), { map: OWNERSHIP, suites: ALL3, showValues, snapshotFn }); } catch (e) { return (e as Error).message; }
  throw new Error('did not refuse');
}

test('M2: a probe refused with 40001 or 55P03 shows only that code on live, never an answer', async () => {
  for (const code of ['40001', '55P03']) {
    const asked = await refusalFor([{ secret: 'hidden-value' }], { error: code }, false);
    assert.match(asked, new RegExp(`^handover refused, nothing written: 1 of foundation's probes answer differently after the handover: settings cap probe \\(after: database error ${code}\\)$`));
    const before = await refusalFor({ error: code }, [{ secret: 'hidden-value' }], false);
    assert.match(before, new RegExp(`settings cap probe \\(before: database error ${code}\\)$`));
    assert.doesNotMatch(before + asked, /hidden-value/);
  }
});

test("M2: a foundation raise's words (which can carry a name) and ordinary differences stay hidden on live", async () => {
  const raise = await refusalFor([{ r: 1 }], { error: 'P0001', message: 'guest someone@x.example is not allowed' }, false);
  assert.match(raise, /: settings cap probe$/);
  assert.doesNotMatch(raise, /someone|P0001/);
  const plain = await refusalFor([{ r: 1 }], [{ r: 2 }], false);
  assert.match(plain, /: settings cap probe$/);
});

// ---- M3: the timing words say what each phase holds ----

import { readFileSync } from 'node:fs';
test('M3: the phrasebook and the command say "brief locks" between the windows, name partial maps, and never say "nothing held"', () => {
  const doc = readFileSync(new URL('../docs/database.md', import.meta.url), 'utf8');
  const l3 = doc.slice(doc.indexOf('### L3.'), doc.indexOf('### L4.'));
  assert.match(l3, /only brief, not absent/);
  assert.match(l3, /25 to 30 seconds/);
  assert.match(l3, /one app\. On live every trial moves both apps/);
  assert.match(l3, /real owner's own guest-list row is held for the whole check/);
  assert.match(l3, /sign-in can fail too/);
  assert.doesNotMatch(l3 + readFileSync(new URL('../src/db/verified-handover.ts', import.meta.url), 'utf8'), /nothing held|answer normally|nothing of the\s+(\/\/\s*)?visitors/);
  const cli = readFileSync(new URL('../src/db/roles-cli.ts', import.meta.url), 'utf8');
  assert.match(cli, /25 to 30 seconds, signed-in visitors of both sites wait; between those, only brief locks/);
});

// ---- M1: the way back after L4's merge is a fixed, named point, not main ----

test("M1: the runner's refusal names the tag that marks main before L4's merge (main pins 0.6.0 after it), for apps and the foundation", async () => {
  const { ledgerOwnerProblem, WAY_BACK_TAG } = await import('../src/db/app-migrate.ts');
  assert.equal(WAY_BACK_TAG, 'before-migration-safety');
  const app = ledgerOwnerProblem('ops.applied_migrations', 'vehiclecomparo', 'postgres')!;
  assert.match(app, /git checkout before-migration-safety && npm install && npm run db:migrate/);
  const fnd = ledgerOwnerProblem('foundation.applied_migrations', 'foundation', 'postgres')!;
  assert.match(fnd, /git checkout before-migration-safety/);
  assert.match(fnd, /no new foundation migration can be applied until the handover is redone/);
  for (const m of [app, fnd]) {
    assert.match(m, /docs\/database\.md, "Undo after L4"/);
    assert.doesNotMatch(m, /from main\b|git checkout main/, 'main pins 0.6.0 once L4 has merged it');
  }
});

test('M1: the phrasebook tags main before the merge, and the undo after L4 uses the tag, never main', () => {
  const doc = readFileSync(new URL('../docs/database.md', import.meta.url), 'utf8');
  const l4 = doc.slice(doc.indexOf('### L4.'), doc.indexOf('### If something says no'));
  const merge = l4.indexOf('**Then, with your go, merge');
  const undo = l4.indexOf('**Undo after L4.**');
  assert.ok(merge > 0 && undo > merge);
  const undoText = l4.slice(undo);
  const tag = l4.indexOf('git fetch origin && git tag before-migration-safety origin/main');
  assert.ok(tag > 0 && tag < merge, "GitHub's main is tagged first, before the merge moves it");
  assert.match(l4.slice(0, merge), /cd ~\/tetsuapps\/VehicleComparo && git fetch origin && git tag before-migration-safety origin\/main/, 'in VehicleComparo');
  assert.match(l4.slice(0, merge), /cd ~\/tetsuapps\/MapsInteractiveFun && git fetch origin && git tag before-migration-safety origin\/main/, 'in Palimpath');
  assert.match(undoText, /detached HEAD/, "the undo says git's detached-HEAD message is expected");
  assert.match(undoText, /git checkout before-migration-safety && npm install && npm run db:migrate/);
  assert.match(undoText, /no new foundation migration/i);
  assert.match(doc, /names any other code, stop and tell Boswell/, 'an unknown refusal code means stop');
  assert.doesNotMatch(undoText, /git checkout main/);
});

test('M2: the L3 refusal note names both codes the owner can now see, and says running it again is safe', () => {
  const doc = readFileSync(new URL('../docs/database.md', import.meta.url), 'utf8');
  const l3 = doc.slice(doc.indexOf('### L3.'), doc.indexOf('### L4.'));
  assert.match(l3, /names `40001` or `55P03`/);
  assert.match(l3, /\(database error 40001\)/);
  assert.match(l3, /lock wait ran out/);
});
