// Is the app on the foundation, and ONLY on the foundation, for sign-in? Run by every app's preflight.
// Code-only: needs no secrets, so it can run anywhere (spec §15.1, build tier).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type CheckResult, lineCollector } from './types.ts';
import { appCodeFiles, readText } from './files.ts';

const PIN = /^github:tetsupandoblox\/tekkster-foundation#v(\d+\.\d+\.\d+)$/;
const DIRECT_SSR = /from\s+['"]@supabase\/ssr['"]|import\(\s*['"]@supabase\/ssr['"]\s*\)/;
const LOCAL_COPY = /\b(?:function|const|let|var)\s+(?:sharedCookieOptions|SHARED_COOKIE_NAME|memberFor)\b/;

export function checkFoundationInstall(appRoot: string): CheckResult {
  const c = lineCollector();
  const json = (f: string) => { try { return JSON.parse(readText(join(appRoot, f))); } catch { return null; } };

  const pin = String(json('package.json')?.dependencies?.['tekkster-foundation'] ?? '');
  const pinned = PIN.exec(pin)?.[1] ?? null;
  c.expect(`package.json pins tekkster-foundation to a release tag${pinned ? ` (v${pinned})` : ''}`, pinned !== null);

  const installed = json('node_modules/tekkster-foundation/package.json')?.version ?? null;
  // With no pin, item 1 already failed; this item then only asks that some foundation is installed (one cause, one ❌).
  c.expect(`the installed foundation is that version (installed: ${installed ?? 'none'})`, installed !== null && (pinned === null || installed === pinned));

  c.expect('next.config.ts lists tekkster-foundation in transpilePackages',
    /transpilePackages\s*:\s*\[[^\]]*['"]tekkster-foundation['"]/.test(readText(join(appRoot, 'next.config.ts'))));

  const files = appCodeFiles(appRoot);
  const direct = files.filter((f) => DIRECT_SSR.test(readText(join(appRoot, f))));
  c.expect(`no app file imports @supabase/ssr directly (${files.length} files checked)${direct.length ? `: ${direct.join(', ')}` : ''}`, direct.length === 0);

  const copies = files.filter((f) => LOCAL_COPY.test(readText(join(appRoot, f))));
  c.expect(`no local copy of the sign-in helpers${copies.length ? `: ${copies.join(', ')}` : ''}`, copies.length === 0);

  c.expect('lib/shared-cookie.ts is gone (the foundation holds the only copy)', !existsSync(join(appRoot, 'lib/shared-cookie.ts')));

  return c.result('foundation installed (shared sign-in from tekkster-foundation)');
}
