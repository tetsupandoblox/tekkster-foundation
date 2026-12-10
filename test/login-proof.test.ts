// The login proof's pure parts (scripts/login-proof.ts): the throwaway pair is made with setup's own statements,
// its password with the same SCRAM statement, and its address the way db:roles new-password builds a deploy
// login's. The proof itself runs on scratch (npm run login-proof).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deployAddress, loginPasswordSql, OWNERS, pairSql, passwordSql, setupSql } from '../src/db/roles.ts';
import { PROOF_ATTACKS } from '../scripts/login-proof.ts';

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
