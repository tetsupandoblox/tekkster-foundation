// The live checks' reading of one object's text, as the database shows it (pg_get_functiondef and the other pg_get_*
// functions): the gate's rule 18 (a write doorway named) and rules 14–16 (SQL run from a string), on that text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stringRunProblems, unicodeNamesUsed, writeDoorwaysNamed } from '../src/db/fence.ts';

const def = (body: string, lang = 'plpgsql') =>
  `CREATE OR REPLACE FUNCTION ops.f(x text)\n RETURNS bigint\n LANGUAGE ${lang}\n SET search_path TO ''\nAS $function$${body}$function$\n`;

test('a function body that calls a write doorway names it, in any spelling', () => {
  assert.deepEqual(writeDoorwaysNamed(def(` begin return public.request_change('a', 'b', '{}'); end `)), ['request_change']);
  assert.deepEqual(writeDoorwaysNamed(def(` begin perform "public"."Leave_guest_list"(null); end `)), ['leave_guest_list']);
  assert.deepEqual(writeDoorwaysNamed(def(` begin perform "public"."leave_guest_list"(null); end `)), ['leave_guest_list']);
  assert.deepEqual(writeDoorwaysNamed(def(` begin perform PUBLIC.HOOK_BEFORE_USER_CREATED(null); end `)), ['hook_before_user_created']);
});

test("a begin atomic body, a policy's expression and a rule are read the same way", () => {
  assert.deepEqual(writeDoorwaysNamed(`CREATE OR REPLACE FUNCTION ops.f()\n RETURNS bigint\n LANGUAGE sql\nBEGIN ATOMIC\n SELECT public.request_change('a'::text, 'b'::text, '{}'::jsonb) AS request_change;\nEND\n`), ['request_change']);
  assert.deepEqual(writeDoorwaysNamed(`(public.request_change('whitelist'::text, 'x'::text, '{}'::jsonb) IS NOT NULL)`), ['request_change']);
  assert.deepEqual(writeDoorwaysNamed(`CREATE RULE r AS\n    ON INSERT TO ops.t DO  SELECT public.request_change('a'::text, 'b'::text, '{}'::jsonb) AS request_change;`), ['request_change']);
});

test('a comment or a message may say a doorway name; the read doorways are not write doorways', () => {
  assert.deepEqual(writeDoorwaysNamed(def(` -- calls request_change? no\n begin raise exception 'use request_change from Ostiarch'; end `)), []);
  assert.deepEqual(writeDoorwaysNamed(def(` begin return public.can_use('x') and public.can('x', 'y'); end `)), []);
});

test('EXECUTE, a string runner and dblink are each reported; a comment saying them is not', () => {
  assert.match(stringRunProblems(def(` begin execute 'select 1'; return 1; end `)).join(), /EXECUTE/);
  assert.match(stringRunProblems(def(` begin return query_to_xml('select 1', true, true, '') is not null; end `)).join(), /query_to_xml/);
  assert.match(stringRunProblems(def(` begin perform dblink_exec('x', 'select 1'); return 1; end `)).join(), /dblink_exec/);
  assert.deepEqual(stringRunProblems(def(` /* execute dblink */ begin return 1; end `)), []);
  assert.deepEqual(stringRunProblems(`CREATE OR REPLACE FUNCTION ops.f()\n RETURNS bigint\n LANGUAGE sql\nBEGIN ATOMIC\n SELECT 1;\nEND\n`), []);
});

test('a body in a language the gate cannot read is reported', () => {
  assert.match(stringRunProblems(def(' return 1; ', 'plv8')).join(), /language plv8/);
});

test('a U&"…" name in a body is reported, as the gate reports it; one in a string or a comment is not', () => {
  assert.equal(unicodeNamesUsed(def(String.raw` begin return public.U&"request\005fchange"('a', 'b', '{}'); end `)), true);
  assert.equal(unicodeNamesUsed(def(String.raw` begin return public.u&"x"(); end `)), true);
  assert.equal(unicodeNamesUsed(def(String.raw` -- U&"x"
 begin raise notice 'U&"x"'; return 1; end `)), false);
  assert.equal(unicodeNamesUsed(def(' begin return public.request_change(1); end ')), false);
});
