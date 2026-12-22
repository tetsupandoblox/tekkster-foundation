// The checks every app runs (install) and the release check (nothing personal). Each fixture is built in a
// temp folder at test time: committed fixtures couldn't hold node_modules (git-ignored). Strings that the
// release check itself would flag are assembled at runtime, so this file stays clean.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { checkFoundationInstall, checkNothingPersonal } from '../src/checks/index.ts';

function folder(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'tf-'));
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), body);
  }
  return root;
}

const goodApp: Record<string, string> = {
  'package.json': JSON.stringify({ dependencies: { 'tekkster-foundation': 'github:tetsupandoblox/tekkster-foundation#v0.1.0' } }),
  'package-lock.json': JSON.stringify({ packages: { 'node_modules/tekkster-foundation': { version: '0.1.0', resolved: 'git+ssh://git' + '@' + 'github.com/tetsupandoblox/tekkster-foundation.git#' + 'a'.repeat(40) } } }),
  'node_modules/tekkster-foundation/package.json': JSON.stringify({ version: '0.1.0' }),
  'next.config.ts': "const c = { transpilePackages: ['tekkster-foundation'] }; export default c;",
  'proxy.ts': "import { proxySession } from 'tekkster-foundation/proxy';\nimport { sharedCookieOptions } from 'tekkster-foundation/cookie';",
  'node_modules/other/x.ts': "import { createServerClient } from '@supabase/ssr'; export function sharedCookieOptions() {}",
};
const sabotage: Record<string, Record<string, string>> = {
  'pin missing': { 'package.json': JSON.stringify({ dependencies: {} }) },
  'version mismatch': { 'node_modules/tekkster-foundation/package.json': JSON.stringify({ version: '0.2.0' }) },
  'no transpilePackages': { 'next.config.ts': 'export default {};' },
  'direct @supabase/ssr import': { 'lib/x.ts': "import { createServerClient } from '@supabase/ssr';" },
  'a local sharedCookieOptions': { 'lib/y.ts': 'export function sharedCookieOptions(h: string) { return h; }' },
  'a leftover lib/shared-cookie.ts': { 'lib/shared-cookie.ts': '// old' },
};

test('install: a good app passes all 7', () => {
  const r = checkFoundationInstall(folder(goodApp));
  assert.ok(r.ok, r.lines.join('\n'));
  assert.equal(r.lines.filter((l) => l.startsWith('✅')).length, 7);
});
for (const [name, change] of Object.entries(sabotage))
  test(`install: sabotage "${name}" gives exactly one ❌`, () => {
    const r = checkFoundationInstall(folder({ ...goodApp, ...change }));
    assert.ok(!r.ok);
    assert.equal(r.lines.filter((l) => l.startsWith('❌')).length, 1, r.lines.join('\n'));
  });

const fakeEmail = 'someone' + '@' + 'zorbmail.test';
const fakeJwt = 'eyJ' + 'hbGciOiJIUzI1NiJ9' + '.payload.sig';
const words = 'zorblax\n';
function personal(files: Record<string, string>) {
  const root = folder(files);
  try { return checkNothingPersonal(root, Object.keys(files).filter((f) => f !== '.private-words')); } finally { rmSync(root, { recursive: true }); }
}

test('personal: clean files pass, with positive counts', () => {
  const r = personal({ '.private-words': words, 'a.md': 'by ' + 'x' + '@' + 'users.noreply.github.com and ' + 'y' + '@' + 'example.com' });
  assert.ok(r.ok, r.lines.join('\n'));
  assert.ok(r.lines.some((l) => /1 files? scanned/.test(l)));
});
const leaks: Record<string, Record<string, string>> = {
  'a personal email': { 'a.md': `mail ${fakeEmail}` },
  'a JWT': { 'a.ts': `const k = '${fakeJwt}';` },
  'a secret key': { 'a.ts': `const k = '${'sb_' + 'secret_'}abc123';` },
  'an env file': { '.env.local': 'X=1' },
  'a private word': { 'a.md': 'thanks, Zorblax!' },
};
for (const [name, files] of Object.entries(leaks))
  test(`personal: catches ${name}, never printing it`, () => {
    const r = personal({ '.private-words': words, ...files });
    assert.ok(!r.ok);
    const out = r.lines.join('\n');
    assert.ok(!out.includes(fakeEmail) && !out.includes(fakeJwt) && !/zorblax/i.test(out), out);
  });
// One named role address is ours and public on purpose; the rest of its domain is still caught (owner's decision, 21 Dec 2026).
const role = 'notices' + '@' + 'tekkster.works';
test('personal: the named role address passes, in any capitals', () => {
  const r = personal({ '.private-words': words, 'a.md': `mail ${role} or ${role.toUpperCase()}, or <${role}>.` });
  assert.ok(r.ok, r.lines.join('\n'));
});
for (const near of ['someone' + '@' + 'tekkster.works', 'x' + role, 'x.' + role, 'x+' + role, role + '.example.net', role + '.zorbmail.test', 'notices' + '@' + 'mail.tekkster.works', 'notices' + '@' + 'zorbmail.test',
  // One more character straight before it makes it another address, whatever that character is.
  "o'" + role, 'zorb/' + role, 'zo\u00eb' + role, 'zorb\u0663' + role, 'zoe\u0308' + role, "zorb!'" + role])
  test(`personal: an address that only looks like the role address is caught (${near.replace('@', ' at ')})`, () => {
    const r = personal({ '.private-words': words, 'a.md': `mail ${near} today` });
    assert.equal(r.lines.filter((l) => l.startsWith('❌')).length, 1, r.lines.join('\n'));
    assert.ok(!r.lines.join('\n').includes(near));
  });
test('personal: the named role address passes in quotes, in code and after a setting\'s name', () => {
  const r = personal({ '.private-words': words, 'a.md': [`'${role}'`, `"${role}"`, `\`${role}\``, `(${role})`, `mailto:${role}`, `FROM=${role}`, `from='${role}'`, `**${role}**`].join('\n') });
  assert.ok(r.ok, r.lines.join('\n'));
});
test('personal: a missing .private-words list is itself a ❌', () => {
  const r = personal({ 'a.md': 'hello' });
  assert.ok(!r.ok);
});
