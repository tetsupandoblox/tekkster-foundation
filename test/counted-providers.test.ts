// The sign-in providers that count, in every place that names them: the list itself (COUNTED_PROVIDERS), the sign-in rule,
// the sign-up hook, and the ways to sign in that Ostiarch's login page offers. All the same list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COUNTED_PROVIDERS } from '../src/db/index.ts';

const read = (f: string) => readFileSync(f, 'utf8');
const WANT = [...COUNTED_PROVIDERS].sort();
const LOGIN_FILE = 'ostiarch/app/login/LoginButton.tsx';
const LOGIN_BUTTON = read(LOGIN_FILE);
// Supabase's calls that start or finish a sign-in, make an account, or add a sign-in to one.
const WAY = 'signInWith\\w+|signInAnonymously|verifyOtp|linkIdentity|signUp';

// The providers on the one marked line of a file.
function marked(file: string): string[] {
  const lines = read(file).split('\n').filter((l) => l.includes('THE PROVIDERS THAT COUNT'));
  assert.equal(lines.length, 1, `${file} has one marked line`);
  const list = /\bin \(('\w+'(?:, '\w+')*)\) -- THE PROVIDERS THAT COUNT$/.exec(lines[0])?.[1];
  assert.ok(list, `${file}: the marked line holds a plain list`);
  return list.split(', ').map((p) => p.slice(1, -1)).sort();
}

// The providers a login page offers. Every way to sign in must name its provider in words.
function offered(page: string): string[] {
  const ways = page.match(new RegExp(`\\b(?:${WAY})\\(`, 'g')) ?? [];
  const named = [...page.matchAll(/\bprovider:\s*["'](\w+)["']/g)].map((m) => m[1]);
  assert.ok(ways.length > 0, 'the page offers a way to sign in');
  assert.equal(named.length, ways.length, 'every way to sign in names its provider');
  return [...new Set(named)].sort();
}

test('the sign-in rule counts exactly COUNTED_PROVIDERS', () => {
  assert.deepEqual(marked('db/signin/chokepoints.sql'), WANT);
});

test('the sign-up hook, in the newest migration that defines it, counts exactly COUNTED_PROVIDERS', () => {
  const newest = readdirSync('db/migrations').filter((f) => /^\d{4}_.*\.sql$/.test(f)
    && read(`db/migrations/${f}`).includes('create or replace function foundation.hook_before_user_created(')).sort().pop();
  assert.ok(newest && newest >= '0014', newest);
  assert.deepEqual(marked(`db/migrations/${newest}`), WANT);
});

test("Ostiarch's login page offers exactly COUNTED_PROVIDERS", () => {
  assert.deepEqual(offered(LOGIN_BUTTON), WANT);
});

test("no other file in ostiarch's app, components or lib starts a sign-in, makes an account or links a sign-in", () => {
  const files = ['ostiarch/app', 'ostiarch/components', 'ostiarch/lib'].filter((d) => existsSync(d))
    .flatMap((d) => readdirSync(d, { recursive: true }).map((f) => join(d, String(f)))).filter((f) => /\.(ts|tsx|js|jsx|mjs)$/.test(f));
  assert.ok(files.length > 5, `only ${files.length} files were seen`);
  assert.deepEqual(files.filter((f) => new RegExp(`\\b(?:${WAY})\\b`).test(read(f))), [LOGIN_FILE]);
});

test('a login page with a Microsoft button does not match, however the button is written', () => {
  const start = LOGIN_BUTTON.indexOf('const { error } = await createBrowserSupabase()'), end = LOGIN_BUTTON.indexOf('});', start) + 3;
  assert.ok(start > 0 && end > start);
  const call = LOGIN_BUTTON.slice(start, end);
  const second = LOGIN_BUTTON.replace(call, () => `${call}\n    ${call.replace('"google"', '"azure"')}`);
  assert.deepEqual(offered(second), ['azure', 'google']);
  assert.notDeepEqual(offered(second), WANT);
  assert.deepEqual(offered(second.replace('signInWithOAuth', 'linkIdentity')), ['azure', 'google']);
  const shared = LOGIN_BUTTON.replace('provider: "google"', 'provider');
  assert.throws(() => offered(shared), /every way to sign in names its provider/);
});
