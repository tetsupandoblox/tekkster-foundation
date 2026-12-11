// The migration-safety check knows which stage of the live order the database is at (spec §8): no roles yet, roles set up
// but nothing handed over, a half-done handover, or fully handed over. The stage is judged from counts read off the
// catalog; this is the pure part. (The real database reads are exercised by the scratch tests.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkMigrationSafety, handoverStage } from '../src/checks/migration-safety';
import { OWNERSHIP } from '../db/roles/ownership';
import { BRIDGES, SETUP_BRIDGES, BRIDGES_0006, BRIDGES_0007, BRIDGES_0008 } from '../src/db/bridges';
import { RECORDED_EXTENSIONS } from '../src/checks/extensions';

test('no roles at all: not set up yet', () => {
  assert.equal(handoverStage({ roles: 0, owned: 0, notOwned: 40 }), 'not-set-up');
});
test('roles exist and every mapped object is still master\'s: set up, not handed over', () => {
  assert.equal(handoverStage({ roles: 6, owned: 0, notOwned: 40 }), 'set-up');
});
test('some objects owned by an owner role and some still master\'s: a half-done handover', () => {
  assert.equal(handoverStage({ roles: 6, owned: 3, notOwned: 37 }), 'partial');
  assert.equal(handoverStage({ roles: 6, owned: 39, notOwned: 1 }), 'partial');
});
test('every mapped object owned by its owner role: handed over (the strict check)', () => {
  assert.equal(handoverStage({ roles: 6, owned: 40, notOwned: 0 }), 'handed-over');
});
test('nothing found at all is not mistaken for a pre-handover state: it goes to the strict check, which is red on its own', () => {
  assert.equal(handoverStage({ roles: 6, owned: 0, notOwned: 0 }), 'handed-over');
});
test('the bridge groups: setup\'s and 0006\'s are part of the full list and do not overlap', () => {
  const key = (b: { grantee: string; kind: string; object: string; privilege: string }) => `${b.grantee} ${b.kind} ${b.object} ${b.privilege}`;
  const all = new Set(BRIDGES.map(key));
  assert.ok(SETUP_BRIDGES.length > 0 && BRIDGES_0006.length > 0);
  for (const b of [...SETUP_BRIDGES, ...BRIDGES_0006]) assert.ok(all.has(key(b)), key(b));
  const setup = new Set(SETUP_BRIDGES.map(key));
  for (const b of BRIDGES_0006) assert.ok(!setup.has(key(b)), `${key(b)} is in both groups`);
});
test("0007's bridges: can and can_use, foundation's and the public doorways, for both app owners; in the full list, in no other group", () => {
  const key = (b: { grantee: string; kind: string; object: string; privilege: string }) => `${b.grantee} ${b.kind} ${b.object} ${b.privilege}`;
  const all = new Set(BRIDGES.map(key));
  assert.deepEqual(BRIDGES_0007.map(key).sort(), ['palimpath_owner', 'vehiclecomparo_owner'].flatMap((o) =>
    ['foundation.can(app text, capability text)', 'foundation.can_use(app text)', 'public.can(app text, capability text)', 'public.can_use(app text)']
      .map((f) => `${o} function ${f} EXECUTE`)).sort());
  for (const b of BRIDGES_0007) assert.ok(all.has(key(b)), key(b));
  const earlier = new Set([...SETUP_BRIDGES, ...BRIDGES_0006].map(key));
  for (const b of BRIDGES_0007) assert.ok(!earlier.has(key(b)), `${key(b)} is in two groups`);
});
test("0008's bridges: execute on foundation.declare for both app owners, nothing else; in the full list, in no other group", () => {
  const key = (b: { grantee: string; kind: string; object: string; privilege: string }) => `${b.grantee} ${b.kind} ${b.object} ${b.privilege}`;
  const all = new Set(BRIDGES.map(key));
  assert.deepEqual(BRIDGES_0008.map(key).sort(), ['palimpath_owner', 'vehiclecomparo_owner']
    .map((o) => `${o} function foundation.declare(app text, declaration jsonb) EXECUTE`).sort());
  for (const b of BRIDGES_0008) assert.ok(all.has(key(b)), key(b));
  const earlier = new Set([...SETUP_BRIDGES, ...BRIDGES_0006, ...BRIDGES_0007].map(key));
  for (const b of BRIDGES_0008) assert.ok(!earlier.has(key(b)), `${key(b)} is in two groups`);
});

test('no owner or deploy role at all: the extensions line, then one green line saying so, and nothing else is read (only the app list state and the role count)', async () => {
  const asked: string[] = [];
  const fake = { query: async (sql: string) => { asked.push(sql); return { rows: /pg_extension/.test(sql) ? RECORDED_EXTENSIONS : [{ n: '0' }] }; } };
  const r = await checkMigrationSafety(fake as never, OWNERSHIP);
  assert.equal(r.ok, true);
  assert.equal(r.lines.length, 2);
  assert.match(r.lines[0], /extensions are the recorded ones/);
  assert.match(r.lines[1], /not set up yet/);
  assert.equal(asked.length, 3);
});

test("\"not set up yet\" is judged against the loaded app list: a fourth app's roles count, so the check goes on to judge the database", async () => {
  // Only filemakerclone's roles exist (a made-up fourth app); the three seed apps' do not. The stub stops the run as soon as
  // the check asks for anything after the role count: reaching that stop proves it did not call the database "not set up".
  const asked: string[] = [];
  const fake = { query: async (sql: string, params?: unknown[]) => {
    asked.push(sql);
    if (/pg_extension/.test(sql)) return { rows: RECORDED_EXTENSIONS };
    if (/c\.relname = 'apps'/.test(sql)) return { rows: [{ there: 1, readable: true }] };
    if (/from foundation\.apps/.test(sql)) return { rows: [
      { id: 'foundation', schemas: ['foundation'], public_objects: [], ledger: 'foundation.applied_migrations' },
      { id: 'filemakerclone', schemas: ['filemakerclone'], public_objects: [], ledger: 'filemakerclone.applied_migrations' }] };
    if (/from pg_roles/.test(sql)) return { rows: [{ n: String(((params?.[0] as string[]) ?? []).filter((r) => r === 'filemakerclone_owner').length) }] };
    throw new Error('STOP: asked past the role count');
  } };
  await assert.rejects(checkMigrationSafety(fake as never, OWNERSHIP), /STOP: asked past the role count/);
  assert.ok(asked.some((q) => /from pg_roles/.test(q)));
});
