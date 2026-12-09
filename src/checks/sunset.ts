// The sunset-register check (migration-safety design §8, layer 1): a workaround that exists only because of where
// we live is never forgotten. Every tag of the form SUNSET(<condition>) in src/, db/ and scripts/ must be named in
// the register under that condition, and every register entry must name a file that still holds its tag. Files
// only; no database. Positive counts: no tags at all, or no entries at all, is red (a check that saw nothing).
//
// Register shape (docs/sunset-register.md): a "## Condition: <condition>" heading, then "### " entries, each with
// one "**Foundation files:**" line of backticked paths. Other lines (app-side files, undo steps) are prose.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { type CheckResult, lineCollector } from './types';

const TAG = /SUNSET\(([a-z][a-z0-9-]*)\)/g;
const SCANNED = ['src', 'db', 'scripts'];
const TEXT = /\.(?:ts|tsx|js|mjs|sql)$/;

export function walk(root: string, rel: string, out: string[]): void {
  const abs = join(root, rel);
  if (!existsSync(abs)) return;
  for (const name of readdirSync(abs)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const r = `${rel}/${name}`;
    if (statSync(join(root, r)).isDirectory()) walk(root, r, out);
    else if (TEXT.test(name)) out.push(r);
  }
}

// condition → the files (relative, forward slashes) that hold a tag for it.
export function tagsIn(root: string): Map<string, Set<string>> {
  const files: string[] = [];
  for (const d of SCANNED) walk(root, d, files);
  const found = new Map<string, Set<string>>();
  for (const f of files) {
    for (const m of readFileSync(join(root, f), 'utf8').matchAll(TAG)) {
      if (!found.has(m[1])) found.set(m[1], new Set());
      found.get(m[1])!.add(f);
    }
  }
  return found;
}

