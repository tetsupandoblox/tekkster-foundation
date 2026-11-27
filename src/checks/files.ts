import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

// Folders never scanned, at any depth: dependencies, build output, git, and Claude's private workspace.
const SKIP = new Set(['node_modules', '.next', '.git', '.vercel', '.superpowers']);
// Skipped only at the app's top level (static files and data, not code). A lib/data/ folder is still code.
const SKIP_AT_ROOT = new Set(['public', 'data', 'assets']);
const CODE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

// Every code file of an app, as paths relative to its root.
export function appCodeFiles(root: string, dir = root, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP.has(e.name) && !(dir === root && SKIP_AT_ROOT.has(e.name))) appCodeFiles(root, join(dir, e.name), out); }
    else if (CODE.test(e.name)) out.push(relative(root, join(dir, e.name)));
  }
  return out;
}

export function readText(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}
