// The foundation's database tests, on the EMPTY scratch database — the path a future app with its own
// Supabase project takes (spec §6.3 rule 6). Everything happens in ONE transaction that is always rolled
// back, so the scratch database is left exactly as it was. Run: npm run test:scratch
import { readFileSync } from 'node:fs';
import { addMadeUpSignIn, applyFoundationMigrations, openScratch } from '../src/db/index';
import { checkFoundationDatabase, checkFoundationIdentity, type CheckResult } from '../src/checks/index';

const VERSION = JSON.parse(readFileSync('package.json', 'utf8')).version as string;
const OWNER = 'owner@scratch-test.example.com';

function report(r: CheckResult) {
  console.log(`${r.ok ? '✅ PASS' : '❌ FAIL'}  ${r.name}`);
  for (const l of r.lines) console.log('   ' + l);
}

async function main() {
  let db;
  try { db = await openScratch(); } catch (e) { console.error(`❌ ${(e as Error).message}`); process.exit(1); }
  let ok = true;
  const expect = (label: string, pass: boolean) => { ok &&= pass; console.log(`${pass ? '✅' : '❌'} ${label}`); };
  try {
    await db.query('begin');
    // 'commit' mode inside this open transaction must refuse before it touches anything: its commit would
    // otherwise save this transaction, and the scratch database would stop being empty.
    try {
      await applyFoundationMigrations(db, { version: VERSION });
      expect("'commit' mode refuses to run inside an open transaction", false);
    } catch (e) {
      expect("'commit' mode refuses to run inside an open transaction", /open transaction/.test((e as Error).message));
    }
    try {
      await db.query("set local search_path = 'public, extensions'");
      const before = (await db.query('show search_path')).rows[0].search_path;
      const first = await applyFoundationMigrations(db, { version: VERSION, mode: 'caller' });
      expect(`foundation migrations applied: ${first.applied.join(', ') || 'none'}`, first.applied.length > 0);
      const after = (await db.query('show search_path')).rows[0].search_path;
      expect(`'caller' mode puts the caller's search_path back (${after})`, after === before);
      const again = await applyFoundationMigrations(db, { version: VERSION, mode: 'caller' });
      expect('a second run applies nothing', again.applied.length === 0 && again.already.length === first.applied.length);
    } catch (e) {
      expect(`foundation migrations applied (${(e as Error).message})`, false);
    }
    let userId = '';
    try {
      await db.query('savepoint guest');
      userId = await addMadeUpSignIn(db, OWNER);
      await db.query(`insert into public.members (email, name, role) values ($1, 'Made-up owner', 'owner')`, [OWNER]);
      await db.query('release savepoint guest');
      expect('a made-up owner signed in and on the guest list', true);
    } catch (e) {
      await db.query('rollback to savepoint guest').catch(() => {});
      expect(`a made-up owner signed in and on the guest list (${(e as Error).message})`, false);
    }
    for (const r of [await checkFoundationDatabase(db, VERSION), await checkFoundationIdentity(db, { userId, email: OWNER }, { appVersion: VERSION })]) {
      report(r);
      ok &&= r.ok;
    }
  } finally {
    await db.query('rollback');
    await db.end();
    console.log('rolled back: the scratch database is unchanged');
  }
  console.log(ok ? '\nSCRATCH TESTS PASS' : '\nSCRATCH TESTS FAIL');
  process.exitCode = ok ? 0 : 1;
}
main();
