// Is the scratch database there, and is it really the SCRATCH one? (spec §15.8; docs/scratch-database.md)
// Reads SCRATCH_DATABASE_URL (from the environment, else this repo's git-ignored .env.local).
// Refuses — stops, exit 1 — if the database looks like the LIVE one (it has the guest list or an app's
// migration ledger). Never prints the address.
import { readFileSync, existsSync } from 'node:fs';
import { Client } from 'pg';

// Supabase signs every project's database certificate with its own root CA (public, not a secret).
const SUPABASE_CA = 'supabase/prod-ca-2021.crt';

async function main() {
  if (!process.env.SCRATCH_DATABASE_URL && existsSync('.env.local')) process.loadEnvFile('.env.local');
  const url = process.env.SCRATCH_DATABASE_URL?.trim();
  if (!url) {
    console.error('❌ SCRATCH_DATABASE_URL is empty — see docs/scratch-database.md, step 3');
    process.exit(1);
  }
  const db = new Client({ connectionString: url, ssl: { rejectUnauthorized: true, ca: readFileSync(SUPABASE_CA, 'utf8') }, connectionTimeoutMillis: 10_000 });
  try {
    await db.connect();
  } catch (e) {
    console.error(`❌ couldn't connect to the scratch database: ${(e as Error).message}`);
    console.error('   Is the project paused? Supabase dashboard → tekkster-scratch → Restore.');
    process.exit(1);
  }
  try {
    const live = await db.query("select to_regclass('public.members') is not null or to_regclass('ops.applied_migrations') is not null as live");
    if (live.rows[0].live) {
      console.error('❌ this looks like the LIVE database — stopping. (It has the guest list or an app\'s migration ledger.)');
      process.exit(1);
    }
    const v = await db.query("select current_setting('server_version') as v");
    const n = await db.query("select count(*)::int as n from information_schema.tables where table_schema = 'public'");
    console.log(`✅ scratch database reached: Postgres ${v.rows[0].v}, ${n.rows[0].n} tables in public`);
  } finally {
    await db.end();
  }
}
main();
