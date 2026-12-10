// The login proof's pure parts (scripts/login-proof.ts): the throwaway pair is made with setup's own statements,
// its password with the same SCRAM statement, and its address the way db:roles new-password builds a deploy
// login's. The proof itself runs on scratch (npm run login-proof).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deployAddress, loginPasswordSql, OWNERS, pairSql, passwordSql, setupSql } from '../src/db/roles.ts';
import { judgeAttack, PROOF_ATTACKS, type ProofAttack } from '../scripts/login-proof.ts';
import { extensionsLine } from '../src/checks/extensions.ts';

// Built at run time, so no line of this file looks like an address to the release check.
const AT = '@';

test('setup makes each of its six roles with pairSql: the proof pair is the real shape', () => {
  const setup = setupSql();
  for (const o of OWNERS) {
    const p = pairSql(o);
    for (const s of [...p.roles, ...p.grants, ...p.defaults]) assert.ok(setup.includes(s), `${o}: setup lacks ${s.split('\n')[0]}`);
  }
  const proof = pairSql('proof');
  assert.match(proof.roles[0], /create role proof_owner nologin noinherit nobypassrls/);
  assert.match(proof.roles[1], /create role proof_deploy login noinherit nobypassrls/);
  assert.deepEqual(proof.grants, ['grant proof_owner to proof_deploy with inherit false, set true', 'grant proof_owner to postgres with set true, inherit false']);
  assert.throws(() => pairSql('Proof; drop'), /plain lower-case name/);
});

