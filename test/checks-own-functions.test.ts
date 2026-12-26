// The checks' SQL runs as the master account, with the database's usual search path. So each of Postgres's own functions
// that takes any type, or is asked with another type than the one it takes, is written with its schema: pg_catalog.
// Read from the source, comments left out. One form is written bare on purpose: unnest with several arrays, which Postgres
// accepts only so, and always reads as its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const NAMES = 'quote_ident|format|concat_ws|unnest|string_agg|array_agg|jsonb?_agg|jsonb?_object_agg|jsonb?_build_object|has_\\w+_privilege|pg_has_role';
const FILES = [...readdirSync('src/checks').map((f) => `src/checks/${f}`), 'src/db/ownership-source.ts', 'src/db/sign-in-functions.ts'];

// count(*) can only be Postgres's own; count of something takes any type, so it is written with its schema too.
const COUNT_OF = 'count(?=\\((?!\\*))';

test("the checks write Postgres's own functions with their schema", () => {
  let seen = 0;
  const bare: string[] = [];
  for (const f of FILES) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*(\/\/|--)/.test(line)) return;
      for (const m of line.matchAll(new RegExp(`(pg_catalog\\.)?(?<![\\w])(${NAMES}|${COUNT_OF})\\((?!\\$\\d::text\\[\\], \\$\\d::text\\[\\]\\))`, 'g'))) {
        if (m[1]) seen++; else bare.push(`${f}:${i + 1} ${m[2]}`);
      }
    });
  }
  assert.deepEqual(bare, []);
  assert.ok(seen > 40, `only ${seen} calls were seen`);
});

test('the owner names the identity check steps into are quoted by Postgres\'s own quote_ident, asked with text', () => {
  const calls = [...readFileSync('src/checks/database.ts', 'utf8').matchAll(/quote_ident\(.*?\) as o\b/g)].map((m) => m[0]);
  assert.equal(calls.length, 2);
  for (const c of calls) assert.match(c, /^quote_ident\(pg_get_userbyid\([\w.]+\)::pg_catalog\.text\) as o$/);
});
