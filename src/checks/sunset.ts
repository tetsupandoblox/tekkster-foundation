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

function walk(root: string, rel: string, out: string[]): void {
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
