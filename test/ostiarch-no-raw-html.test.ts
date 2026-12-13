// No Ostiarch file draws raw HTML (F13). A request's note, a name, or the database's words are always shown as plain
// text, which React escapes. This file lives under test/, so its own words don't trip it.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '..', 'ostiarch');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx|js|jsx|mjs)$/.test(name) ? [p] : [];
  });
}

test('no file under ostiarch/app, components or lib draws raw HTML', () => {
  const all = ['app', 'components', 'lib'].flatMap((d) => files(join(root, d)));
  assert.ok(all.length > 20, 'the scan found the files');
  const bad = all.filter((f) => /dangerouslySetInnerHTML|innerHTML|__html/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(bad, []);
});
