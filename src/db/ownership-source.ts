// Where the online commands and the migration-safety check get the app list (Ostiarch phase 1, design §6.1).
// Since foundation 0007 the list of apps is DATA: foundation.apps, seeded with exactly the code map in
// db/roles/ownership.ts. This file reads it. The code map stays as the offline seed: the file gate and GATE_CONTEXT
// never touch the database, and a database not yet at 0007 (a scratch or fresh database before it) has no table.
//
//   loadOwnership(db)  'table' when foundation.apps exists (active rows, the foundation first); else the code map.
//   ownershipFromRows  the pure half: rows to a map. Kept apart so a test can feed it a fourth app.
//   seedDrift          what differs between the table and the code, for the three seed apps. [] when they match.
import type pg from 'pg';
import { OWNERSHIP } from '../../db/roles/ownership';
import { DOORWAYS_0007, DOORWAYS_0008, DOORWAYS_0009, DOORWAYS_0011 } from './fence';
import type { OwnershipMap } from './roles';

export type AppRow = { id: string; schemas: string[]; public_objects: string[]; ledger: string | null };

// The foundation first (handover and undo move it first), then the others in the order given.
// An app with no ledger keeps its migrations somewhere else (its own database): it owns nothing here, so it is not in the
// map. One that names schemas or objects here but no ledger is refused: it could not be handed over or have its migrations recorded.
export function ownershipFromRows(rows: AppRow[]): OwnershipMap {
  const ordered = [...rows.filter((r) => r.id === 'foundation'), ...rows.filter((r) => r.id !== 'foundation')];
  const map: OwnershipMap = { schemas: {}, publicObjects: {}, ledgers: {} };
  for (const r of ordered) {
    if (r.ledger === null && r.schemas.length === 0 && r.public_objects.length === 0) continue;
    if (r.ledger === null) throw new Error(`foundation.apps: the app ${JSON.stringify(r.id)} names schemas or objects here but has no ledger, so its migrations could not be recorded`);
    map.schemas[r.id] = [...r.schemas];
    map.publicObjects[r.id] = [...r.public_objects];
    map.ledgers[r.id] = r.ledger;
  }
  return map;
}

// Is the table there, and may this login read it? Looked up by name in the catalog, not by to_regclass, which answers
// "none" for a schema the login can't enter (the same care the migration-safety check takes with the ledger).
export async function appsTableState(db: Pick<pg.Client, 'query'>): Promise<'absent' | 'unreadable' | 'readable'> {
  const r = (await db.query(`select count(*)::int as there, coalesce(bool_or(pg_catalog.has_schema_privilege(n.oid, 'usage') and pg_catalog.has_table_privilege(c.oid, 'select')), false) as readable
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'foundation' and c.relname = 'apps' and c.relkind = 'r'`)).rows[0];
  if (!r || Number(r.there) === 0) return 'absent';
  return r.readable === true ? 'readable' : 'unreadable';
}

// The code map lists the public doorways of 0007, 0008, 0009 and 0011 (0010 adds none). A database that has not had those migrations (a scratch or
// fresh database before 0007) has no such objects, and a handover that names them would stop ("matches no object"). So where the
// code stands in for the table, a doorway no object of that name backs is left out: the code map as that database is.
async function codeMapAsDatabaseIs(db: Pick<pg.Client, 'query'>): Promise<OwnershipMap> {
  const later = [...DOORWAYS_0007, ...DOORWAYS_0008, ...DOORWAYS_0009, ...DOORWAYS_0011];
  const there = new Set(((await db.query(`select p.proname from pg_proc p where p.pronamespace = to_regnamespace('public') and p.proname = any($1)`, [later])).rows ?? []).map((r) => r.proname as string));
  const missing = later.filter((n) => !there.has(n));
  if (!missing.length) return OWNERSHIP;
  return { ...OWNERSHIP, publicObjects: { ...OWNERSHIP.publicObjects, foundation: OWNERSHIP.publicObjects.foundation.filter((n) => !missing.includes(n)) } };
}

export async function loadOwnership(db: Pick<pg.Client, 'query'>): Promise<{ map: OwnershipMap; source: 'table' | 'code' }> {
  const state = await appsTableState(db);
  if (state === 'absent') return { map: await codeMapAsDatabaseIs(db), source: 'code' };
  if (state === 'unreadable') throw new Error("foundation.apps exists but this login can't read it: run this as master before the handover, or as the foundation's owner after");
  const rows = (await db.query(`select id, schemas, public_objects, ledger from foundation.apps where status = 'active' order by (id = 'foundation') desc, id`)).rows as AppRow[];
  if (!rows.some((r) => r.id === 'foundation')) throw new Error('foundation.apps has no active foundation row');
  return { map: ownershipFromRows(rows), source: 'table' };
}

// The table against the code, for the three seed apps only (an app added later is the table's own business). Names
// what differs. Order inside a list carries no meaning here (0008 and 0009 append their doorways after 0007's seed,
// the code lists them in another order), so lists compare as sets.
export function seedDrift(table: OwnershipMap, code: OwnershipMap): string[] {
  const out: string[] = [];
  const same = (a: string[] | undefined, b: string[] | undefined) => !!a && !!b && a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');
  const show = (l: string[] | undefined) => (l ? `[${l.join(', ')}]` : 'missing');
  for (const id of Object.keys(code.ledgers)) {
    if (!(id in table.ledgers)) { out.push(`${id}: no such app in foundation.apps`); continue; }
    if (!same(table.schemas[id], code.schemas[id])) out.push(`${id}: schemas are ${show(table.schemas[id])} in the table, ${show(code.schemas[id])} in the code`);
    if (!same(table.publicObjects[id], code.publicObjects[id])) {
      const t = new Set(table.publicObjects[id] ?? []), c = new Set(code.publicObjects[id] ?? []);
      const only = (a: Set<string>, b: Set<string>) => [...a].filter((x) => !b.has(x));
      out.push(`${id}: public objects differ (only in the table: ${only(t, c).join(', ') || 'none'}; only in the code: ${only(c, t).join(', ') || 'none'})`);
    }
    if (table.ledgers[id] !== code.ledgers[id]) out.push(`${id}: ledger is ${table.ledgers[id]} in the table, ${code.ledgers[id]} in the code`);
  }
  return out;
}
