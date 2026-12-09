// What an app runs to bring the shared database up to its installed foundation version (spec §15.2):
//   npm run db:foundation   →   tsx node_modules/tekkster-foundation/src/db/cli.ts
// Reads SUPABASE_DB_URL and NEXT_PUBLIC_SUPABASE_URL from the app's git-ignored .env.local, refuses unless
// both name the same Supabase project, then applies whatever this installed version contains, each file in
// its own transaction. Never prints an address: every error goes through describeDbError. Safe to run twice:
// applied files are skipped.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { connectTo, describeDbError, envValue } from './connect';
import { applyFoundationMigrations } from './migrate';
import { onSupabaseProblem } from './roles';
import { liveTargetProblem } from './scratch';

const VERSION = JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8')).version as string;

async function main() {
  const dbUrl = envValue('SUPABASE_DB_URL');
  const problem = liveTargetProblem(dbUrl, envValue('NEXT_PUBLIC_SUPABASE_URL'));
  if (problem) { console.error(`❌ nothing applied: ${problem}`); process.exit(1); }
  const db = await connectTo(dbUrl);
  try {
    // Before anything else: only on Supabase (design §5.8). Read-only.
    // SUNSET(leaving-supabase): the installer refuses any database that isn't Supabase (register entry 8).
    const notSupabase = await onSupabaseProblem(db);
    if (notSupabase) { console.error(`❌ nothing applied: ${notSupabase}`); process.exitCode = 1; return; }
    const r = await applyFoundationMigrations(db, { version: VERSION });
    for (const f of r.already) console.log(`   already applied  ${f}`);
    for (const f of r.applied) console.log(`✅ applied          ${f}`);
    const installed = (await db.query('select version from foundation.installed')).rows[0]?.version;
    console.log(`Done: ${r.applied.length} applied now, ${r.already.length} already there. Database foundation version: ${installed}.`);
  } finally {
    await db.end();
  }
}
main().catch((e) => { console.error(`❌ ${describeDbError(e)}`); process.exitCode = 1; });
