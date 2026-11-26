// Is the scratch database there, and is it really the SCRATCH one? (spec §15.8; docs/scratch-database.md)
// Reads SCRATCH_DATABASE_URL (from the environment, else this repo's git-ignored .env.local) and opens it
// through the one scratch guard (src/db/scratch.ts), which refuses — exit 1 — anything that looks LIVE.
// Never prints the address.
import { describeDbError } from '../src/db/connect';
import { openScratch } from '../src/db/scratch';

async function main() {
  let db;
  try {
    db = await openScratch();
  } catch (e) {
    const msg = (e as Error).message;
    if (/SCRATCH_DATABASE_URL is empty/.test(msg)) console.error('❌ SCRATCH_DATABASE_URL is empty — see docs/scratch-database.md, step 3');
    else if (/LIVE/.test(msg)) console.error(`❌ ${msg}`);
    else {
      console.error(`❌ couldn't connect to the scratch database: ${describeDbError(e)}`);
      console.error('   Is the project paused? Supabase dashboard → tekkster-scratch → Restore.');
    }
    process.exit(1);
  }
  try {
    const v = await db.query("select current_setting('server_version') as v");
    const n = await db.query("select count(*)::int as n from information_schema.tables where table_schema = 'public'");
    console.log(`✅ scratch database reached: Postgres ${v.rows[0].v}, ${n.rows[0].n} tables in public`);
  } finally {
    await db.end();
  }
}
main();
