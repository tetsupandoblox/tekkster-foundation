// Block security0012 of the scratch suite (foundation 0.8.2): what 0012_close_the_doors.sql makes true, one section at a
// time. Each section runs in its own savepoint, rolled back before the next, so one section's changes never reach another.
// Run from scripts/test-scratch.ts after 0012 is applied, inside the suite's one transaction; everything here is rolled back
// in its own savepoint before it returns.
//   1. The server (service_role) holds no right on the guest list, table or view, column rights included.
// Made-up people only, with .invalid addresses built at run time.
// SUNSET(leaving-supabase): the server is Supabase's service_role; visitors are anon and authenticated (register entry 6).
import type pg from 'pg';
import { describeDbError } from '../src/db/index';
import { checkFoundationIdentity } from '../src/checks/index';

type Expect = (label: string, pass: boolean) => void;

// Every right a table can carry on Postgres 17 (MAINTAIN is new in 17). The four that can also be held on a single column
// are named in COLUMN_RIGHTS.
export const EIGHT_RIGHTS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'];
const COLUMN_RIGHTS = ['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'];
const GUEST_LIST = ['foundation.members', 'public.members'];

// The rights `roles` hold on the guest list, table and view, column rights included: "role RIGHT on object" each.
export async function heldOnGuestList(db: pg.Client, roles: string[], rights: string[] = EIGHT_RIGHTS): Promise<string[]> {
  return (await db.query(`select r || ' ' || p || ' on ' || t as h from unnest($1::text[]) r, unnest($2::text[]) t, unnest($3::text[]) p
      where has_table_privilege(r, t, p) or (p = any ($4::text[]) and has_any_column_privilege(r, t, p)) order by 1`,
    [roles, GUEST_LIST, rights, COLUMN_RIGHTS])).rows.map((r) => r.h as string);
}

export async function security0012(db: pg.Client, expect: Expect, ctx: { ownerSub: string; ownerEmail: string }): Promise<void> {
  const E = (label: string, pass: boolean) => expect(`security0012: ${label}`, pass);
  await db.query('savepoint security0012');
  try {
    const version = (await db.query('select version from foundation.installed')).rows[0]?.version as string;
    const identity = () => checkFoundationIdentity(db, { userId: ctx.ownerSub, email: ctx.ownerEmail }, { appVersion: version });

    // ── 1. The server holds no right on the guest list ──────────────────────────────────────────────────────────
    await db.query('savepoint s1');
    try {
      const held = await heldOnGuestList(db, ['service_role']);
      E(`1. the server (service_role) holds none of the eight rights on the guest list, table or view, column rights included (${held.join(', ') || 'none'})`, held.length === 0);
      // The server's reads and writes through the view are refused for want of the right itself (42501), not by a row rule.
      const tried: string[] = [];
      for (const sql of ['select count(*) from public.members', 'select count(*) from foundation.members',
        `update public.members set name = name where false`, `insert into public.members (email, name) select 'nobody', 'x' where false`]) {
        await db.query('savepoint as_server');
        try {
          await db.query('set local role service_role');
          await db.query(sql);
          tried.push(`${sql.slice(0, 40)}: allowed`);
        } catch (e) {
          if ((e as { code?: string }).code !== '42501') tried.push(`${sql.slice(0, 40)}: ${describeDbError(e).slice(0, 60)}`);
        } finally { await db.query('rollback to savepoint as_server'); await db.query('reset role'); }
      }
      E(`1. as the server, reading the table and the view, and writing through the view, are each refused 42501 permission denied (${tried.join('; ') || '4/4'})`, tried.length === 0);

      const lineOf = (lines: string[]) => lines.find((l) => /the server \(service_role\) holds no right on the guest list/.test(l)) ?? 'no such line';
      const green = await identity();
      E(`1. the identity check's line on the server's rights is green, in its 0.8.2 words (${lineOf(green.lines).slice(0, 140)})`,
        /^✅ the server \(service_role\) holds no right on the guest list, table or view$/.test(lineOf(green.lines)));

      // Sabotage: the server's read on the view comes back. The line goes red and names what the server holds.
      await db.query('savepoint s1_regrant');
      try {
        await db.query('grant select on public.members to service_role');
        const red = await identity();
        E(`1. sabotage: given select on public.members back, the server's line goes red, naming service_role and what it holds (${lineOf(red.lines).slice(0, 180)})`,
          !red.ok && /^❌/.test(lineOf(red.lines)) && /service_role SELECT on public\.members/.test(lineOf(red.lines)));
      } catch (e) { E(`1. sabotage: the server's read back (${describeDbError(e)})`, false); }
      finally { await db.query('rollback to savepoint s1_regrant'); }

      // Sabotage: a column-only right (no table right at all). The column half of the line must see it.
      await db.query('savepoint s1_column');
      try {
        await db.query('grant select (email) on foundation.members to service_role');
        const red = await identity();
        E(`1. sabotage: given select on one column of foundation.members, the server's line goes red, naming it (${lineOf(red.lines).slice(0, 180)})`,
          !red.ok && /^❌/.test(lineOf(red.lines)) && /service_role SELECT on foundation\.members/.test(lineOf(red.lines))
          && (await heldOnGuestList(db, ['service_role'])).join() === 'service_role SELECT on foundation.members');
      } catch (e) { E(`1. sabotage: a column right for the server (${describeDbError(e)})`, false); }
      finally { await db.query('rollback to savepoint s1_column'); }

      // MAINTAIN (new in Postgres 17) is one of the rights the side-door line now names: given to signed-in people, it goes red.
      const sideOf = (lines: string[]) => lines.find((l) => /may not add, change or remove guests directly/.test(l)) ?? 'no such line';
      await db.query('savepoint s1_maintain');
      try {
        await db.query('grant maintain on foundation.members to authenticated');
        const red = await identity();
        E(`1. sabotage: given MAINTAIN on foundation.members, signed-in people turn the side-door line red, naming it (${sideOf(red.lines).slice(0, 180)})`,
          !red.ok && /^❌/.test(sideOf(red.lines)) && /authenticated MAINTAIN on foundation\.members/.test(sideOf(red.lines)));
      } catch (e) { E(`1. sabotage: MAINTAIN for signed-in people (${describeDbError(e)})`, false); }
      finally { await db.query('rollback to savepoint s1_maintain'); }
    } catch (e) {
      E(`1. the server's rights on the guest list (${describeDbError(e)})`, false);
    } finally { await db.query('rollback to savepoint s1'); }
  } catch (e) {
    expect(`security0012 (${describeDbError(e)})`, false);
  } finally {
    await db.query('rollback to savepoint security0012');
  }
}
