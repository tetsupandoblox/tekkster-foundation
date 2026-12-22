// The route-gate and no-keys checks of ostiarch/scripts, proven on small made-up app folders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { checkRouteGate, checkNoKeys, checkFoundationCopyFresh, checkSecurityHeaders, checkStepDownTakesOnlyApp } from '../ostiarch/scripts/gate-check.ts';
import { PUBLIC_PATHS, EXACT_PUBLIC_PATHS, DOOR_ROUTES } from '../ostiarch/lib/door.ts';
import { scanAnswers } from '../ostiarch/lib/answer-scan.ts';

const PROXY = `import { proxySession } from "tekkster-foundation/proxy";
import { memberFor } from "tekkster-foundation/member";
import { decide } from "@/lib/door";
export async function proxy(request) { const session = proxySession(request);
  const { signedIn, member } = await memberFor(session.supabase); decide({}); }
export const config = { matcher: ["/((?!_next/static/|_next/image|favicon\\\\.ico$).*)"] };
`;
function app(routes: string[], proxy = PROXY) {
  const root = mkdtempSync(join(tmpdir(), 'ostiarch-gate-'));
  for (const r of routes) { const f = join(root, 'app', r === '/' ? '' : r, r.startsWith('/auth/') ? 'route.ts' : 'page.tsx'); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, 'export {}\n'); }
  writeFileSync(join(root, 'proxy.ts'), proxy);
  return root;
}
const all = [...PUBLIC_PATHS, ...EXACT_PUBLIC_PATHS, ...DOOR_ROUTES];

test('route gate: green when every route is listed and the proxy uses the door', () => {
  const root = app(all); try { const r = checkRouteGate(root); assert.ok(r.ok, r.lines.join('\n')); assert.match(r.lines.join('\n'), /\d+ routes/); } finally { rmSync(root, { recursive: true }); }
});
test('route gate: an exact public address is named as one, and a path below it is checked to be closed', () => {
  const root = app(all);
  try {
    const { lines } = checkRouteGate(root);
    for (const r of EXACT_PUBLIC_PATHS) {
      assert.ok(lines.includes(`✅ ${r} is listed (public (this exact address))`), lines.join('\n'));
      assert.ok(lines.includes(`✅ ${r}: signed out is let through (public)`));
      assert.ok(lines.includes(`✅ ${r}/x: signed out goes to /login (only the exact address is public)`));
    }
    assert.ok(lines.includes('✅ /login is listed (public)'));
  } finally { rmSync(root, { recursive: true }); }
});
test('route gate: red for a page below an exact public address that nobody listed, and for the address with no page', () => {
  for (const routes of [[...all, '/api/keepalive/x'], all.filter((x) => x !== '/api/keepalive')]) {
    const root = app(routes); try { const r = checkRouteGate(root); assert.ok(!r.ok); assert.match(r.lines.join('\n'), /❌ \/api\/keepalive/); } finally { rmSync(root, { recursive: true }); }
  }
});
test('route gate: red for a page nobody listed', () => {
  const root = app([...all, '/secret']); try { const r = checkRouteGate(root); assert.ok(!r.ok); assert.match(r.lines.join('\n'), /❌.*\/secret/); } finally { rmSync(root, { recursive: true }); }
});
test('route gate: red for a listed route with no page', () => {
  const root = app(all.filter((x) => x !== '/privacy')); try { const r = checkRouteGate(root); assert.ok(!r.ok); assert.match(r.lines.join('\n'), /❌.*\/privacy/); } finally { rmSync(root, { recursive: true }); }
});
test('route gate: red when the proxy skips the door or narrows the matcher', () => {
  for (const bad of [PROXY.replace('decide({})', ''), PROXY.replace('proxySession(request)', 'null'), PROXY.replace('_next/static/|', '')]) {
    const root = app(all, bad); try { assert.ok(!checkRouteGate(root).ok); } finally { rmSync(root, { recursive: true }); }
  }
});
test('no keys: green on a clean folder, with a count', () => {
  const root = app(all); try { const r = checkNoKeys(root); assert.ok(r.ok); assert.match(r.lines.join('\n'), /✅ \d+ files/); } finally { rmSync(root, { recursive: true }); }
});
test('no keys: red for each forbidden word, but node_modules is not read', () => {
  const words = ['SUPABASE_' + 'DB_URL', 'SERVICE_' + 'ROLE', 'service' + '_role', 'SUPABASE_' + 'SERVICE', 'postgres' + '://x', 'postgresql' + '://x'];
  for (const w of words) {
    const root = app(all); writeFileSync(join(root, 'lib.ts'), `const a = "${w}";\n`);
    mkdirSync(join(root, 'node_modules/x'), { recursive: true }); writeFileSync(join(root, 'node_modules/x/i.js'), 'SERVICE_' + 'ROLE');
    try { const r = checkNoKeys(root); assert.ok(!r.ok, w); assert.equal(r.lines.filter((l) => l.startsWith('❌')).length, 1, w); } finally { rmSync(root, { recursive: true }); }
  }
});

