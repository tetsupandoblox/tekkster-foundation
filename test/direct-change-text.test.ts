// direct_change_text (0012, section 2) accepts the API's wording of a call to request_change. The real proof runs on
// scratch (scripts/scratch-security0012.ts, section 2); this is the quick, offline one: the wording written into the
// newest migration that defines direct_change_text still matches both fixtures, read the way the database reads them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const dir = new URL('../db/migrations/', import.meta.url);
const read = (f: string) => readFileSync(new URL(f, dir), 'utf8');
// The newest migration that (re)defines it: a later repair replaces only this function.
const newest = readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f) && /create or replace function foundation\.direct_change_text\(/.test(read(f))).sort().pop() ?? '';
const fn = read(newest).slice(read(newest).lastIndexOf('create or replace function foundation.direct_change_text('));
const wording = /starts_with\(regexp_replace\(p_text, '((?:[^']|'')*)', '\?', 'g'\),\s*'((?:[^']|'')*)'\)/.exec(fn);
const fixture = (f: string) => readFileSync(new URL(`fixtures/${f}`, import.meta.url), 'utf8').trim();
const CALL = '"public"."request_change"(';

test('direct_change_text: the API wording in the newest migration ends at the call to public.request_change', () => {
  assert.ok(newest, 'no migration defines foundation.direct_change_text');
  assert.ok(wording, `${newest}: the API wording was not found in direct_change_text`);
  assert.ok(wording[2].endsWith(CALL), 'the wording must stop right at the call, so nothing after it is read');
});

test('direct_change_text: the scratch capture and live\'s pg_stat_statements text both start with that wording', () => {
  // Postgres's pattern, rewritten for JavaScript: \m and \M (word start and end) become \b.
  const pattern = new RegExp(wording![1].replaceAll("''", "'").replaceAll('\\m', '\\b').replaceAll('\\M', '\\b'), 'g');
  const expected = wording![2].replaceAll("''", "'");
  for (const f of ['api-request-change.sql', 'api-request-change-live.sql']) {
    const text = fixture(f);
    assert.ok(text.replace(pattern, '?').startsWith(expected), `${f} no longer matches the wording`);
    assert.ok(!text.includes('zz_capture_query_tmp'), `${f} still names the throwaway function`);
  }
  // The two differ before the call in one place only: live's LIMIT $4 where the capture has LIMIT 1.
  const head = (t: string) => t.slice(0, t.indexOf(CALL));
  assert.equal(head(fixture('api-request-change-live.sql')), head(fixture('api-request-change.sql')).replace('LIMIT 1)', 'LIMIT $4)'));
});

test('require_direct_change (0012): every type it names is written with its schema', () => {
  const from = readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f) && read(f).includes('create or replace function foundation.require_direct_change(')).sort().pop() ?? '';
  const text = read(from);
  const start = text.indexOf('create or replace function foundation.require_direct_change(');
  const body = text.slice(start, text.indexOf('end $$;', start)).replace(/--.*$/gm, '');
  const named = [body.match(/declare\s+stack ([\w.]+);/)?.[1], ...[...body.matchAll(/::([\w.]+)/g)].map((m) => m[1])];
  assert.ok(named.length >= 4, `the types were not found (${named.join(', ')})`);
  assert.deepEqual(named.filter((n) => !n?.startsWith('pg_catalog.')), []);
});
