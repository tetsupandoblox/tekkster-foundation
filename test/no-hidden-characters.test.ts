// No raw invisible or direction-changing character in any file the repository tracks (foundation 0.8.1, fix round 1).
// A right-to-left override or an isolate can make code read differently on screen from what runs (a security rule
// above all), and GitHub flags such files. Tests and data that need these characters build them from \u escapes.
// The pattern below is written in escapes too, so this file passes its own check. Cheap: one git ls-files, plain reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// U+061C, U+200B-U+200F, U+2028-U+202E, U+2066-U+2069, U+FEFF (zero-width no-break space / byte order mark).
const HIDDEN = /[\u061C\u200B-\u200F\u2028-\u202E\u2066-\u2069\uFEFF]/;
const TEXT = /\.(ts|tsx|mts|mjs|js|sql|json|md|txt|css)$/;

test('no tracked text file holds a raw invisible or direction-changing character (write them as \\u escapes)', () => {
  const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter((f) => TEXT.test(f));
  assert.ok(files.length > 50, `expected the repository's files, found ${files.length}`);
  const found: string[] = [];
  for (const f of files) {
    let body: string;
    try { body = readFileSync(f, 'utf8'); } catch { continue; } // deleted in the working tree
    body.split('\n').forEach((line, i) => {
      const m = line.match(HIDDEN);
      if (m) found.push(`${f}:${i + 1} U+${m[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`);
    });
  }
  assert.deepEqual(found, []);
});

test('the check itself sees a right-to-left override built from an escape', () => {
  assert.ok(HIDDEN.test(`a${String.fromCodePoint(0x202e)}b`));
  assert.ok(!HIDDEN.test('plain text, no tricks'));
});
