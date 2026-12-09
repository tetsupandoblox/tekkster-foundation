// Is the app on the foundation, and ONLY on the foundation, for sign-in? Run by every app's preflight.
// Code-only: needs no secrets, so it can run anywhere (spec §15.1, build tier).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type CheckResult, lineCollector } from './types';
import { appCodeFiles, readText } from './files';

const PIN = /^github:tetsupandoblox\/tekkster-foundation#v(\d+\.\d+\.\d+)$/;
// SUNSET(leaving-supabase): an app must not import Supabase's @supabase/ssr itself: the factories are the one door (register entry 1).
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

  // Vercel installs from the lockfile, not from node_modules: a lockfile left on an older version builds that
  // older version even when this Mac's copy is right. (Whether the tag still points at the commit the lockfile
  // names would need the network; release tags are never moved, so that is left to the release ritual.)
  const locked = json('package-lock.json')?.packages?.['node_modules/tekkster-foundation'] as { version?: string; resolved?: string } | undefined;
  const lockCommit = /#([0-9a-f]{40})$/.exec(locked?.resolved ?? '')?.[1];
  c.expect(`the lockfile (what Vercel builds from) holds that version too (locked: ${locked?.version ?? 'none'}${lockCommit ? ` at ${lockCommit.slice(0, 7)}` : ''})`,
    !!locked?.version && !!lockCommit && (pinned === null || locked.version === pinned));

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
