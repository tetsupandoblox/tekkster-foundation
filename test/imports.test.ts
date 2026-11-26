// Browser code must never pull server-only code (next/headers, server-only) — follows relative imports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

function graph(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const m of readFileSync(file, 'utf8').matchAll(/from\s+['"](\.[^'"]+)['"]/g)) graph(resolve(dirname(file), m[1]), seen);
  return seen;
}

test('browser client pulls no server-only code; server client is marked server-only', () => {
  for (const f of graph(resolve('src/supabase/browser.ts')))
    assert.ok(!/next\/headers|server-only/.test(readFileSync(f, 'utf8')), `${f} mentions server-only code`);
  assert.match(readFileSync('src/supabase/server.ts', 'utf8'), /import ['"]server-only['"]/);
});
