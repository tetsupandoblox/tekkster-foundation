// Ostiarch's own route-gate and no-keys checks (Ruling D: here for phase 1; a later move into the foundation's checks).
// Modelled on Palimpath's gate check: every route is on the public list or behind proxy.ts's door, and the proxy
// really does ask the foundation who is there. House style: positive counts, one line per item, green only if every line is.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, resolve, sep } from 'node:path';
import { DOOR_ROUTES, EXACT_PUBLIC_PATHS, PUBLIC_PATHS, decide } from '../lib/door.ts';
import { scanStepDown } from '../lib/step-down-scan.ts';

export type Result = { name: string; ok: boolean; lines: string[] };
function collector(name: string) {
  const lines: string[] = [];
  return { lines, expect: (l: string, ok: boolean) => void lines.push(`${ok ? '✅' : '❌'} ${l}`), result: (): Result => ({ name, ok: lines.length > 0 && lines.every((l) => l.startsWith('✅')), lines }) };
}
const SKIP = new Set(['node_modules', '.next', '.git']);
function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(join(dir, e.name), out); } else out.push(join(dir, e.name));
  }
  return out;
}

const ROUTE_FILE = /^(page|route)\.(tsx|ts|jsx|js|mjs)$/;

// Route shapes this check cannot judge. Rather than miss a page, it goes red on their presence:
// @slot folders and (.)/(..)/(...) intercepting folders (they serve addresses a folder name does not show),
// a pages/ directory (the older router), and a middleware file (Next 16 uses proxy.ts).
export function unsupportedRouteShapes(root: string): string[] {
  const out: string[] = [];
  const appDir = join(root, 'app');
  if (existsSync(appDir)) {
    const dirs = new Set<string>();
    for (const f of walk(appDir)) { const p = relative(appDir, f).split(sep).slice(0, -1); p.forEach((_, i) => dirs.add(p.slice(0, i + 1).join('/'))); }
    for (const d of [...dirs].sort()) {
      const last = d.split('/').pop() as string;
      if (last.startsWith('@')) out.push(`app/${d} is a parallel-route slot (@folder); this check cannot tell which address it serves`);
      if (/^\(\.{1,3}\)/.test(last)) out.push(`app/${d} is an intercepting folder; this check cannot tell which address it serves`);
    }
  }
  for (const base of ['', 'src']) {
    if (existsSync(join(root, base, 'pages'))) out.push(`${join(base, 'pages')}/ is the older pages router; Ostiarch's routes live in app/ only`);
    if (base && existsSync(join(root, base, 'app'))) out.push(`${base}/app/ exists; Ostiarch's routes live in app/ only`);
    for (const m of ['middleware.ts', 'middleware.js', 'middleware.mjs'])
      if (existsSync(join(root, base, m))) out.push(`${join(base, m)} exists; the door is proxy.ts only`);
  }
  return out;
}

// Every page / route file under app/, as the address it serves ("(group)" folders add nothing).
export function routesOnDisk(root: string): string[] {
  const appDir = join(root, 'app');
  if (!existsSync(appDir)) return [];
  return walk(appDir)
    .map((f) => relative(appDir, f).split(sep))
    .filter((p) => ROUTE_FILE.test(p[p.length - 1]))
    .map((p) => '/' + p.slice(0, -1).filter((s) => !/^\(.*\)$/.test(s)).join('/'))
    .map((r) => (r.length > 1 && r.endsWith('/') ? r.slice(0, -1) : r))
    .sort();
}

