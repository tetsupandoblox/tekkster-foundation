// Task 8: how db:foundation logs in. The choice is pure; the deploy path refuses the master address before
// connecting; the package's db:roles script runs roles-cli.ts directly; the secret scanner knows the two new
// variable names. Strings the scanner would flag are assembled at run time, so this file stays clean.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import type pg from 'pg';
import { applyFoundationAsDeploy, chooseFoundationLogin, DEPLOY_VAR, ledgerFingerprintState, MASTER_VAR } from '../src/db/foundation-run.ts';
import { checkNothingPersonal, hasSecret, isAllowedEmail, personalEmailsIn } from '../src/checks/personal.ts';

// ---- which login ----

const both = { master: true, deploy: true };
test('fingerprinted ledger + deploy address: the foundation login, even when master is also set', () => {
  assert.deepEqual(chooseFoundationLogin('fingerprinted', both), { use: 'deploy', variable: DEPLOY_VAR });
  assert.deepEqual(chooseFoundationLogin('fingerprinted', { master: false, deploy: true }), { use: 'deploy', variable: DEPLOY_VAR });
});
test('fingerprinted ledger, no deploy address: refused, naming it, never falling back to master', () => {
  const r = chooseFoundationLogin('fingerprinted', { master: true, deploy: false });
  assert.ok('refuse' in r && r.refuse.includes(DEPLOY_VAR));
});
test('no fingerprints yet: master (L1-L2), even when a deploy address is also set', () => {
  assert.deepEqual(chooseFoundationLogin('not-yet', both), { use: 'master', variable: MASTER_VAR });
  assert.deepEqual(chooseFoundationLogin('not-yet', { master: true, deploy: false }), { use: 'master', variable: MASTER_VAR });
});
test('no fingerprints yet and no master address: refused', () => {
  const r = chooseFoundationLogin('not-yet', { master: false, deploy: true });
  assert.ok('refuse' in r && r.refuse.includes(MASTER_VAR));
});
test('could not look (no master): the deploy login if set, otherwise refused', () => {
  assert.deepEqual(chooseFoundationLogin('unknown', { master: false, deploy: true }), { use: 'deploy', variable: DEPLOY_VAR });
  assert.ok('refuse' in chooseFoundationLogin('unknown', { master: false, deploy: false }));
});

test("could not look (no master) and master set but no deploy address: refused, never the master", () => {
  const r = chooseFoundationLogin('unknown', { master: true, deploy: false });
  assert.ok('refuse' in r && r.refuse.includes(DEPLOY_VAR));
  assert.deepEqual(chooseFoundationLogin('unknown', { master: true, deploy: true }), { use: 'deploy', variable: DEPLOY_VAR });
});

// ---- what the ledger looks like (ledgerFingerprintState), on a scripted stand-in for the connection ----