export type RegisterEntry = { title: string; files: string[] };
// condition → its entries, from the register's text.
export function parseRegister(text: string): Map<string, RegisterEntry[]> {
  const out = new Map<string, RegisterEntry[]>();
  for (const section of text.split(/^## /m).slice(1)) {
    const cond = section.match(/^Condition:\s*([a-z][a-z0-9-]*)/)?.[1];
    if (!cond) continue;
    const entries: RegisterEntry[] = [];
    for (const block of section.split(/^### /m).slice(1)) {
      const title = block.split('\n')[0].trim();
      const files = [...block.matchAll(/^\*\*Foundation files:\*\*(.*)$/gm)].flatMap((l) => [...l[1].matchAll(/`([^`]+)`/g)].map((m) => m[1]));
      entries.push({ title, files });
    }
    out.set(cond, [...(out.get(cond) ?? []), ...entries]);
  }
  return out;
}

export function checkSunsetRegister(root: string, registerPath = 'docs/sunset-register.md'): CheckResult {
  const c = lineCollector();
  const tags = tagsIn(root);
  const tagCount = [...tags.values()].reduce((n, s) => n + s.size, 0);
  c.expect(`at least one sunset tag exists in src/, db/ and scripts/ (${tags.size} condition(s), ${tagCount} tagged file(s))`, tagCount > 0);

  const full = join(root, registerPath);
  const text = existsSync(full) ? readFileSync(full, 'utf8') : null;
  c.expect(`the register exists (${registerPath})`, text !== null);
  const register = parseRegister(text ?? '');
  const entryCount = [...register.values()].reduce((n, e) => n + e.length, 0);
  c.expect(`the register has at least one entry (${entryCount} entries under ${register.size} condition(s))`, entryCount > 0);

  for (const [cond, files] of tags) {
    const named = new Set((register.get(cond) ?? []).flatMap((e) => e.files));
    const unnamed = [...files].filter((f) => !named.has(f)).sort();
    c.expect(`every file tagged ${cond} is named in the register (${files.size - unnamed.length}/${files.size}${unnamed.length ? `; missing: ${unnamed.join(', ')}` : ''})`,
      register.has(cond) && unnamed.length === 0);
  }
  for (const [cond, entries] of register) {
    const held = tags.get(cond) ?? new Set<string>();
    const bad: string[] = [];
    for (const e of entries) {
      if (!e.files.length) bad.push(`"${e.title}" names no file`);
      else if (!e.files.some((f) => held.has(f))) bad.push(`"${e.title}" names no file that still holds its tag`);
      else for (const f of e.files) if (!held.has(f)) bad.push(`"${e.title}" names ${f}, which holds no ${cond} tag`);
    }
    c.expect(`every register entry for ${cond} names files that still hold its tag (${entries.length - new Set(bad.map((b) => b.split('"')[1])).size}/${entries.length}${bad.length ? `; ${bad.slice(0, 3).join('; ')}${bad.length > 3 ? ` (+${bad.length - 3})` : ''}` : ''})`,
      bad.length === 0);
  }
  return c.result('sunset register');
}

// ---- The sweep: a second pair of eyes that does not depend on anyone remembering to tag ----
// Looks for Supabase-specific words in src/, db/ and scripts/ (tests and docs are not scanned). A file with a hit
// must hold a leaving-supabase sunset tag or be on the allow-list below. Word boundaries and case-insensitive,
// so "anonymous", "authenticate()" and "authenticated_at" do not hit; "auth.users" and "supabase.auth.getClaims" do.
export const SWEEP_PATTERNS: { name: string; re: RegExp }[] = [
  { name: 'auth. (schema reference)', re: /\bauth\.[a-z_]/i },
  { name: 'authenticated', re: /\bauthenticated\b/i },
  { name: 'anon', re: /\banon\b/i },
  { name: 'service_role', re: /\bservice_role\b/i },
  { name: 'request.jwt.claims', re: /\brequest\.jwt\.claims?\b/i },
  { name: 'supabase_auth_admin', re: /\bsupabase_auth_admin\b/i },
  { name: 'hook_before_user_created', re: /\bhook_before_user_created\b/i },
  // The pooler's login naming as it appears in code: `${role}.${suffix}`, <role>.<project-ref>, postgres.<ref>.
  { name: 'pooler <role>.<project> naming', re: /\$\{role\}\.\$\{|<role>\.<project|\bpostgres\.<(?:ref|project)/i },
  { name: 'supabase-ca.crt', re: /\bsupabase-ca\.crt\b/i },
];
const SWEEP_TAG = /SUNSET\(leaving-supabase\)/;

// Files with a hit that are deliberately not tagged. Each needs a reason. A stale entry (no hit left) is red.
export type SweepAllow = { file: string; reason: string };
export const SWEEP_ALLOW: SweepAllow[] = [
  { file: 'src/checks/sunset.ts', reason: 'the sweep\'s own pattern list; it names the words, it does not use Supabase' },
  { file: 'db/migrations/0001_identity.sql', reason: 'fingerprinted migration; listed in register entry 5 (and 6, 7)' },
  { file: 'db/migrations/0002_server_reach_and_anon.sql', reason: 'fingerprinted migration; listed in register entry 6' },
  { file: 'db/migrations/0003_former_guests.sql', reason: 'fingerprinted migration; listed in register entry 5 (and 6)' },
  { file: 'db/migrations/0004_private_guest_list.sql', reason: 'fingerprinted migration; listed in register entry 6' },
  { file: 'db/migrations/0005_member_id_fixed_precise_leaving.sql', reason: 'fingerprinted migration; listed in register entry 5 (and 6)' },
];

export function checkSupabaseSweep(root: string, allow: SweepAllow[] = SWEEP_ALLOW): CheckResult {
  const c = lineCollector();
  const files: string[] = [];
  for (const d of SCANNED) walk(root, d, files);
  files.sort();
  const hits = new Map<string, { line: number; pattern: string }>(); // first hit per file
  let total = 0;
  for (const f of files) {
    const rows = readFileSync(join(root, f), 'utf8').split('\n');
    for (let i = 0; i < rows.length; i++) {
      for (const p of SWEEP_PATTERNS) {
        if (!p.re.test(rows[i])) continue;
        total++;
        if (!hits.has(f)) hits.set(f, { line: i + 1, pattern: p.name });
      }
    }
  }
  c.expect(`the sweep found Supabase-specific words (${total} hit line(s) in ${hits.size} of ${files.length} scanned files in src/, db/ and scripts/; tests and docs are not scanned)`, total > 0);
  const allowed = new Map(allow.map((a) => [a.file, a.reason]));
  const untagged: string[] = [];
  for (const [f, h] of hits) {
    if (allowed.has(f) || SWEEP_TAG.test(readFileSync(join(root, f), 'utf8'))) continue;
    untagged.push(`${f}:${h.line} (${h.pattern})`);
  }
  c.expect(`every file with a hit is tagged leaving-supabase or allow-listed (${hits.size - untagged.length}/${hits.size}${untagged.length ? `; untagged: ${untagged.join(', ')}` : ''})`, untagged.length === 0);
  const stale = allow.filter((a) => !hits.has(a.file)).map((a) => a.file);
  c.expect(`every allow-list entry still has a hit (${allow.length - stale.length}/${allow.length}${stale.length ? `; stale: ${stale.join(', ')}` : ''})`, stale.length === 0);
  const noReason = allow.filter((a) => !a.reason.trim()).map((a) => a.file);
  c.expect(`every allow-list entry gives a reason${noReason.length ? ` (missing: ${noReason.join(', ')})` : ''}`, noReason.length === 0);
  return c.result('supabase sweep');
}
