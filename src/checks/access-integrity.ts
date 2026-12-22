// The access-integrity check (Ostiarch phase 1, Task 6): the facts about who may do what that the database must always
// keep, read back and judged. One line each:
//   the log chain verifies (0008's verify_change_log: no line changed, none removed but possibly the last)
//   exactly one App owner per active app (handed over, never shared and never missing)
//   a platform owner exists (the App owner of the app foundation)
//   members.role matches the foundation role for every active member (it is a read-only copy; Ruling BB: an "admin" copy
//     with no Admin square is red, and says to give them an Admin square in Ostiarch)
//   no former guest holds a square (leaving takes the squares, Ruling B)
//   every active member's email is lower-case and trimmed (Ruling R: every lookup compares emails exactly)
// Read through readFoundation (./foundation-read.ts): through any login, stepping into foundation_owner when this login
// cannot read the tables or run verify_change_log (after the handover master can no longer run verify_change_log; on
// Supabase it may still read the tables), with the trap for row-level security. Any failure reading is ONE red line, never a throw. No line ever names an email: members are
// named by their member ID, and everything else is a count.
// Needs a transaction around it when the connection must step in (asRole opens a savepoint); the app checks run inside one.
import type pg from 'pg';
import { readFoundation } from './foundation-read';
import { type CheckResult, lineCollector } from './types';

const NAME = 'access integrity (the log, App owners, role copies, former guests)';
const SHOWN = 5; // member IDs named in one red line, at most; the rest are counted
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const some = (ids: string[]) => `member ${ids.slice(0, SHOWN).join(', member ')}${ids.length > SHOWN ? `, and ${ids.length - SHOWN} more` : ''}`;

async function readFacts(db: pg.Client) {
  const rows = async (sql: string) => (await db.query(sql)).rows as Record<string, unknown>[];
  const log = (await rows('select ok, checked, first_bad from foundation.verify_change_log()'))[0] ?? {};
  // Every active app with its count of App owners (squares, whoever holds them: a former guest's is judged below).
  const owners = await rows(`select a.id as app, pg_catalog.count(r.member_id)::int as n from foundation.apps a
    left join foundation.role_assignments r on r.app = a.id and r.role = 'app_owner' where a.status = 'active' group by a.id order by a.id`);
  // The platform owner: the App owner of foundation, a current guest.
  const platform = Number((await rows(`select count(*)::int as n from foundation.role_assignments r join foundation.members m on m.id = r.member_id
    where r.app = 'foundation' and r.role = 'app_owner' and m.left_at is null`))[0].n);
  // The copy, as 0007's role_copy_for says it: App owner of foundation → owner, Admin of foundation → admin, else member.
  const copies = await rows(`select m.id::text as id, m.role as has, case r.role when 'app_owner' then 'owner' when 'admin' then 'admin' else 'member' end as should
    from foundation.members m left join foundation.role_assignments r on r.member_id = m.id and r.app = 'foundation'
    where m.left_at is null order by m.id`);
  const former = await rows(`select m.id::text as id, count(*)::int as n from foundation.role_assignments r join foundation.members m on m.id = r.member_id
    where m.left_at is not null group by m.id order by m.id`);
  const squares = Number((await rows('select count(*)::int as n from foundation.role_assignments'))[0].n);
  const formerGuests = Number((await rows('select count(*)::int as n from foundation.members where left_at is not null'))[0].n);
  const untidy = await rows(`select m.id::text as id from foundation.members m where m.left_at is null and m.email is distinct from lower(trim(m.email)) order by m.id`);
  return { log, owners, platform, copies, former, squares, formerGuests, untidy };
}

// What the check needs to read; exported so the scratch test can ask which path the reading takes (direct or stepped in).
export const INTEGRITY_NEEDS = { tables: ['apps', 'role_assignments', 'members'], functions: ['verify_change_log'] };

export async function checkAccessIntegrity(db: pg.Client): Promise<CheckResult> {
  const c = lineCollector();
  const read = await readFoundation(db, INTEGRITY_NEEDS, () => readFacts(db));
  if (!read.ok && !read.unseen) {
    c.expect(`could not read the foundation's access tables (${read.cause}); foundation.apps and the change log arrive with 0007 and 0008: run npm run db:foundation if they are not there yet`, false);
    return c.result(NAME);
  }
  if (!read.ok) {
    c.expect('cannot see foundation.apps (row-level security): this login reads no rows there, so access integrity cannot be judged', false);
    return c.result(NAME);
  }
  const f = read.value;

  // 1. The log chain.
  const checked = Number(f.log.checked ?? 0);
  if (f.log.ok === true) c.expect(`the log chain verifies (${plural(checked, 'line', 'lines')})`, true);
  else c.expect(`the log chain is broken at line ${f.log.first_bad ?? '?'} (${plural(checked, 'line', 'lines')} checked): a line was changed or removed after it was written`, false);

  // 2. Exactly one App owner per active app.
  const wrong = f.owners.filter((o) => o.n !== 1);
  for (const o of wrong) c.expect(`${o.app} has ${o.n} App owners (exactly one per app: hand it over in Ostiarch, never share it)`, false);
  if (!wrong.length) c.expect(`exactly one App owner per active app (${plural(f.owners.length, 'app', 'apps')})`, f.owners.length > 0);

  // 3. The platform owner.
  c.expect(f.platform === 1 ? 'a platform owner exists (the App owner of foundation)'
    : f.platform === 0 ? 'no platform owner: the app foundation has no App owner who is a current guest' : `${f.platform} platform owners (the app foundation must have exactly one App owner)`, f.platform === 1);

  // 4. members.role is the copy of the foundation role.
  const off = f.copies.filter((m) => m.has !== m.should);
  for (const m of off.slice(0, SHOWN))
    c.expect(m.has === 'admin' && m.should === 'member'
      ? `member ${m.id}: members.role is "admin" but they hold no Admin square in foundation: give them an Admin square in Ostiarch`
      : `member ${m.id}: members.role is "${m.has}" but their foundation role makes it "${m.should}"`, false);
  if (off.length > SHOWN) c.expect(`...and ${off.length - SHOWN} more members whose members.role is not their foundation role`, false);
  if (!off.length) c.expect(`members.role matches the foundation role for every active member (${plural(f.copies.length, 'member', 'members')})`, f.copies.length > 0);

  // 5. No former guest holds a square.
  const held = f.former.reduce((n, m) => n + Number(m.n), 0);
  c.expect(held ? `${plural(held, 'square', 'squares')} held by ${f.former.length === 1 ? 'a former guest' : `${f.former.length} former guests`} (${some(f.former.map((m) => String(m.id)))}): leaving should have taken them; remove them`
    : `no former guest holds a square (${plural(f.squares, 'square', 'squares')}, ${plural(f.formerGuests, 'former guest', 'former guests')})`, held === 0 && f.squares > 0);

  // 6. Every active member's email is stored lower-case and trimmed.
  const untidy = f.untidy.map((m) => String(m.id));
  c.expect(untidy.length ? `${plural(untidy.length, "active member's email is", "active members' emails are")} not lower-case and trimmed (${some(untidy)}): every lookup compares emails exactly, so they would not be found; fix the rows`
    : `every active member's email is lower-case and trimmed (${plural(f.copies.length, 'member', 'members')})`, untidy.length === 0 && f.copies.length > 0);
  return c.result(NAME);
}
