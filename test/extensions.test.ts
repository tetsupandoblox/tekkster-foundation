// The extensions line (Task 11 fix round 1; design §4): the database's extensions (name, schema, owner, version)
// are the recorded ones. On Supabase any login can create, move and drop the platform's privileged extensions
// (supautils runs them as its superuser), and the database can't refuse it: this line is what catches it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  extensionDifferences, extensionsAdvice, extensionsLine, RECORDED_EXTENSIONS, RECORDED_EXTENSIONS_FILE, readRecordedExtensions,
  recordedExtensionsFor, rememberScratchExtensions, serializeExtensions, type Extension,
} from '../src/checks/extensions.ts';
import { checkMigrationSafety } from '../src/checks/migration-safety.ts';
import { OWNERSHIP } from '../db/roles/ownership.ts';

const PGCRYPTO: Extension = { name: 'pgcrypto', schema: 'extensions', owner: 'postgres', version: '1.3' };
const PLPGSQL: Extension = { name: 'plpgsql', schema: 'pg_catalog', owner: 'supabase_admin', version: '1.0' };
const VAULT: Extension = { name: 'supabase_vault', schema: 'vault', owner: 'supabase_admin', version: '0.3.1' };
const BASE = [PGCRYPTO, PLPGSQL, VAULT];

