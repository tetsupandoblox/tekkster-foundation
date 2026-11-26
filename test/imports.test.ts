// Browser code must never pull server-only code (next/headers, server-only) — follows relative imports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

function graph(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const m of readFileSync(file, 'utf8').matchAll(/from\s+['"](\.[^'"]+)['"]/g)) {
    const next = resolve(dirname(file), m[1]);
    graph(next.endsWith('.ts') ? next : next + '.ts', seen); // src/ imports carry no ending
  }
  return seen;
}

test('browser client pulls no server-only code; server client is marked server-only', () => {
  for (const f of graph(resolve('src/supabase/browser.ts')))
    assert.ok(!/next\/headers|server-only/.test(readFileSync(f, 'utf8')), `${f} mentions server-only code`);
  assert.match(readFileSync('src/supabase/server.ts', 'utf8'), /import ['"]server-only['"]/);
});

// Apps compile the foundation's source with THEIR settings. VehicleComparo's build failed on 0.1.0 because
// src/ imported './cookie.ts' (with the ending), which only compiles when an app allows .ts endings.
test('src/ compiles under an ordinary app\'s settings (no .ts-ending imports)', async () => {
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync('npx', ['tsc', '-p', 'tsconfig.consumer.json'], { encoding: 'utf8' });
  assert.equal(r.status, 0, (r.stdout + r.stderr).split('\n').slice(0, 5).join('\n'));
});
