// Reading the foundation's own tables safely, through any login (Ostiarch phase 1; shared by the declaration check and
// the access-integrity check). The tables belong to foundation_owner and have forced row-level security with one rule,
// for foundation_owner only. So a check that reads them:
//   1. asks the catalog first whether this login may read them (schema usage, then each table's select privilege and
//      each function's execute privilege, by oid: a name lookup needs USAGE on the schema just to resolve the name, and
//      throws instead of answering "no" for a login without it);
//   2. if it may not, steps into foundation_owner for the reading (asRole: a savepoint, so the caller needs a transaction);
//   3. sets a trap for row-level security: a login that passes the privilege probe but is subject to the forced rules
//      reads ZERO rows with no error. foundation.apps always holds the foundation's own row, so seeing none of it means
//      the reading cannot be trusted;
//   4. never throws: any failure (the probe, the step-in, a query) comes back as a cause, for the caller's ONE red line.
import type pg from 'pg';
import { describeDbError } from '../db/connect';
import { asRole } from './database';

// `via` says which path the reading took, so a test can see a regression from the step-in to a direct read.
export type FoundationRead<T> = { ok: true; value: T; via: 'direct' | 'stepped-in' } | { ok: false; unseen: true } | { ok: false; unseen: false; cause: string };

// May this login read these foundation tables and run these foundation functions, as it is?
async function readable(db: pg.Client, tables: string[], functions: string[]): Promise<boolean> {
  const t = (await db.query(`select count(*)::int as there, coalesce(bool_and(pg_catalog.has_schema_privilege(n.oid, 'usage') and pg_catalog.has_table_privilege(c.oid, 'select')), false) as readable
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'foundation' and c.relname = any($1::text[]) and c.relkind = 'r'`, [tables])).rows[0];
  if (Number(t?.there) !== tables.length || t.readable !== true) return false;
  if (!functions.length) return true;
  const f = (await db.query(`select count(*)::int as there, coalesce(bool_and(pg_catalog.has_function_privilege(p.oid, 'execute')), false) as runnable
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'foundation' and p.proname = any($1::text[])`, [functions])).rows[0];
  return Number(f?.there) === functions.length && f.runnable === true;
}

// `tables` must include 'apps' (the trap reads it). `read` runs as this login when the probe says it may, else as
// foundation_owner. Its own queries may name only what `tables` and `functions` list.
export async function readFoundation<T>(db: pg.Client, needs: { tables: string[]; functions?: string[] }, read: () => Promise<T>): Promise<FoundationRead<T>> {
  const trapped = async (via: 'direct' | 'stepped-in'): Promise<FoundationRead<T>> => {
    const seen = Number((await db.query(`select count(*) filter (where id = 'foundation') as f from foundation.apps`)).rows[0]?.f) > 0;
    return seen ? { ok: true, value: await read(), via } : { ok: false, unseen: true };
  };
  try {
    return (await readable(db, needs.tables, needs.functions ?? [])) ? await trapped('direct') : await asRole(db, 'foundation_owner', () => trapped('stepped-in'));
  } catch (e) {
    return { ok: false, unseen: false, cause: describeDbError(e) };
  }
}