export function checkRouteGate(root: string): Result {
  const c = collector('every route is public or behind the door');
  const listed = new Set<string>([...PUBLIC_PATHS, ...EXACT_PUBLIC_PATHS, ...DOOR_ROUTES]);
  const exact = (r: string) => (EXACT_PUBLIC_PATHS as readonly string[]).includes(r);
  const open = (r: string) => (PUBLIC_PATHS as readonly string[]).includes(r) || exact(r);
  const onDisk = routesOnDisk(root);
  for (const r of onDisk) c.expect(listed.has(r) ? `${r} is listed (${exact(r) ? 'public (this exact address)' : open(r) ? 'public' : 'behind the door'})` : `${r} has a page but is not listed in lib/door.ts: the door never judged it`, listed.has(r));
  for (const r of listed) if (!onDisk.includes(r)) c.expect(`${r} is listed in lib/door.ts but has no page (stale list)`, false);

  const odd = unsupportedRouteShapes(root);
  for (const o of odd) c.expect(o, false);

  // The door's answers for the listed routes, signed out and as a stranger.
  for (const r of listed) {
    const isPublic = open(r);
    const out = decide({ path: r, signedIn: false, isGuest: false });
    c.expect(`${r}: signed out ${isPublic ? 'is let through (public)' : 'goes to /login'}`, isPublic ? out.action === 'allow' : out.action === 'redirect' && out.to === '/login');
    if (!isPublic) {
      const stranger = decide({ path: r, signedIn: true, isGuest: false });
      const mayReach = r === '/not-invited' || r === '/auth/signout';
      c.expect(`${r}: a signed-in non-guest ${mayReach ? 'may reach it' : 'goes to /not-invited'}`, mayReach ? stranger.action === 'allow' : stranger.action === 'redirect' && stranger.to === '/not-invited');
    }
  }

  // An exact public address opens itself and nothing below it.
  for (const r of EXACT_PUBLIC_PATHS) {
    const below = decide({ path: `${r}/x`, signedIn: false, isGuest: false });
    c.expect(`${r}/x: signed out goes to /login (only the exact address is public)`, below.action === 'redirect' && below.to === '/login');
  }

  // proxy.ts really is the door.
  const proxy = existsSync(join(root, 'proxy.ts')) ? readFileSync(join(root, 'proxy.ts'), 'utf8') : '';
  c.expect('proxy.ts exists', proxy !== '');
  c.expect('proxy.ts makes its session with proxySession(request)', /proxySession\(request\)/.test(proxy));
  c.expect('proxy.ts asks the foundation who is there (memberFor) straight after', /const session = proxySession\(request\);\s*(?:\/\/[^\n]*\n\s*)*const \{[^}]*\} = await memberFor/.test(proxy));
  c.expect('proxy.ts decides with lib/door (decide)', /\bdecide\(/.test(proxy));
  c.expect('proxy.ts matcher covers every path except Next.js build files and /favicon.ico', proxy.includes('matcher: ["/((?!_next/static/|_next/image|favicon\\\\.ico$).*)"]'));
  c.expect(`${onDisk.length} routes read, ${listed.size} listed${odd.length === 0 ? ', no slots, intercepting folders, pages/ or middleware' : ''}`, onDisk.length > 0);
  return c.result();
}

// Ostiarch holds no service key and no database address (it has the person's own session, the public key, and the
// daily job's password, CRON_SECRET, which opens /api/keepalive and nothing else).
// Built from pieces so this file does not contain the words it hunts for.
const FORBIDDEN: [string, RegExp][] = [
  ['the database address variable', new RegExp('SUPABASE_' + 'DB_URL')],
  ['a service-role key', new RegExp('SERVICE_' + 'ROLE', 'i')],
  ['a service key variable', new RegExp('SUPABASE_' + 'SERVICE')],
  ['a database address', new RegExp('postgres(?:ql)?' + '://', 'i')],
];
const TEXT = /\.(ts|tsx|js|jsx|mjs|cjs|json|md|css|env|example|yml|yaml|html|txt|sql)$|(^|\/)\.env[^/]*$/i;
export function checkNoKeys(root: string): Result {
  const c = collector('Ostiarch holds no service key and no database address');
  let n = 0;
  for (const f of walk(root)) {
    const rel = relative(root, f);
    if (!TEXT.test(rel) && !/\.npmrc$/.test(rel)) continue;
    n++;
    const text = readFileSync(f, 'utf8');
    for (const [what, re] of FORBIDDEN) if (re.test(text)) c.expect(`${rel} mentions ${what}`, false);
  }
  const clean = c.lines.length === 0;
  c.expect(`${n} files read under ostiarch/ (not node_modules or .next)${clean ? ': none mentions a service key or a database address' : ''}`, n > 0);
  return c.result();
}

