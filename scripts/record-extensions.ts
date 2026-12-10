// Records the LIVE database's extensions into db/extensions.json (the list the migration-safety check's
// extensions line judges against). Run it after a deliberate extension change, from the foundation's folder,
// naming an app's .env.local for the live address:
//   npm run db:extensions -- ../VehicleComparo/.env.local
// Read-only: one catalog select inside a read-only transaction, rolled back. It refuses unless the app's two
// addresses (SUPABASE_DB_URL, NEXT_PUBLIC_SUPABASE_URL) name the same project. Prints names only, never an
// address. Then commit db/extensions.json and release the foundation (docs/database.md).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { connectTo, describeDbError } from '../src/db/connect';
import { liveTargetProblem } from '../src/db/scratch';
import { extensionDifferences, readExtensions, readRecordedExtensions, RECORDED_EXTENSIONS_FILE, serializeExtensions } from '../src/checks/extensions';

async function main(): Promise<number> {
  const envFile = process.argv[2];
  if (!envFile || !existsSync(envFile)) {
    console.error('❌ name an app\'s .env.local: npm run db:extensions -- ../VehicleComparo/.env.local');
    return 1;
  }
  process.loadEnvFile(envFile);
  const master = process.env.SUPABASE_DB_URL?.trim(), api = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!master || !api) { console.error('❌ that file has no SUPABASE_DB_URL or no NEXT_PUBLIC_SUPABASE_URL'); return 1; }
  const wrong = liveTargetProblem(master, api);
  if (wrong) { console.error(`❌ nothing read: ${wrong}`); return 1; }

  let db;
  try { db = await connectTo(master); } catch (e) { console.error(`❌ couldn't connect: ${describeDbError(e)}`); return 1; }
  try {
    await db.query('begin read only');
    const now = await readExtensions(db);
    await db.query('rollback');
    if (now.length === 0) { console.error('❌ saw no extension at all: not recording an empty list'); return 1; }
    const before = existsSync(RECORDED_EXTENSIONS_FILE) ? readRecordedExtensions(RECORDED_EXTENSIONS_FILE) : [];
    const diff = extensionDifferences(before, now);
    const text = serializeExtensions(now);
    if (existsSync(RECORDED_EXTENSIONS_FILE) && readFileSync(RECORDED_EXTENSIONS_FILE, 'utf8') === text) {
      console.log(`✅ no change: the ${now.length} recorded extensions are the live ones`);
      return 0;
    }
    writeFileSync(RECORDED_EXTENSIONS_FILE, text);
    console.log(`✅ recorded ${now.length} extensions in db/extensions.json${diff.length ? `: ${diff.join('; ')}` : ''}`);
    console.log('   Next: commit db/extensions.json and release the foundation; each app picks it up with that upgrade.');
    return 0;
  } catch (e) {
    console.error(`❌ ${describeDbError(e)}`);
    return 1;
  } finally {
    await db.end().catch(() => {});
  }
}
main().then((code) => { process.exitCode = code; });
