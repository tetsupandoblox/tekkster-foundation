// The route-gate and no-keys checks of ostiarch/scripts, proven on small made-up app folders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { checkRouteGate, checkNoKeys } from '../ostiarch/scripts/gate-check.ts';
import { PUBLIC_PATHS, DOOR_ROUTES } from '../ostiarch/lib/door.ts';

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
const all = [...PUBLIC_PATHS, ...DOOR_ROUTES];

test('route gate: green when every route is listed and the proxy uses the door', () => {
  const root = app(all); try { const r = checkRouteGate(root); assert.ok(r.ok, r.lines.join('\n')); assert.match(r.lines.join('\n'), /\d+ routes/); } finally { rmSync(root, { recursive: true }); }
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
