// Final re-review N2, on scratch: db:roles' one transaction (runAsOneTransaction with ROLES_ISOLATION, as
// runRolesCommand runs it) sees one picture of other people's data from its first read to its last. A second
// connection, standing in for a visitor, commits a write between the two reads. With the isolation the two reads
// agree; without it (the control, Postgres's default) the second read sees the write, which is how a busy site
// could have refused the handover for nothing.
// The visitor's write is a made-up sign-in (an example.com address) in Supabase's auth.users, the one table every
// scratch database has committed. It is deleted again before this returns, and before it starts (a run stopped
// half-way leaves it behind).
// SUNSET(leaving-supabase): the visitor's write is a row in auth.users, Supabase's own sign-in table (register entry 5).
import type pg from 'pg';
import { openScratch, ROLES_ISOLATION, runAsOneTransaction } from '../src/db/index';

type Expect = (label: string, pass: boolean) => void;
const MARK = '@rr-check.example.com';

export async function isolationOnScratch(expect: Expect): Promise<void> {
  let a: pg.Client | undefined, b: pg.Client | undefined;
  try {
    a = await openScratch();
    b = await openScratch();
    await b.query("set lock_timeout = '10s'");
    const clean = async () => { await b!.query(`delete from auth.users where email like $1`, [`%${MARK}`]); };
    await clean();
    const count = async () => (await a!.query(`select count(*)::int as n from auth.users where email like $1`, [`%${MARK}`])).rows[0].n as number;
    // One transaction: read, the visitor writes and commits, read again. Returns both reads.
    const twoReads = async (isolation: typeof ROLES_ISOLATION | undefined, who: string) => {
      const seen: number[] = [];
      await runAsOneTransaction(a!, async () => {
        seen.push(await count());
        await b!.query(`insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
          values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $1, '{}', '{}', now(), now())`, [`${who}${MARK}`]);
        seen.push(await count());
        return { sql: [] };
      }, { rollbackAtEnd: true, describe: (i) => `statement ${i + 1}`, failed: (w, e) => new Error(`${w}: ${(e as Error).message}`), isolation });
      return seen;
    };
    try {
      const [b1, a1] = await twoReads(ROLES_ISOLATION, 'rr');
      expect(`N2: inside db:roles' one transaction (${ROLES_ISOLATION}) a visitor's write committed between two reads is not seen (${b1} then ${a1})`, b1 === 0 && a1 === 0);
      const [b2, a2] = await twoReads(undefined, 'rc');
      expect(`N2 control: without it (Postgres's default) the second read does see the write (${b2} then ${a2}), so the line above can tell them apart`, b2 === 1 && a2 === 2);
    } finally { await clean(); }
    const left = (await b.query(`select count(*)::int as n from auth.users where email like $1`, [`%${MARK}`])).rows[0].n as number;
    expect(`N2: the visitor's made-up sign-ins are gone again (${left} left)`, left === 0);
  } catch (e) {
    expect(`N2: one picture of other people's data inside db:roles' transaction (${(e as Error).message})`, false);
  } finally {
    await a?.end().catch(() => {});
    await b?.end().catch(() => {});
  }
}
