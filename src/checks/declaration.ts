// The declaration check (Ostiarch phase 1, Task 5): what an app's access.ts says, and what the database holds for it,
// are the same names. Both ways, each with its own words:
//   in the file, not in the database   → run npm run db:migrate (the runner sends the file)
//   in the database, not in the file   → removed from access.ts but still declared (declare only ever adds)
// Built-in names (every app has them) are left out on both sides. Reads foundation.apps, .capabilities and .roles; those
// belong to foundation_owner, so if the connection cannot read them it steps into foundation_owner for the reading.
// Positive counts: a check that saw nothing is red.
import type pg from 'pg';
import { accessProblems, BUILT_IN_CAPABILITIES, BUILT_IN_ROLES, type AppAccess } from '../access';
import { describeDbError } from '../db/connect';
import { asRole } from './database';
import { type CheckResult, lineCollector } from './types';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// May this login read the three tables? Asked of the catalog, the way ownership-source.ts's appsTableState does: schema
// usage first, then the table privilege by oid. A name lookup (has_table_privilege('foundation.roles', ...)) needs USAGE
// on the schema just to resolve the name, and throws instead of answering "no" for a login without it.
async function tablesReadable(db: pg.Client): Promise<boolean> {
  const r = (await db.query(`select count(*)::int as there, coalesce(bool_and(has_schema_privilege(n.oid, 'usage') and has_table_privilege(c.oid, 'select')), false) as readable
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'foundation' and c.relname in ('apps', 'capabilities', 'roles') and c.relkind = 'r'`)).rows[0];
  return Number(r?.there) === 3 && r.readable === true;
}

// What the database holds for the app. `seen` is false when foundation.apps shows not even the foundation's own row: a login
// that passes the privilege probe but is subject to forced row-level security reads zero rows without any error, and the
// declaration must not be judged from that.
async function readDeclared(db: pg.Client, app: string) {
  const apps = (await db.query(`select count(*) filter (where id = 'foundation') as f, count(*) filter (where id = $1) as n from foundation.apps`, [app])).rows[0];
  const seen = Number(apps.f) > 0;
  const caps = (await db.query('select capability from foundation.capabilities where app = $1', [app])).rows.map((r) => r.capability as string);
  const roles = (await db.query('select role from foundation.roles where app = $1', [app])).rows.map((r) => r.role as string);
  return { seen, there: Number(apps.n) > 0, caps: caps.filter((n) => !BUILT_IN_CAPABILITIES.includes(n)), roles: roles.filter((n) => !BUILT_IN_ROLES.includes(n)) };
}

// Needs a transaction around it when the connection must step in (asRole opens a savepoint); the app checks run inside one.
export async function checkDeclaration(db: pg.Client, access: AppAccess): Promise<CheckResult> {
  const c = lineCollector();
  const NAME = `declaration of ${access.app}`;
  const problems = accessProblems(access);
  if (problems.length) {
    for (const p of problems) c.expect(`access.ts: ${p}`, false);
    return c.result(NAME);
  }
  // Any failure reading (the probe, the step into foundation_owner, a query) is ONE red line naming the cause, never a throw.
  let held;
  try {
    held = (await tablesReadable(db)) ? await readDeclared(db, access.app) : await asRole(db, 'foundation_owner', () => readDeclared(db, access.app));
  } catch (e) {
    c.expect(`could not read the declaration tables (${describeDbError(e)})`, false);
    return c.result(NAME);
  }
  if (!held.seen) {
    c.expect('cannot see foundation.apps (row-level security): this login reads no rows there, so the declaration cannot be judged', false);
    return c.result(NAME);
  }
  c.expect(`${access.app} is a row of foundation.apps`, held.there);
  const wantCaps = access.capabilities.map((x) => x.name), wantRoles = (access.roles ?? []).map((x) => x.name);
  const missing = [...wantCaps.filter((n) => !held.caps.includes(n)).map((n) => ['capability', n]), ...wantRoles.filter((n) => !held.roles.includes(n)).map((n) => ['role', n])];
  const extra = [...held.caps.filter((n) => !wantCaps.includes(n)).map((n) => ['capability', n]), ...held.roles.filter((n) => !wantRoles.includes(n)).map((n) => ['role', n])];
  for (const [kind, n] of missing) c.expect(`${kind} "${n}" is in access.ts but not in the database: run npm run db:migrate`, false);
  for (const [kind, n] of extra) c.expect(`${kind} "${n}" removed from access.ts but still declared in the database (declare only adds; take it out by hand if it should go)`, false);
  if (!missing.length) c.expect(`every name in access.ts is declared (${plural(wantCaps.length, 'capability', 'capabilities')}, ${plural(wantRoles.length, 'role', 'roles')})`, true);
  if (!extra.length) c.expect(`the database declares nothing access.ts has dropped (${plural(held.caps.length, 'capability', 'capabilities')}, ${plural(held.roles.length, 'role', 'roles')} of its own)`, true);
  return c.result(NAME);
}
