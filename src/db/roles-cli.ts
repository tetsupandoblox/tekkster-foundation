// db:roles (migration-safety design §8): the master-run setup. An app's package.json has
//   "db:roles": "tsx node_modules/tekkster-foundation/src/db/roles-cli.ts"
// and the owner runs, from that app's folder:
//   npm run db:roles -- setup                         L1: roles, sign-in chokepoints, ledgers, start-locked defaults
//   npm run db:roles -- new-password palimpath_deploy one deploy login's password, shown once
//   npm run db:roles -- handover                      L3: ownership to the owner roles (undo: npm run db:roles -- undo)
//   npm run db:roles -- fingerprint palimpath         L4: the ledger's fingerprints, from the files on disk
// --scratch rehearses on the scratch database (openScratch: refuses anything that looks live), inside one
// transaction that is ALWAYS rolled back. Without it: SUPABASE_DB_URL, only when it names the same project as
// the app (liveTargetProblem), only on Supabase, and only after the owner types the word go. Each command is
// one transaction: it applies completely or not at all. Never prints an address: errors go through
// describeDbError, and new-password's paste line is shown only to a person at a terminal.
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import type pg from 'pg';
import { OWNERSHIP } from '../../db/roles/ownership';
import { connectTo, describeDbError, envValue, FOUNDATION_DIR } from './connect';
import { fingerprintRows, handoverSql, newPasswordProblem, onSupabaseProblem, parseRolesArgs, passwordSql, setupSql, undoSql, type Owner, type RolesArgs } from './roles';
import { liveTargetProblem, openScratch } from './scratch';

const optionalEnv = (name: string): string | undefined => { try { return envValue(name); } catch { return undefined; } };

// Where each owner's migration files are, read from the folder db:roles is run in (an app's), except the
// foundation's own, which come with the installed package.
const dirOf = (owner: Owner) => (owner === 'foundation' ? FOUNDATION_DIR : 'supabase/migrations');

// The variable each deploy login's address goes in (design §5.6).
const variableFor = (role: string) => (role === 'foundation_deploy' ? 'FOUNDATION_MIGRATE_DATABASE_URL' : 'MIGRATE_DATABASE_URL');

// The master address with its user and password swapped for the deploy login's (the pooler's user is
// <role>.<project>; a direct address's is the bare role).
function deployAddress(masterUrl: string, role: string, password: string): string {
  const u = new URL(masterUrl);
  const suffix = decodeURIComponent(u.username).split('.').slice(1).join('.');
  u.username = suffix ? `${role}.${suffix}` : role;
  u.password = password;
  return u.toString();
}

async function statementsFor(args: RolesArgs, db: pg.Client): Promise<{ sql: string[]; params?: unknown[][]; secret?: string }> {
  switch (args.command) {
    case 'setup': return { sql: setupSql() };
    case 'handover': return { sql: handoverSql(OWNERSHIP) };
    case 'undo': return { sql: undoSql(OWNERSHIP) };
    case 'new-password': {
      const secret = randomBytes(32).toString('hex');
      return { sql: [passwordSql(args.role, secret)], secret };
    }
    case 'fingerprint': {
      const ledger = OWNERSHIP.ledgers[args.owner];
      // After the handover the ledger is the owner's (master no longer has rights on it): act as the owner.
      const owner = (await db.query('select pg_get_userbyid(relowner) as o from pg_class where oid = to_regclass($1)', [ledger])).rows[0]?.o as string | undefined;
      if (!owner) throw new Error(`${ledger} doesn't exist: run db:roles setup first`);
      const asOwner = owner === `${args.owner}_owner` ? [`set local role ${args.owner}_owner`] : [];
      for (const s of asOwner) await db.query(s);
      const rows = (await db.query(`select filename, fingerprint from ${ledger}`)).rows as { filename: string; fingerprint: string | null }[];
      const plan = fingerprintRows(dirOf(args.owner), rows);
      if ('refuse' in plan) throw new Error(plan.refuse);
      const update = `update ${ledger} set fingerprint = $2 where filename = $1 and fingerprint is null`;
      return { sql: plan.rows.map(() => update), params: plan.rows.map((r) => [r.filename, r.sha256]) };
    }
  }
}

async function confirmLive(command: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`db:roles ${command} will write to the LIVE database, in one transaction. Type go to continue: `);
    return answer.trim() === 'go';
  } finally {
    rl.close();
  }
}

async function main() {
  const args = parseRolesArgs(process.argv.slice(2));
  if ('problem' in args) { console.error(`❌ ${args.problem}`); process.exitCode = 1; return; }

  let db: pg.Client;
  let masterUrl: string | undefined;
  if (args.scratch) {
    db = await openScratch({ liveUrl: optionalEnv('SUPABASE_DB_URL') });
  } else {
    masterUrl = envValue('SUPABASE_DB_URL');
    const problem = liveTargetProblem(masterUrl, envValue('NEXT_PUBLIC_SUPABASE_URL'));
    if (problem) { console.error(`❌ nothing written: ${problem}`); process.exitCode = 1; return; }
    if (args.command === 'new-password') {
      const notHere = newPasswordProblem({ scratch: false, isTTY: process.stdout.isTTY });
      if (notHere) { console.error(`❌ ${notHere}`); process.exitCode = 1; return; }
    }
    db = await connectTo(masterUrl);
  }

  try {
    // Before anything else, and before asking: only on Supabase (design §5.8).
    const notSupabase = await onSupabaseProblem(db);
    if (notSupabase) throw new Error(`nothing written: ${notSupabase}`);
    if (!args.scratch && !(await confirmLive(args.command))) { console.log('Nothing written (go was not typed).'); return; }
    await db.query('begin');
    let done = 0;
    let secret: string | undefined;
    try {
      await db.query("set local search_path = ''");
      const plan = await statementsFor(args, db);
      secret = plan.secret;
      for (const [i, sql] of plan.sql.entries()) {
        try {
          await db.query(sql, plan.params?.[i]);
        } catch (e) {
          // Never repeat a password statement: its text holds the verifier.
          const what = args.command === 'new-password' ? 'the password statement' : `statement ${i + 1} (${sql.split('\n')[0].slice(0, 80)})`;
          throw new Error(`${what} failed: ${describeDbError(e)}`);
        }
        done++;
      }
      if (args.scratch) {
        await db.query('rollback');
        console.log(`✅ rehearsed on scratch: ${args.command}, ${done} statement(s) ran, then all rolled back (scratch is unchanged).`);
        if (secret) console.log('   (a rehearsal password was set and rolled back: nothing to paste)');
        return;
      }
      await db.query('commit');
    } catch (e) {
      await db.query('rollback').catch(() => {});
      throw e;
    }
    console.log(`✅ ${args.command}: ${done} statement(s), committed.`);
    if (secret && args.command === 'new-password' && newPasswordProblem({ scratch: false, isTTY: process.stdout.isTTY }) === null) {
      console.log(`\nPaste this line into the app's .env.local (it is shown only this once; never on Vercel or GitHub):\n`);
      console.log(`${variableFor(args.role)}=${deployAddress(masterUrl!, args.role, secret)}\n`);
    }
  } finally {
    await db.end();
  }
}

main().catch((e) => { console.error(`❌ ${describeDbError(e)}`); process.exitCode = 1; });
