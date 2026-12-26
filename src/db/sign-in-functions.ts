// The two sign-in functions as this version's file has them (db/signin/chokepoints.sql), and as the database has them.
// db:roles setup compares them before it writes.
// SUNSET(leaving-supabase): goes when the two chokepoints fold back into foundation functions (register entry 5).
import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { CHOKEPOINTS_FILE, splitSql } from './roles';

const SIGNATURES = ['foundation_signin.my_verified_email()', 'foundation_signin.forget_sign_in_records(uuid, text)'];
const nameOf = (signature: string) => signature.slice(0, signature.indexOf('('));

// The function bodies in the file's text (what stands between $$ and $$), by the function's name. Throws unless the text
// makes exactly the two functions.
export function signInBodies(text: string): Record<string, string> {
  const made = splitSql(text).filter((s) => /^create\s+(or\s+replace\s+)?function\b/i.test(s))
    .map((s) => s.match(/^create or replace function ([\w.]+)\([^$]*\$\$([\s\S]*)\$\$$/));
  const want = SIGNATURES.map(nameOf);
  const found = made.map((m) => m?.[1] ?? 'one that could not be read');
  if (found.length !== want.length || !want.every((n) => found.includes(n)))
    throw new Error(`the sign-in file must make exactly ${want.join(' and ')} (found: ${found.join(', ') || 'none'})`);
  return Object.fromEntries(made.map((m) => [m![1], m![2]]));
}

// Line endings and spaces at line ends don't count: splitSql strips the spaces before setup sends a statement.
const plain = (body: string) => body.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '');

// By name: those that exist on this database and differ from this version's file (the body, "security definer", or the empty
// search path with nothing else set), and those that don't exist.
export async function compareSignInFunctions(db: Pick<pg.Client, 'query'>): Promise<{ changed: string[]; missing: string[] }> {
  const file = signInBodies(readFileSync(CHOKEPOINTS_FILE, 'utf8'));
  const live = (await db.query(`select s.signature, p.prosrc as body, p.prosecdef as definer, p.proconfig as settings
    from pg_catalog.unnest($1::text[]) as s(signature) join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(s.signature)`, [SIGNATURES]))
    .rows as { signature: string; body: string; definer: boolean; settings: string[] | null }[];
  const changed = SIGNATURES.filter((signature) => live.some((l) => l.signature === signature
    && !(plain(l.body) === plain(file[nameOf(signature)]) && l.definer === true && l.settings?.length === 1 && l.settings[0] === 'search_path=""')));
  const missing = SIGNATURES.filter((signature) => !live.some((l) => l.signature === signature));
  return { changed: changed.map(nameOf), missing: missing.map(nameOf) };
}

// Only those that exist and differ: what setup would change, rather than make.
export const changedSignInFunctions = async (db: Pick<pg.Client, 'query'>): Promise<string[]> => (await compareSignInFunctions(db)).changed;