// readable: 'always' | 'as-owner' (plain reads are refused until "set local role foundation_owner") | 'never'.
function fakeLedger(o: { hasColumn: boolean; missing?: number; readable?: 'always' | 'as-owner' | 'never' }) {
  const log: string[] = [];
  let owner = false;
  const refuse = () => Object.assign(new Error('permission denied for schema foundation (host db.secret.supabase.co at 10.1.2.3:5432)'), { code: '42501' });
  const client = { async query(sql: string) {
    log.push(sql);
    if (/^set local role foundation_owner/.test(sql)) { owner = true; return { rows: [] }; }
    if (/^(begin|rollback)/.test(sql)) { if (/^rollback/.test(sql)) owner = false; return { rows: [] }; }
    const readable = o.readable ?? 'always';
    if (readable === 'never' || (readable === 'as-owner' && !owner)) throw refuse();
    if (/pg_attribute/.test(sql)) return { rows: [{ c: o.hasColumn }] };
    if (/count\(\*\)/.test(sql)) return { rows: [{ missing: o.missing ?? 0 }] };
    throw new Error('unexpected query: ' + sql);
  } };
  return { db: client as unknown as pg.Client, log };
}
test('ledger state: no fingerprint column (or no ledger) is not-yet', async () => {
  assert.equal(await ledgerFingerprintState(fakeLedger({ hasColumn: false }).db), 'not-yet');
});
test('ledger state: column present and empty is fingerprinted; every row fingerprinted is fingerprinted', async () => {
  assert.equal(await ledgerFingerprintState(fakeLedger({ hasColumn: true, missing: 0 }).db), 'fingerprinted');
});
test('ledger state: a mixed ledger (some rows without a fingerprint) is not-yet', async () => {
  assert.equal(await ledgerFingerprintState(fakeLedger({ hasColumn: true, missing: 2 }).db), 'not-yet');
});
test('ledger state: master refused at the first query (no schema usage) is retried stepped into foundation_owner, not thrown', async () => {
  const { db, log } = fakeLedger({ hasColumn: true, missing: 0, readable: 'as-owner' });
  assert.equal(await ledgerFingerprintState(db), 'fingerprinted');
  assert.ok(log.some((q) => /set local role foundation_owner/.test(q)));
});
test('ledger state: unreadable even as the owner is unknown, never a raw error, and the reason shows no address', async () => {
  const notes: string[] = [];
  assert.equal(await ledgerFingerprintState(fakeLedger({ hasColumn: true, readable: 'never' }).db, (w) => notes.push(w)), 'unknown');
  assert.equal(notes.length, 1);
  assert.match(notes[0], /permission denied for schema foundation/);
  assert.doesNotMatch(notes[0], /supabase|10\.1\.2\.3/);
});
test('ledger state: it only reads (every query sits inside a read-only transaction that is rolled back)', async () => {
  const { db, log } = fakeLedger({ hasColumn: true, missing: 0 });
  await ledgerFingerprintState(db);
  assert.equal(log[0], 'begin read only');
  assert.equal(log.at(-1), 'rollback');
});

// ---- the deploy path refuses a master address (before connecting: the port is unreachable) ----

