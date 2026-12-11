// Supabase-style default privileges for the scratch suite (Ostiarch phase 1, Task 3 fixes).
// On a live Supabase project, a function the migrating role creates in `public` starts with EXECUTE already granted to
// anon, authenticated and service_role (DEFAULT PRIVILEGES), and "revoke ... from public" does not take those explicit
// grants back. So every "revoke ... from anon, service_role" in 0007, 0008 and 0009 is load-bearing live. A bare scratch
// database has no such defaults for new functions, so this puts them in, inside the suite's one transaction (rolled back
// with it).
// What scratch itself shows (pg_default_acl, read 11 Dec 2026): Supabase's stock grant to anon, authenticated and
// service_role is present for supabase_admin in public, and for postgres in storage; for postgres in public it has been
// narrowed to postgres alone. We assume the stock shape for the roles that create these functions, in `public`, and (the
// stricter case, though Supabase sets none there) in `foundation` as well.
// SUNSET(leaving-supabase): names Supabase's API roles anon, authenticated and service_role (register entry 6).
import type pg from 'pg';

const API_ROLES = 'anon, authenticated, service_role';
const SCHEMAS = ['public', 'foundation'];

// For each creating role, in each schema: new functions start open to the three API roles. The role steps in first
// (as db/roles.ts does for its own defaults), because master may not change another role's defaults from outside.
export function supabaseDefaultsSql(roles: string[]): string[] {
  return roles.flatMap((r) => [`set role ${r}`, ...SCHEMAS.map((s) => `alter default privileges in schema ${s} grant execute on functions to ${API_ROLES}`), 'reset role']);
}

// Proof the defaults are really in force: a throwaway function made by each role in each schema is callable by all three
// API roles (so a missing revoke in a migration would show). Everything is rolled back to a savepoint.
export async function defaultsInForce(db: pg.Client, roles: string[]): Promise<{ ok: boolean; found: string }> {
  const seen: string[] = [];
  let ok = true;
  for (const r of roles) for (const s of SCHEMAS) {
    await db.query('savepoint dflt');
    try {
      await db.query(`set local role ${r}`);
      await db.query(`create function ${s}.scratch_default_probe() returns int language sql as $f$ select 1 $f$`);
      // As every migration does: PUBLIC's built-in right is taken back, so only an explicit default grant can keep it open.
      await db.query(`revoke execute on function ${s}.scratch_default_probe() from public`);
      await db.query('reset role');
      const g = (await db.query(`select bool_and(has_function_privilege(x, '${s}.scratch_default_probe()'::regprocedure, 'execute')) as all3 from unnest(array['anon','authenticated','service_role']) x`)).rows[0].all3 as boolean;
      seen.push(`${r}/${s}:${g ? 'open' : 'closed'}`);
      ok &&= g === true;
    } catch (e) {
      // A role with no right to create in that schema makes nothing there, so its defaults can't matter there.
      const denied = (e as { code?: string }).code === '42501';
      seen.push(`${r}/${s}:${denied ? 'cannot create' : (e as Error).message.slice(0, 40)}`);
      ok &&= denied;
    }
    finally { await db.query('rollback to savepoint dflt'); await db.query('reset role'); }
  }
  return { ok, found: seen.join(', ') };
}