// M4: route kinds the check could not see before.
const withExtra = (extra: (root: string) => void) => { const root = app(all); extra(root); return root; };
const put = (root: string, rel: string) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), 'export {}\n'); };
test('route gate: red for a .js / .jsx / .mjs route file nobody listed', () => {
  for (const f of ['app/hidden/page.jsx', 'app/hidden/page.js', 'app/hidden/route.js', 'app/hidden/route.mjs']) {
    const root = withExtra((r) => put(r, f)); try { const r = checkRouteGate(root); assert.ok(!r.ok, f); assert.match(r.lines.join('\n'), /❌.*\/hidden/, f); } finally { rmSync(root, { recursive: true }); }
  }
});
test('route gate: red on @slot and (.) (..) (...) intercepting folders, naming the folder', () => {
  for (const f of ['app/@modal/page.tsx', 'app/account/@side/page.tsx', 'app/(.)photo/page.tsx', 'app/account/(..)login/page.tsx', 'app/(...)x/page.tsx']) {
    const root = withExtra((r) => put(r, f)); try { const r = checkRouteGate(root); assert.ok(!r.ok, f); assert.match(r.lines.join('\n'), /❌ app\/\S*(@|\()/, f); } finally { rmSync(root, { recursive: true }); }
  }
});
test('route gate: red on a pages/ directory or a middleware file, and an ordinary (group) folder is read as its plain route', () => {
  for (const f of ['pages/index.tsx', 'src/pages/x.js', 'middleware.ts', 'src/middleware.js']) {
    const root = withExtra((r) => put(r, f)); try { const r = checkRouteGate(root); assert.ok(!r.ok, f); } finally { rmSync(root, { recursive: true }); }
  }
  const root = app(all); put(root, 'app/(site)/extra/page.tsx');
  try { const r = checkRouteGate(root); assert.match(r.lines.join('\n'), /❌ \/extra has a page/); } finally { rmSync(root, { recursive: true }); }
});

// I1: the installed copy must match the folder above.
function repo() {
  const top = mkdtempSync(join(tmpdir(), 'ostiarch-fresh-'));
  for (const [rel, text] of [['src/a.ts', 'A1'], ['src/sub/b.ts', 'B1'], ['db/migrations/0001.sql', 'M1']]) { mkdirSync(dirname(join(top, rel)), { recursive: true }); writeFileSync(join(top, rel), text); }
  const root = join(top, 'ostiarch'); mkdirSync(root);
  const inst = join(root, 'node_modules/tekkster-foundation'); mkdirSync(inst, { recursive: true });
  cpSync(join(top, 'src'), join(inst, 'src'), { recursive: true }); cpSync(join(top, 'db'), join(inst, 'db'), { recursive: true });
  return { top, root, inst };
}
test('fresh copy: green with a count when src/ and db/ match', () => {
  const { top, root } = repo(); try { const r = checkFoundationCopyFresh(root); assert.ok(r.ok, r.lines.join('\n')); assert.match(r.lines.join('\n'), /✅ 3 files/); } finally { rmSync(top, { recursive: true }); }
});
test('fresh copy: red, naming the file and "npm run refresh-foundation", for a changed, new or deleted file', () => {
  const edits: [string, (t: string, i: string) => void][] = [
    ['changed', (t) => writeFileSync(join(t, 'src/sub/b.ts'), 'B2')],
    ['new above', (t) => writeFileSync(join(t, 'db/new.sql'), 'x')],
    ['deleted above', (t) => rmSync(join(t, 'src/a.ts'))],
    ['stale in db', (t) => writeFileSync(join(t, 'db/migrations/0001.sql'), 'M2')],
    ['edited copy', (_t, i) => writeFileSync(join(i, 'src/a.ts'), 'A9')],
  ];
  for (const [what, edit] of edits) {
    const { top, root, inst } = repo(); edit(top, inst);
    try { const r = checkFoundationCopyFresh(root); assert.ok(!r.ok, what); assert.match(r.lines.join('\n'), /❌ \S+\.(ts|sql) .*run npm run refresh-foundation in ostiarch\//, what); } finally { rmSync(top, { recursive: true }); }
  }
});
test('fresh copy: red when nothing is installed', () => {
  const { top, root, inst } = repo(); rmSync(inst, { recursive: true });
  try { const r = checkFoundationCopyFresh(root); assert.ok(!r.ok); assert.match(r.lines.join('\n'), /run npm run refresh-foundation in ostiarch\//); } finally { rmSync(top, { recursive: true }); }
});
test('fresh copy: green "skipped" outside the foundation repo (no ../src)', () => {
  const top = mkdtempSync(join(tmpdir(), 'ostiarch-alone-')); const root = join(top, 'ostiarch'); mkdirSync(root);
  try { const r = checkFoundationCopyFresh(root); assert.ok(r.ok); assert.match(r.lines.join('\n'), /✅ skipped: not inside the foundation repo/); } finally { rmSync(top, { recursive: true }); }
});

// ── npm run refresh-foundation: the command the red line names ──
test('refresh-foundation: the script is wired in package.json and points at a file that exists', () => {
  const pkg = JSON.parse(readFileSync(new URL('../ostiarch/package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.scripts['refresh-foundation'], 'node scripts/refresh-foundation.mjs');
  assert.ok(existsSync(new URL('../ostiarch/scripts/refresh-foundation.mjs', import.meta.url)));
});
test('refresh-foundation: removes the installed copy and nothing else, then installs once', async () => {
  const { refreshFoundation, installedCopy } = await import('../ostiarch/scripts/refresh-foundation.mjs');
  const { top, root, inst } = repo();
  try {
    mkdirSync(join(root, 'node_modules', 'other'), { recursive: true }); writeFileSync(join(root, 'node_modules', 'other', 'x.js'), 'x');
    writeFileSync(join(root, 'package.json'), '{}');
    const calls: string[] = [];
    const code = refreshFoundation(root, (r: string) => { calls.push(r); assert.ok(!existsSync(inst), 'the copy is gone before the install'); return 0; });
    assert.equal(code, 0); assert.deepEqual(calls, [root]);
    assert.ok(existsSync(join(root, 'node_modules', 'other', 'x.js'))); assert.ok(existsSync(join(root, 'package.json'))); assert.ok(existsSync(join(top, 'src')));
    assert.equal(installedCopy(root), inst);
    assert.equal(refreshFoundation(root, () => 7), 7, 'a copy that is already gone is fine, and the install code is passed on');
  } finally { rmSync(top, { recursive: true }); }
});

// Final review I3: HSTS, as Palimpath sends it. Green on Ostiarch's real next.config.ts; red once the header is weakened or gone.
test('security headers: the real ostiarch/next.config.ts sends HSTS with includeSubDomains', () => {
  const r = checkSecurityHeaders(join(import.meta.dirname, '..', 'ostiarch'));
  assert.ok(r.ok, r.lines.join('\n'));
});
test('security headers: sabotage: red without includeSubDomains, with a shorter max-age, or with no header', () => {
  const real = readFileSync(join(import.meta.dirname, '..', 'ostiarch', 'next.config.ts'), 'utf8');
  for (const bad of [real.replace('; includeSubDomains', ''), real.replace('63072000', '300'), real.replace(/.*Strict-Transport-Security.*\n/, '')]) {
    assert.notEqual(bad, real);
    const root = mkdtempSync(join(tmpdir(), 'ostiarch-hsts-'));
    writeFileSync(join(root, 'next.config.ts'), bad);
    try { const r = checkSecurityHeaders(root); assert.ok(!r.ok); assert.match(r.lines.join('\n'), /❌.*Strict-Transport-Security/); } finally { rmSync(root, { recursive: true }); }
  }
});

// Final review minor 5: check 7 against the real file, so dropping it from scripts/check.ts is not the only guard.
// The red cases are in ostiarch/lib/step-down-scan.test.ts (made-up sources).
test('step down: the real ostiarch/app/account/actions.ts passes check 7', () => {
  const r = checkStepDownTakesOnlyApp(join(import.meta.dirname, '..', 'ostiarch'));
  assert.ok(r.ok, r.lines.join('\n'));
  assert.ok(r.lines.length > 1, 'the scan found lines to check');
});

// Answering a request always refreshes People & Roles, My account and the tab count, accepted or refused (F11).
// The red cases are in ostiarch/lib/answer-scan.test.ts (made-up sources).
test('answers: the real ostiarch/app/actions.ts revalidates at the top of decideRequest, abstainRequest and handOver', () => {
  const lines = scanAnswers(readFileSync(join(import.meta.dirname, '..', 'ostiarch', 'app', 'actions.ts'), 'utf8'));
  assert.equal(lines.length, 6);
  for (const l of lines) assert.ok(l.ok, l.label);
});