test('the same extensions: green, with both counts', () => {
  const l = extensionsLine(BASE, [...BASE].reverse(), 'db/extensions.json');
  assert.equal(l.ok, true);
  assert.match(l.label, /the database's extensions are the recorded ones \(3 seen, 3 recorded in db\/extensions\.json\)/);
});

test('each kind of change is named: added, missing, moved, re-owned, re-versioned', () => {
  const actual: Extension[] = [
    { ...PGCRYPTO, schema: 'proof_app' },                 // moved
    { ...PLPGSQL, owner: 'proof_owner' },                 // re-owned
    { name: 'hstore', schema: 'proof_app', owner: 'proof_owner', version: '1.8' }, // added
  ];
  const recorded = [...BASE, { ...PGCRYPTO, name: 'pg_stat_statements', version: '1.10' }];
  const actualWithVersion = [...actual, { ...recorded[3], version: '1.11' }];  // re-versioned
  const d = extensionDifferences(recorded, actualWithVersion);
  assert.deepEqual(d, [
    'added hstore (schema proof_app, owner proof_owner, version 1.8)',
    're-versioned pg_stat_statements: 1.10 → 1.11',
    'moved pgcrypto: schema extensions → proof_app',
    're-owned plpgsql: supabase_admin → proof_owner',
    'missing supabase_vault (was schema vault, owner supabase_admin, version 0.3.1)',
  ]);
  const l = extensionsLine(recorded, actualWithVersion, 'x');
  assert.equal(l.ok, false);
  for (const name of ['hstore', 'pgcrypto', 'pg_stat_statements', 'plpgsql', 'supabase_vault']) assert.match(l.label, new RegExp(name));
});

test('positive counts: seeing no extension, or recording none, is red', () => {
  assert.equal(extensionsLine(BASE, [], 'x').ok, false);
  assert.equal(extensionsLine([], [], 'x').ok, false);
  assert.match(extensionsLine([], [], 'x').label, /0 seen, 0 recorded/);
});

test('the recorded list is committed, sorted, and holds names, schemas, owners and versions only', () => {
  assert.ok(RECORDED_EXTENSIONS.length >= 1, 'at least one extension recorded');
  const raw = JSON.parse(readFileSync(RECORDED_EXTENSIONS_FILE, 'utf8'));
  for (const e of raw) {
    assert.deepEqual(Object.keys(e).sort(), ['name', 'owner', 'schema', 'version']);
    for (const v of Object.values(e)) assert.match(String(v), /^[A-Za-z0-9_.-]+$/, 'a plain name or version, nothing else');
  }
  const names = RECORDED_EXTENSIONS.map((e) => e.name);
  assert.deepEqual(names, [...names].sort());
  assert.ok(names.includes('plpgsql'), 'plpgsql is in every Postgres database');
  // What the refresh command writes is byte-identical to the committed file (so a refresh with no change is no diff).
  assert.equal(serializeExtensions(RECORDED_EXTENSIONS), readFileSync(RECORDED_EXTENSIONS_FILE, 'utf8'));
});

test('readRecordedExtensions: loud when malformed', () => {
  const d = mkdtempSync(join(tmpdir(), 'tf-ext-'));
  writeFileSync(join(d, 'bad.json'), JSON.stringify([{ name: 'x' }]));
  assert.throws(() => readRecordedExtensions(join(d, 'bad.json')), /name, schema, owner and version/);
});

test('which list a database is judged against: scratch → what it had when this run opened it; any other → the committed file', () => {
  const live = {} as never, scratch = {} as never;
  assert.deepEqual(recordedExtensionsFor(live), { list: RECORDED_EXTENSIONS, source: 'db/extensions.json' });
  rememberScratchExtensions(scratch, [PLPGSQL]);
  assert.deepEqual(recordedExtensionsFor(scratch), { list: [PLPGSQL], source: "the scratch database's own list when this run opened it" });
});

// A fake catalog: the role count is 0 (before L1), and pg_extension answers with `exts`.
function fakeDb(exts: Extension[]) {
  const asked: string[] = [];
  return { asked, db: { query: async (sql: string) => { asked.push(sql); return { rows: /pg_extension/.test(sql) ? exts : [{ n: '0' }] }; } } };
}

test('checkMigrationSafety: the extensions line comes first, even before L1, judged against the committed list', async () => {
  const { db } = fakeDb(RECORDED_EXTENSIONS);
  const r = await checkMigrationSafety(db as never, OWNERSHIP);
  assert.equal(r.ok, true);
  assert.match(r.lines[0], /^✅ the database's extensions are the recorded ones/);
  assert.match(r.lines[1], /not set up yet/);
});

test('checkMigrationSafety: an added extension turns the check red before L1, naming it', async () => {
  const { db } = fakeDb([...RECORDED_EXTENSIONS, { name: 'hstore', schema: 'palimpath', owner: 'palimpath_owner', version: '1.8' }]);
  const r = await checkMigrationSafety(db as never, OWNERSHIP);
  assert.equal(r.ok, false);
  assert.match(r.lines[0], /^❌ .*added hstore \(schema palimpath, owner palimpath_owner/);
});

test('checkMigrationSafety: an explicit list wins (the login proof judges its own login\'s view against the start)', async () => {
  const { db } = fakeDb([PLPGSQL]);
  const r = await checkMigrationSafety(db as never, OWNERSHIP, { extensions: { list: [PLPGSQL], source: 'this run\'s start' } });
  assert.equal(r.ok, true);
  assert.match(r.lines[0], /1 seen, 1 recorded in this run's start/);
});

// ---- final review M2: a version-only change is red, with its own calm words; anything else keeps the alarm ----
test('M2: only re-versioned → still red, says "platform update" and names the refresh; never the alarm', () => {
  const bumped = BASE.map((e, i) => (i === 0 ? { ...e, version: e.version + '.1' } : e));
  const l = extensionsLine(BASE, bumped, 'db/extensions.json');
  assert.equal(l.ok, false, 'still red: the list must be refreshed and released');
  assert.match(l.label, /re-versioned .*only new version numbers, most likely a Supabase platform update.*npm run db:extensions/);
  assert.doesNotMatch(l.label, /tell Boswell/);
});
test('M2: added, missing, moved or re-owned (alone or with a version change) keeps the alarm', () => {
  const variants = [
    [...BASE, { name: 'dblink', schema: 'extensions', owner: 'postgres', version: '1.2' }],
    BASE.slice(1),
    BASE.map((e, i) => (i === 0 ? { ...e, schema: 'public' } : e)),
    BASE.map((e, i) => (i === 0 ? { ...e, owner: 'someone', version: e.version + '.1' } : e)),
  ];
  for (const v of variants) {
    const l = extensionsLine(BASE, v, 'x');
    assert.equal(l.ok, false);
    assert.match(l.label, /stop and tell Boswell/);
    assert.doesNotMatch(l.label, /platform update/);
  }
  assert.equal(extensionsAdvice([]), '');
});
