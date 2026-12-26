// The claims a made-up visitor carries (src/db/claims.ts): the same fields a real session's token has, with how it began.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { claimsFor, COUNTED_PROVIDERS } from '../src/db/index.ts';

const SUB = '00000000-0000-4000-8000-0000000000aa';

test('a made-up signed-in visitor began with a provider sign-in, unless the test says otherwise', () => {
  assert.deepEqual(claimsFor(SUB, 'a@example.com'), { sub: SUB, email: 'a@example.com', role: 'authenticated', amr: [{ method: 'oauth', timestamp: 1 }] });
});

test('the methods are carried in the order given, and none at all is an empty list', () => {
  assert.deepEqual(claimsFor(SUB, 'a@example.com', ['oauth', 'totp']).amr, [{ method: 'oauth', timestamp: 1 }, { method: 'totp', timestamp: 1 }]);
  assert.deepEqual(claimsFor(SUB, 'a@example.com', []).amr, []);
});

test('Google is the provider that counts', () => {
  assert.deepEqual([...COUNTED_PROVIDERS], ['google']);
});

test('claims.ts imports nothing', () => {
  assert.doesNotMatch(readFileSync('src/db/claims.ts', 'utf8'), /^\s*(import|export .* from)\b|\brequire\(|\bimport\(/m);
});

const CHECKS_AND_SCRIPTS = ['src/checks', 'scripts'].flatMap((d) => readdirSync(d).filter((f) => f.endsWith('.ts')).map((f) => `${d}/${f}`));

// Every signed-in visitor the checks and the rehearsals make up is built by claimsFor, never by hand.
test('no check and no rehearsal writes a signed-in visitor\'s claims by hand', () => {
  const byHand: string[] = [];
  let built = 0;
  for (const f of CHECKS_AND_SCRIPTS) readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
    built += line.split('claimsFor(').length - 1;
    // { sub…, email… } with nothing about verifying it: a token's claims, not a sign-in record (those say email_verified).
    if (/(JSON\.stringify\(|claims: |\? |^\s*: )\{ sub\b[^{}]*\bemail\b[^{}]*\}/.test(line) && !/email_verified|Who = |label: /.test(line)) byHand.push(`${f}:${i + 1}`);
    if (/request\.jwt\.claims.*JSON\.stringify\((?!claims)\w+\)/.test(line)) byHand.push(`${f}:${i + 1}`);
  });
  assert.deepEqual(byHand, []);
  assert.ok(built > 20, `only ${built} were seen`);
});

// In words, or as a "provider" its caller must give.
test('every question to the sign-up hook names the provider', () => {
  const unnamed: string[] = [];
  let asked = 0;
  for (const f of CHECKS_AND_SCRIPTS) readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
    if (!/(?<!\w)"?user"?: \{/.test(line)) return;
    asked++;
    if (!/"?app_metadata"?: \{ ?("?provider"?: ['"]google['"]|provider) ?\}/.test(line)) unnamed.push(`${f}:${i + 1}`);
  });
  assert.deepEqual(unnamed, []);
  assert.ok(asked >= 3, `only ${asked} were seen`);
});