// The browser is told "always HTTPS, for every sub-address" (HSTS). The shared sign-in cookie reaches every *.tekkster.works
// address, so one plain-HTTP sub-address would be enough to expose it; includeSubDomains closes that. Palimpath sends the
// same header and its preflight pins it. A regex on next.config.ts, exactly as written there (double quotes).
const HSTS = /"Strict-Transport-Security", value: "max-age=63072000; includeSubDomains"/;
export function checkSecurityHeaders(root: string): Result {
  const c = collector('next.config.ts sends the security headers');
  const file = join(root, 'next.config.ts');
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  c.expect('next.config.ts exists', text !== '');
  c.expect('next.config.ts sends always-HTTPS for every sub-address (Strict-Transport-Security: max-age=63072000; includeSubDomains)', HSTS.test(text));
  return c.result();
}

// The installed foundation (ostiarch/node_modules/tekkster-foundation) is a COPY of the folder above (install-links),
// and the checks, tsc and the build all run against that copy. If the foundation's src or db changed since the last
// install, a green result would describe old code. Compare every file the foundation ships and Ostiarch can import
// (src and db) by content hash. Not inside the foundation repo (no ../src, e.g. installed from a tag): skipped, green.
const SHIPPED = ['src', 'db'];
const sha = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');
function hashes(base: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const d of SHIPPED) {
    const dir = join(base, d);
    if (existsSync(dir)) for (const f of walk(dir)) m.set(relative(base, f).split(sep).join('/'), sha(f));
  }
  return m;
}
export function checkFoundationCopyFresh(root: string, above = resolve(root, '..')): Result {
  const c = collector('the installed foundation matches the folder above');
  if (!existsSync(join(above, 'src'))) {
    return { name: c.result().name, ok: true, lines: ['✅ skipped: not inside the foundation repo (no ../src), so there is no folder above to compare with'] };
  }
  const installed = join(root, 'node_modules', 'tekkster-foundation');
  if (!existsSync(installed)) return { name: c.result().name, ok: false, lines: ['❌ tekkster-foundation is not installed: run npm run refresh-foundation in ostiarch/'] };
  const here = hashes(above), copy = hashes(installed);
  const names = [...new Set([...here.keys(), ...copy.keys()])].sort();
  const first = names.find((n) => here.get(n) !== copy.get(n));
  if (first) {
    const why = !copy.has(first) ? 'is missing from the installed copy' : !here.has(first) ? 'is only in the installed copy (deleted above)' : 'differs from the installed copy';
    c.expect(`${first} ${why}: run npm run refresh-foundation in ostiarch/ (${names.filter((n) => here.get(n) !== copy.get(n)).length} files differ)`, false);
  } else c.expect(`${here.size} files in src/ and db/ are identical to the installed copy`, here.size > 0);
  return c.result();
}

// Step down to Member (0.8.0): the server action takes the app and nothing else. The member id comes from memberFor
// on the server and the role is always 'member', so a forged post can't step down someone else or pick another role.
// The scan itself is pure and tested with fixtures (lib/step-down-scan.ts).
export function checkStepDownTakesOnlyApp(root: string): Result {
  const c = collector('Step down to Member takes only the app from the browser');
  const file = join(root, 'app', 'account', 'actions.ts');
  for (const line of scanStepDown(existsSync(file) ? readFileSync(file, 'utf8') : '')) c.expect(line.label, line.ok);
  return c.result();
}
