// What an app runs to bring the shared database up to its installed foundation version (spec §15.2):
//   npm run db:foundation   →   tsx node_modules/tekkster-foundation/src/db/cli.ts
// Reads SUPABASE_DB_URL and NEXT_PUBLIC_SUPABASE_URL from the app's git-ignored .env.local, refuses unless
// both name the same Supabase project, then applies whatever this installed version contains, each file in
// its own transaction. Never prints an address: every error goes through describeDbError. Safe to run twice:
// applied files are skipped.
// The foundation's own login (design §5.6): once the ledger has fingerprints this runs as foundation_deploy from
// FOUNDATION_MIGRATE_DATABASE_URL and steps into foundation_owner for each file (the one runner every app uses,
// with the foundation's policy). Until then, and only for live steps L1–L2, it uses the master address.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { connectTo, describeDbError, envValue } from './connect';
import { applyFoundationAsDeploy, chooseFoundationLogin, DEPLOY_VAR, ledgerFingerprintState, MASTER_VAR, type LedgerState } from './foundation-run';
import { applyFoundationMigrations } from './migrate';
import { untilFromArgv } from './run';
import { onSupabaseProblem } from './roles';
import { liveTargetProblem } from './scratch';

const VERSION = JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8')).version as string;
const optional = (name: string): string | undefined => { try { return envValue(name); } catch { return undefined; } };

async function main() {
  const master = optional(MASTER_VAR), deploy = optional(DEPLOY_VAR);
  // Look at the ledger (read-only, as master) to choose the login. Without a master address there is nothing to look through.
  let state: LedgerState = 'unknown';
  const apiUrl = envValue('NEXT_PUBLIC_SUPABASE_URL');
  if (master) {
    // Even to look, the master address must name this app's own project.
    const wrong = liveTargetProblem(master, apiUrl);
    if (wrong) { console.error(`❌ nothing applied: ${wrong}`); process.exitCode = 1; return; }
    const looker = await connectTo(master);
    try { state = await ledgerFingerprintState(looker, (why) => console.error(`   ${why}`)); } finally { await looker.end(); }
  }
  const choice = chooseFoundationLogin(state, { master: !!master, deploy: !!deploy });
  if ('refuse' in choice) { console.error(`❌ nothing applied: ${choice.refuse}`); process.exitCode = 1; return; }
  const problem = liveTargetProblem(envValue(choice.variable), apiUrl);
  if (problem) { console.error(`❌ nothing applied: ${problem}`); process.exitCode = 1; return; }

  if (choice.use === 'deploy') {
    const r = await applyFoundationAsDeploy({ version: VERSION, until: untilFromArgv(process.argv) });
    for (const f of r.already) console.log(`   already applied  ${f}`);
    for (const f of r.applied) console.log(`✅ applied          ${f}`);
    console.log(`Done: ${r.applied.length} applied now, ${r.already.length} already there. Ran as the foundation's own login${r.recorded ? `; database foundation version: ${VERSION} or newer.` : '; version not recorded (a partial run).'}`);
    return;
  }

  const db = await connectTo(envValue(MASTER_VAR));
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
