// Ostiarch's checks: run with `npx tsx scripts/check.ts` from ostiarch/. Red (exit 1) if any line is red.
//   1. every route is on the public list or behind the door  2. no file asks the sign-in system who is asking
//   3. no service key and no database address anywhere  4. the types are clean (tsc --noEmit)
//   5. the installed foundation copy matches the foundation folder above (so 1-4 ran against current code)
//   6. next.config.ts sends always-HTTPS for every sub-address (HSTS, includeSubDomains)
//   7. Step down to Member takes only the app from the browser (the member id and the role are the server's)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkAuthStaysInFoundation } from 'tekkster-foundation/checks';
import { checkFoundationCopyFresh, checkNoKeys, checkRouteGate, checkSecurityHeaders, checkStepDownTakesOnlyApp, type Result } from './gate-check.ts';

const root = resolve(import.meta.dirname, '..');

// Ostiarch has no migrations of its own (the foundation owns the database), so the migrations folder given is an empty one.
function authCheck(): Result {
  const empty = mkdtempSync(join(tmpdir(), 'ostiarch-nomigrations-'));
  try { return checkAuthStaysInFoundation(root, { migrationsDir: empty, beforeTheGate: [] }); }
  finally { rmSync(empty, { recursive: true }); }
}

function types(): Result {
  const name = 'the types are clean (npx tsc --noEmit)';
  try {
    execFileSync('npx', ['tsc', '--noEmit'], { cwd: root, stdio: 'pipe', encoding: 'utf8' });
    return { name, ok: true, lines: ['✅ tsc --noEmit: no errors'] };
  } catch (e) {
    const out = String((e as { stdout?: string }).stdout ?? e).split('\n').filter(Boolean).slice(0, 15);
    return { name, ok: false, lines: out.map((l) => `❌ ${l}`) };
  }
}

const results = [checkRouteGate(root), authCheck(), checkNoKeys(root), checkFoundationCopyFresh(root), types(), checkSecurityHeaders(root), checkStepDownTakesOnlyApp(root)];
for (const r of results) {
  console.log(`\n${r.ok ? '✅' : '❌'} ${r.name}`);
  for (const l of r.lines) console.log(`   ${l}`);
}
const bad = results.filter((r) => !r.ok);
console.log(bad.length ? `\n❌ ${bad.length} of ${results.length} checks red` : `\n✅ all ${results.length} checks green`);
process.exit(bad.length ? 1 : 0);