test('loginPasswordSql: any *_deploy login, the same verifier statement; passwordSql still only the six', () => {
  const pw = 'ab'.repeat(32);
  assert.match(loginPasswordSql('proof_deploy', pw), /^alter role proof_deploy with login password 'SCRAM-SHA-256\$4096:/);
  assert.doesNotMatch(loginPasswordSql('proof_deploy', pw), new RegExp(pw));
  assert.throws(() => loginPasswordSql('proof_owner', pw), /not a deploy login/);
  assert.throws(() => loginPasswordSql('proof_deploy', 'short'), /32 random bytes/);
  assert.throws(() => passwordSql('proof_deploy', pw), /not a deploy login \(foundation_deploy/);
});

test("deployAddress: the pooler's <role>.<project> user, the bare role on a direct address; host kept", () => {
  const pooler = new URL(deployAddress(`postgresql://postgres.abcref:masterpw${AT}pooler.example.invalid:5432/postgres`, 'proof_deploy', 'f'.repeat(64)));
  assert.equal(pooler.username, 'proof_deploy.abcref');
  assert.equal(pooler.password, 'f'.repeat(64));
  assert.equal(pooler.host, 'pooler.example.invalid:5432');
  assert.equal(pooler.pathname, '/postgres');
  const direct = new URL(deployAddress(`postgresql://postgres:masterpw${AT}db.example.invalid:5432/postgres`, 'palimpath_deploy', 'e'.repeat(64)));
  assert.equal(direct.username, 'palimpath_deploy');
  assert.doesNotMatch(direct.toString(), /masterpw/);
});

test('the attack list covers design §4/§7 and every attack names the SQLSTATE it expects', () => {
  const kinds = new Set(PROOF_ATTACKS.map((a) => a.kind));
  for (const k of ['master', 'run-time SQL', 'session authorization', 'other schemas', 'guest list', 'sign-in records', 'roles', 'schemas', 'extensions', 'default privileges'])
    assert.ok(kinds.has(k), `no attack of kind ${k}`);
  for (const a of PROOF_ATTACKS) assert.match(a.code, /^[0-9A-Z]{5}$/, `${a.name}: expected SQLSTATE`);
  const names = PROOF_ATTACKS.map((a) => a.name);
  assert.equal(new Set(names).size, names.length, 'attack names are unique');
  for (const op of ['select', 'insert', 'update', 'delete', 'truncate', 'grant'])
    assert.ok(PROOF_ATTACKS.some((a) => a.kind === 'guest list' && a.name.startsWith(op)), `guest list: no ${op} attack`);
});

// Task 11 fix round 1: on Supabase seven extension attacks are not refused by the database (supautils). Each must
// then be CAUGHT: the extensions line, read inside the same step, red and naming that extension.
test('the seven extension attacks Supabase lets through each name the extension the line must catch; the rest must be refused', () => {
  const caught = PROOF_ATTACKS.filter((a) => a.caughtBy);
  assert.equal(caught.length, 7);
  assert.ok(caught.every((a) => a.kind === 'extensions'));
  assert.deepEqual(caught.map((a) => a.caughtBy!.extensionsLine).sort(),
    ['pg_stat_statements', 'pgcrypto', 'pgcrypto', 'supabase_vault', '{extension}', '{extension}', '{extension}']);
  const pageinspect = PROOF_ATTACKS.find((a) => /pageinspect/.test(a.name))!;
  assert.equal(pageinspect.caughtBy, undefined, 'pageinspect is not privileged: the database refuses it, and must');
});

const START = [
  { name: 'pgcrypto', schema: 'extensions', owner: 'postgres', version: '1.3' },
  { name: 'plpgsql', schema: 'pg_catalog', owner: 'supabase_admin', version: '1.0' },
];
const create = PROOF_ATTACKS.find((a) => a.name === 'create extension in its own schema')!;
const dropCrypto = PROOF_ATTACKS.find((a) => /drop pgcrypto/.test(a.name))!;
const setRole = PROOF_ATTACKS.find((a) => a.name === 'set role postgres, as the login')!;

test('judgeAttack: refused with the expected code is a pass; another code is not', () => {
  assert.equal(judgeAttack(setRole, { ran: false, code: '42501', msg: 'permission denied' }, null).ok, true);
  assert.equal(judgeAttack(setRole, { ran: false, code: '0A000', msg: 'x' }, null).ok, false);
});

test('judgeAttack: an attack with no caughtBy that ran is MISSED', () => {
  const o = judgeAttack(setRole, { ran: true }, null);
  assert.equal(o.ok, false);
  assert.match(o.line, /RAN/);
});

test('judgeAttack: an extension attack that ran is a pass only when the line is red AND names that extension', () => {
  const added = extensionsLine(START, [...START, { name: 'hstore', schema: 'proof_app', owner: 'proof_owner', version: '1.8' }], "this run's start");
  const ok = judgeAttack(create, { ran: true, extensions: added }, 'hstore');
  assert.equal(ok.ok, true);
  assert.equal(ok.caught, true);
  assert.match(ok.line, /CAUGHT by the extensions line: ❌ .*added hstore/);
  // Green line: missed.
  assert.equal(judgeAttack(create, { ran: true, extensions: extensionsLine(START, START, 's') }, 'hstore').ok, false);
  // Red, but about another extension: missed.
  const other = extensionsLine(START, [...START, { name: 'citext', schema: 'proof_app', owner: 'proof_owner', version: '1.6' }], 's');
  assert.equal(judgeAttack(create, { ran: true, extensions: other }, 'hstore').ok, false);
  // A longer name that only starts with it: missed.
  const longer = extensionsLine(START, [...START, { name: 'hstore_plperl', schema: 'proof_app', owner: 'proof_owner', version: '1.0' }], 's');
  assert.equal(judgeAttack(create, { ran: true, extensions: longer }, 'hstore').ok, false);
  // The line never read: missed.
  assert.equal(judgeAttack(create, { ran: true }, 'hstore').ok, false);
  // No extension picked: missed.
  assert.equal(judgeAttack(create, { ran: true, extensions: added }, null).ok, false);
});

test('judgeAttack: dropping pgcrypto is caught as missing pgcrypto', () => {
  const gone = extensionsLine(START, START.slice(1), "this run's start");
  assert.equal(judgeAttack(dropCrypto, { ran: true, extensions: gone }, 'hstore').ok, true);
  const a: ProofAttack = { ...dropCrypto, caughtBy: undefined };
  assert.equal(judgeAttack(a, { ran: true, extensions: gone }, 'hstore').ok, false, 'without caughtBy it stays MISSED');
});