async function withEnv(vars: Record<string, string>, body: () => Promise<void>) {
  const cwd = process.cwd(), saved: Record<string, string | undefined> = {};
  const empty = mkdtempSync(join(tmpdir(), 'tf-env-'));
  for (const k of Object.keys(vars)) saved[k] = process.env[k];
  Object.assign(process.env, vars);
  process.chdir(empty);   // no .env.local to load
  try { await body(); } finally {
    process.chdir(cwd);
    rmSync(empty, { recursive: true });
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}
test('db:foundation deploy path: the master address in the foundation variable is refused, naming no address', async () => {
  await withEnv({ [DEPLOY_VAR]: 'postgresql://postgres.abc:pw@127.0.0.1:1/postgres' }, async () => {
    const err = await applyFoundationAsDeploy({ version: '0.6.0' }).then(() => null, (e: Error) => e);
    assert.ok(err && /master account/.test(err.message), err?.message);
    assert.doesNotMatch(err.message, /127\.0\.0\.1|pw/);
  });
});
test("db:foundation deploy path: an app's deploy login in the foundation variable is refused", async () => {
  await withEnv({ [DEPLOY_VAR]: 'postgresql://palimpath_deploy.abc:pw@127.0.0.1:1/postgres' }, async () => {
    await assert.rejects(applyFoundationAsDeploy({ version: '0.6.0' }), /another owner's/);
  });
});
test('db:foundation deploy path: the foundation login itself gets past the address check (and then fails to reach the unreachable port)', async () => {
  await withEnv({ [DEPLOY_VAR]: 'postgresql://foundation_deploy.abc:pw@127.0.0.1:1/postgres' }, async () => {
    const err = await applyFoundationAsDeploy({ version: '0.6.0' }).then(() => null, (e: Error) => e);
    assert.ok(err && !/master account|another owner|not a deploy login/.test(err.message), err?.message);
  });
});

// ---- the package's db:roles script runs roles-cli.ts directly ----

test('every db:roles script runs roles-cli.ts directly (a wrapper would exit 0 doing nothing: roles-cli only runs when it is the entry file)', () => {
  const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts as Record<string, string>;
  const rolesScripts = Object.entries(scripts).filter(([name, cmd]) => name === 'db:roles' || /roles-cli/.test(cmd));
  assert.ok(rolesScripts.some(([name]) => name === 'db:roles'), 'package.json has no db:roles script');
  for (const [name, cmd] of rolesScripts)
    assert.match(cmd, /^tsx (?:\S*\/)?src\/db\/roles-cli\.ts(?: |$)/, `${name} must be "tsx …src/db/roles-cli.ts", got: ${cmd}`);
});

// ---- the secret scanner knows the two migration variable names ----

// '@' is assembled at run time, so no fixture here looks like an email address to the scanner.
const AT = String.fromCharCode(64);
const name = (prefix: string) => `${prefix}MIGRATE` + '_DATABASE_URL';
function leaks(body: string): boolean {
  const root = mkdtempSync(join(tmpdir(), 'tf-'));
  try {
    mkdirSync(dirname(join(root, 'a.md')), { recursive: true });
    writeFileSync(join(root, 'a.md'), body);
    writeFileSync(join(root, '.private-words'), 'zorblax\n');
    return checkNothingPersonal(root, ['a.md']).lines.some((l) => l.startsWith('❌') && /keys or sign-in tokens/.test(l));
  } finally { rmSync(root, { recursive: true }); }
}
test('the secret scanner catches either migration variable with an address after it', () => {
  for (const n of [name(''), name('FOUNDATION_')]) {
    assert.ok(hasSecret(`${n}=postgresql://u:p${AT}db.abc.pooler.supabase.com:5432/postgres`), n);
    assert.ok(hasSecret(`${n}: "postgres://u:p${AT}db.abc.pooler.supabase.com:5432/postgres"`), n);
    assert.ok(leaks(`export ${n}=postgresql://u:p${AT}db.abc.pooler.supabase.com:5432/postgres\n`), `${n} via the file check`);
  }
});
test('the secret scanner leaves the names alone in prose, and an empty placeholder', () => {
  assert.ok(!hasSecret(`set ${name('')} in .env.local`));
  assert.ok(!hasSecret(`${name('FOUNDATION_')}=<paste it here>`));
});
test('the secret scanner lets made-up fixture addresses through: loopback, localhost, example and .invalid hosts', () => {
  for (const host of ['127.0.0.1:1', 'localhost:5432', 'db.projref.example:5432', 'example.invalid:5432', 'example.com'])
    assert.ok(!hasSecret(`${name('')}: 'postgresql://postgres.abc:pw${AT}${host}/postgres'`), host);
  // ...but a host that merely contains the word is not exempt.
  assert.ok(hasSecret(`${name('')}=postgresql://u:p${AT}myexample.co:5432/postgres`));
  assert.ok(hasSecret(`${name('')}=postgresql://u:p${AT}db.notinvalid:5432/postgres`));
});
test('the scanner exemption is anchored at the end of the host: a reserved name as the START of a real host is flagged', () => {
  for (const host of ['127.0.0.1.nip.io', 'localhost.real.com', 'example.com.attacker.net', 'foo.invalid.real.com', 'example.org.evil.io'])
    for (const tail of [':5432/postgres', '/postgres', ''])
      assert.ok(hasSecret(`${name('')}=postgresql://u:p${AT}${host}${tail}`), host + tail);
});
test('reserved names (.invalid, .example) are never personal email addresses; real-looking ones still are', () => {
  assert.ok(isAllowedEmail(`pw${AT}example.invalid`) && isAllowedEmail(`s3cret${AT}db.projref.example`));
  assert.deepEqual(personalEmailsIn(`mail pw${AT}example.invalid or someone${AT}real-domain.org`), [`someone${AT}real-domain.org`]);
  assert.ok(!isAllowedEmail(`someone${AT}notinvalid`) && !isAllowedEmail(`x${AT}myexample.com`));
});
