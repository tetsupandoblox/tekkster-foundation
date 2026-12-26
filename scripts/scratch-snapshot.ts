// Task 6 — the before-and-after behaviour snapshot, on scratch (design §7, Review Focus 1). Called by
// scripts/test-scratch.ts after the foundation is installed and setup has run, inside its one rolled-back
// transaction; every part runs in a savepoint that is rolled back. Since 0.8.1 it runs on 0001-0011 (the app
// list is read from foundation.apps, which exists from 0007), with the Supabase-style default privileges in force.
import type pg from 'pg';
import { addMadeUpSignIn, claimsFor, handoverSql, HANDOVER_PRECONDITION, OWNERSHIP, PUBLIC_WRAPPERS, verifyHandover, type OwnershipMap } from '../src/db/index';
import { addSnapshotWorld, answerCounts, checkFoundationIdentity, answerKind, checkSnapshotCoverage, FOUNDATION_PROBES, snapshot, snapshotCoverage, snapshotDiff, substanceFailures, type Probe } from '../src/checks/index';

type Expect = (label: string, pass: boolean) => void;

// The security-definer functions 0007 to 0011 added, none of them named by a snapshot probe (the probes were written for
// 0006). (0010 adds none: it re-creates request_change and my_account. 0011 re-creates them again, and adds the requests read.) Each one's behaviour is proved by the block named beside it. Update this list, with its block, when a migration
// adds a definer; the coverage assertion goes red for a definer that is in neither this list nor the probes.
//   access0007 (scripts/test-scratch.ts): can/can_use (both schemas) and is_platform_owner/caller_member_id through them
//     ("can() is false for ...", "...and true where a square ticks it", "a signed-out visitor can't even ask"); role_copy_for,
//     copy_member_role, member_role_is_a_copy ("the role copy follows the foundation square", "a direct change of members.role ... is refused");
//     forget_squares ("a member who leaves loses their squares"); app_owner_hands_over_first ("an App owner can't leave").
//   change0008 (scripts/scratch-change0008.ts): request_change (both schemas), declare, verify_change_log, and log_check's chain.
//   reads0009 (scripts/scratch-reads0009.ts): the four ostiarch_* reads (both schemas), my_account (both), log_check (both),
//     may_see_member, display_name.
//   requests0011 (scripts/scratch-requests0011.ts): ostiarch_requests (both schemas): who sees which request, no new eyes,
//     the abstentions, and its locks and rights.
export const DEFINERS_0007_TO_0011: Record<string, 'access0007' | 'change0008' | 'reads0009' | 'requests0011'> = {
  'foundation.app_owner_hands_over_first': 'access0007', 'foundation.caller_member_id': 'access0007', 'foundation.can': 'access0007',
  'foundation.can_use': 'access0007', 'foundation.copy_member_role': 'access0007', 'foundation.forget_squares': 'access0007',
  'foundation.is_platform_owner': 'access0007', 'foundation.member_role_is_a_copy': 'access0007', 'foundation.role_copy_for': 'access0007',
  'public.can': 'access0007', 'public.can_use': 'access0007',
  'foundation.declare': 'change0008', 'foundation.request_change': 'change0008', 'foundation.verify_change_log': 'change0008',
  'public.request_change': 'change0008',
  'foundation.display_name': 'reads0009', 'foundation.log_check': 'reads0009', 'foundation.may_see_member': 'reads0009',
  'foundation.my_account': 'reads0009', 'foundation.ostiarch_app_roles': 'reads0009', 'foundation.ostiarch_apps': 'reads0009',
  'foundation.ostiarch_grid': 'reads0009', 'foundation.ostiarch_log': 'reads0009',
  'public.log_check': 'reads0009', 'public.my_account': 'reads0009', 'public.ostiarch_app_roles': 'reads0009',
  'public.ostiarch_apps': 'reads0009', 'public.ostiarch_grid': 'reads0009', 'public.ostiarch_log': 'reads0009',
  'foundation.ostiarch_requests': 'requests0011', 'public.ostiarch_requests': 'requests0011',
};
const blockCounts = () => ['access0007', 'change0008', 'reads0009', 'requests0011'].map((b) => `${Object.values(DEFINERS_0007_TO_0011).filter((x) => x === b).length} by ${b}`).join(', ');

// After 0011: the functions no probe names must be exactly the listed 0007-0011 ones (and every 0006 one is named).
export function definerCoverageAfter0011(cov: { found: string[]; uncovered: string[] }, definersAt0006: string[], listed: string[] = Object.keys(DEFINERS_0007_TO_0011)) {
  const uncovered0006 = cov.uncovered.filter((f) => definersAt0006.includes(f));
  const extra = cov.uncovered.filter((f) => !definersAt0006.includes(f) && !listed.includes(f));
  const missing = listed.filter((f) => !cov.uncovered.includes(f));
  return { ok: uncovered0006.length === 0 && extra.length === 0 && missing.length === 0, uncovered0006, extra, missing, expected: listed };
}

// The strict claim, at the 0006 position (before 0007 adds anything): every security-definer function there is named by a
// probe. Called by scripts/test-scratch.ts right after 0006 is applied. Returns the 0006 definers.
export async function coverageAt0006(db: pg.Client, expect: Expect): Promise<string[]> {
  const cov = await snapshotCoverage(db, FOUNDATION_PROBES);
  const line = await checkSnapshotCoverage(db);
  expect(`at 0006 every security-definer function is named by a probe (${cov.found.length - cov.uncovered.length}/${cov.found.length}${cov.uncovered.length ? `; not covered: ${cov.uncovered.join(', ')}` : ''}; the coverage line is ${line.ok ? 'green' : 'red'})`,
    cov.found.length >= 10 && cov.uncovered.length === 0 && line.ok);
  await db.query('savepoint dummy_definer0006');
  try {
    await db.query(`create function foundation.dummy_definer_for_coverage() returns int language sql security definer set search_path = '' as $f$ select 1 $f$`);
    const bad = await snapshotCoverage(db, FOUNDATION_PROBES);
    const badLine = await checkSnapshotCoverage(db);
    expect(`...sabotage: a new security-definer function that no probe names turns the 0006 coverage claim red (${bad.uncovered.join(', ') || 'none'}; coverage line ${badLine.ok ? 'green' : 'red'})`,
      bad.uncovered.join() === 'foundation.dummy_definer_for_coverage' && !badLine.ok);
  } catch (e) { expect(`...sabotage at 0006 (${(e as Error).message})`, false); }
  finally { await db.query('rollback to savepoint dummy_definer0006'); }
  return cov.found;
}

// definersAt0006: the security-definer functions (schema.name) that existed at 0006, when these probes were written.
// The probes name those; the functions 0007-0011 added (can, request_change, the Ostiarch reads...) are probed by their
// own blocks (access0007, change0008, reads0009, requests0011), so the coverage claim here is about the 0006 set.
export async function snapshotRehearsal(db: pg.Client, expect: Expect, definersAt0006: string[]): Promise<void> {
  // Task 6 — the before-and-after behaviour snapshot (design §7, Review Focus 1): the same questions, as every
  // kind of visitor, before and after ownership moves to foundation_owner. Identical answers and effects.
  const PEOPLE = { owner: 'snap-owner@scratch-test.example.com', admin: 'snap-admin@scratch-test.example.com', member: 'snap-member@scratch-test.example.com', stranger: 'snap-stranger@scratch-test.example.com' };
  const none = { foundation: [], palimpath: [], vehiclecomparo: [] };
  // The foundation's part of the handover, on the database as it is now (0001-0011): every wrapper, 0007's, 0008's, 0009's and 0011's doorways included.
  const FOUNDATION_ONLY: OwnershipMap = { schemas: { ...none, foundation: ['foundation'] }, publicObjects: { ...none, foundation: [...PUBLIC_WRAPPERS] }, ledgers: OWNERSHIP.ledgers };
  // withPrecondition false: the old sabotage C below must reach the snapshot, so it skips the precondition (which,
  // since the final fix wave, refuses that very state first: case C0).
  const handOver = async (withPrecondition = true) => {
    for (const s of handoverSql(FOUNDATION_ONLY)) if (withPrecondition || s !== HANDOVER_PRECONDITION) await db.query(s);
  };
  const ownerOfMembers = async () => (await db.query(`select pg_get_userbyid(relowner) as o from pg_class where oid = 'foundation.members'::regclass`)).rows[0].o as string;
  // A. GREEN: the real 0006, nothing broken.
  await db.query('savepoint snap_green');
  try {
    await addSnapshotWorld(db, PEOPLE);
    const before = await snapshot(db, FOUNDATION_PROBES, PEOPLE);
    await handOver();
    const after = await snapshot(db, FOUNDATION_PROBES, PEOPLE);
    const diff = snapshotDiff(before, after);
    expect(`the snapshot is identical before and after the handover (${Object.keys(before).length} probes, ${diff.length} differ${diff.length ? `: ${diff.slice(0, 4).join(' | ')}` : ''})`, diff.length === 0 && Object.keys(before).length === Object.keys(after).length);
    // Positive counts: identical emptiness would also pass the diff, so the answers must be seen to have substance.
    const counts = answerCounts(before);
    expect(`...and the probes saw something: ${counts.substantive} substantive answers, ${counts['null or false']} null-or-false, ${counts.empty} empty, ${counts.refused} refused, of ${Object.keys(before).length}`,
      counts.substantive >= 40 && counts.refused >= 20);
    const unanchored = substanceFailures(before);
    expect(`...and each privileged function says the right thing to the right visitor before the handover (${unanchored.length} anchors fail${unanchored.length ? `: ${unanchored.join(' | ')}` : ''})`, unanchored.length === 0);
    const q = (n: string) => JSON.stringify(after[n]);
    expect('...each signed-in person is told their own address, and the signed-out are refused', /snap-owner@/.test(q('public.current_email() as owner')) && /snap-stranger@/.test(q('public.current_email() as stranger')) && q('public.current_email() as anon') === '{"error":"42501"}');
    expect('...leaving forgot the leaver\'s own login (and account when nothing else is on it) and no one else\'s, gamer name included', /"gamer_names_left":"0","member_accounts":"1","member_logins":"1","now_former":"1","others_accounts":"3","others_logins":"3"/.test(q("someone leaving, as the guest list owner (their sign-in records and logins go, no one else's)")) && /"admin_accounts":"0","admin_logins":"0","others_accounts":"3","others_logins":"4"/.test(q("someone leaving whose only login is the leaver's: the account goes too, no one else's")));
    expect('...a duplicate gamer name, a blank one and one for a former guest are each refused', ['the same name twice (ignoring capitals and spaces)', 'a blank name', 'not for a former guest'].every((n) => /"error"/.test(q(`the gamer name rules: ${n}`))));
    // Since 0.8.2 (0012) the server holds no right on the guest list, so its add through the view is refused, before and after:
    // the stamp is proved by the table owner's add (the trigger path), as on live.
    expect(`...a guest added to the guest list is stamped with who added them (as the table owner), and the server's add through the view is refused (${q('a guest added by the server (the stamp)')})`,
      /"stamped_by_admin":true/.test(q('a guest added as the table owner (the stamp, trigger path)')) && q('a guest added by the server (the stamp)') === '{"error":"42501"}');
    const cov = await snapshotCoverage(db, FOUNDATION_PROBES);
    const line = await checkSnapshotCoverage(db);
    // Coverage at the end (after 0011). The 0006 definers must ALL be named by a probe, and the ones 0007-0011 added are not (their
    // behaviour is proved by their own blocks, named in DEFINERS_0007_TO_0011). So the unprobed set must EQUAL that list:
    // a new definer nobody listed, or one of the 0006 set gone unprobed, is red. (The strict 0006 claim is asserted at the
    // 0006 position, in scripts/test-scratch.ts.)
    const held = definerCoverageAfter0011(cov, definersAt0006);
    expect(`every security-definer function that 0006 had is named by a probe (${definersAt0006.length - held.uncovered0006.length}/${definersAt0006.length}${held.uncovered0006.length ? `; not covered: ${held.uncovered0006.join(', ')}` : ''}; adopted names not on scratch: ${cov.notFound.join(', ')}), and the ${held.expected.length} that 0007-0011 added are exactly the ones no probe names (${held.extra.length} unlisted, ${held.missing.length} listed but now probed or gone), each proved by its own block: ${blockCounts()}; the coverage line is ${line.ok ? 'green' : 'red'} because it names those ${cov.uncovered.length}`,
      definersAt0006.length >= 10 && held.ok && held.expected.length === Object.keys(DEFINERS_0007_TO_0011).length && cov.found.length === definersAt0006.length + held.expected.length && line.ok === false);
    // Sabotage: a dummy security-definer function, in a savepoint, that nobody listed and no probe names, turns the claim red .
    await db.query('savepoint dummy_definer');
    try {
      // As foundation_owner: after the handover above, master may not create in the foundation schema.
      await db.query('set local role foundation_owner');
      await db.query(`create function foundation.dummy_definer_for_coverage() returns int language sql security definer set search_path = '' as $f$ select 1 $f$`);
      await db.query('reset role');
      const dummy = definerCoverageAfter0011(await snapshotCoverage(db, FOUNDATION_PROBES), definersAt0006);
      expect(`...sabotage: a new security-definer function (foundation.dummy_definer_for_coverage) that no probe names and no list holds turns the 0007-0011 coverage claim red (${dummy.extra.length} unlisted: ${dummy.extra.join(', ') || 'none'})`,
        !dummy.ok && dummy.extra.length === 1 && dummy.extra[0] === 'foundation.dummy_definer_for_coverage');
    } catch (e) { expect(`...sabotage: a dummy definer (${(e as Error).message})`, false); }
    finally { await db.query('rollback to savepoint dummy_definer'); await db.query('reset role'); }
    // And the other direction: a 0007-0011 definer dropped from the list (as if forgotten) is red as well.
    {
      const trimmed = definerCoverageAfter0011(cov, definersAt0006, Object.keys(DEFINERS_0007_TO_0011).filter((f) => f !== 'foundation.declare'));
      expect(`...sabotage: a 0007-0011 definer missing from the list (foundation.declare) turns the claim red (${trimmed.extra.length} unlisted: ${trimmed.extra.join(', ') || 'none'})`, !trimmed.ok && trimmed.extra.join() === 'foundation.declare');
    }
    // Sabotage of the coverage line itself: drop the probes that name one function → red; look at nothing → red.
    const fewer = FOUNDATION_PROBES.filter((p) => !/add_former_guest/.test(JSON.stringify(p.sql)));
    const gap = await snapshotCoverage(db, fewer);
    expect(`the coverage line goes red when a function has no probe (${gap.uncovered.join(', ') || 'none'})`, gap.uncovered.includes('foundation.add_former_guest'));
    // The check itself (not a re-derivation of its rule), pointed at a schema with no function in it: it must say not-ok.
    const blind = await checkSnapshotCoverage(db, FOUNDATION_PROBES, { schemas: ['no_such_schema'], publicNames: [] });
    expect(`...and checkSnapshotCoverage itself is red when it sees no function at all (ok: ${blind.ok})`, blind.ok === false);
    const gapCheck = await checkSnapshotCoverage(db, fewer);
    expect(`...and red when a function has no probe (ok: ${gapCheck.ok}; ${gapCheck.lines.find((l) => /not covered/.test(l))?.slice(0, 110) ?? 'no such line'})`, gapCheck.ok === false);
  } catch (e) {
    expect(`the snapshot, before and after the handover (${(e as Error).message})`, false);
  } finally { await db.query('rollback to savepoint snap_green'); }
  // B. The six kinds of visitor "who am I" (carried from the pre-handover test): same answers after the handover.
  await db.query('savepoint snap_whoami');
  try {
    await addSnapshotWorld(db, PEOPLE);
    // SUNSET(leaving-supabase): the snapshot inserts made-up rows into auth.users and auth.identities (register entry 5) and signs visitors in through request.jwt.claims (entry 6).
    const ownerSub = (await db.query('select id from auth.users where email = $1', [PEOPLE.owner])).rows[0].id as string;
    const login = (user: string, provider: string, email: string, verified: boolean) => db.query(
      `insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
       values ($1, $2, $3, $4, now(), now(), now())`,
      [`made-up-${provider}-${verified}-${user}`, user, JSON.stringify({ sub: `made-up-${user}`, email, email_verified: verified }), provider]);
    const unverified = await addMadeUpSignIn(db, 'whoami-unverified@scratch-test.example.com');
    await db.query('update auth.identities set identity_data = identity_data || \'{"email_verified": false}\' where user_id = $1', [unverified]);
    const github = await addMadeUpSignIn(db, 'whoami-github@scratch-test.example.com');
    await db.query("update auth.identities set provider = 'github', provider_id = 'made-up-gh-' || user_id where user_id = $1", [github]);
    const linked = await addMadeUpSignIn(db, ' WhoAmI-Linked@scratch-test.example.com');
    await login(linked, 'azure', 'whoami-second@scratch-test.example.com', true);
    const kinds: [string, string | null][] = [['owner', ownerSub], ['unverified', unverified], ['github', github], ['two logins, spacing and capitals', linked],
      ['uid with no account', '00000000-0000-4000-8000-0000000000aa'], ['no claims', null]];
    const probes: Probe[] = kinds.flatMap(([label, sub]) => ['foundation.current_email()', 'public.current_email()', 'foundation.is_member()'].map((f): Probe => ({
      name: `${f}, ${label}`, visitor: 'server',
      // The public wrapper is asked as a signed-in visitor; the foundation's own schema as the guest list's owner.
      sql: [`select set_config('request.jwt.claims', '${sub ? JSON.stringify(claimsFor(sub, PEOPLE.owner)) : ''}', true)`,
        f.startsWith('foundation.') ? 'set local role {tableOwner}' : 'set local role authenticated', `select ${f} as r`],
    })));
    const before = await snapshot(db, probes, PEOPLE);
    await handOver();
    const after = await snapshot(db, probes, PEOPLE);
    const diff = snapshotDiff(before, after);
    const withAddress = Object.entries(before).filter(([n, a]) => /current_email/.test(n) && /@/.test(JSON.stringify(a))).length;
    expect(`"who am I" is identical after the handover for all six kinds of visitor (${Object.keys(before).length} probes, ${withAddress} with an address, ${diff.length} differ${diff.length ? `: ${diff.join(' | ')}` : ''})`,
      diff.length === 0 && Object.keys(before).length === 18 && withAddress >= 4);
  } catch (e) {
    expect(`"who am I", six kinds of visitor, before and after (${(e as Error).message})`, false);
  } finally { await db.query('rollback to savepoint snap_whoami'); }
  // C0. Final review I1: the handover before 0006 (L3 before L2) is REFUSED by its precondition, with nothing written.
  // Each part of the precondition is broken in turn: 0001's current_email body; 0001-style forget_sign_in; the
  // chokepoints' grant to foundation_owner taken away.
  const OLD_CURRENT_EMAIL = `create or replace function foundation.current_email() returns text language sql stable security definer set search_path = '' as $$
      select lower(trim(i.identity_data ->> 'email')) from auth.identities i where i.user_id = auth.uid()
        and i.provider in ('google', 'azure') and coalesce((i.identity_data ->> 'email_verified')::boolean, false) order by i.created_at, i.id limit 1 $$`;
  const breaks: [string, string, RegExp][] = [
    ['current_email() with 0001\'s body', OLD_CURRENT_EMAIL, /0006 has not run here/],
    ['forget_sign_in() not calling the chokepoint', `create or replace function foundation.forget_sign_in() returns trigger language plpgsql security definer set search_path = '' as $f$ begin return null; end $f$`, /0006 has not run here/],
    ['foundation_owner without its right on my_verified_email', 'revoke execute on function foundation_signin.my_verified_email() from foundation_owner', /may not run the sign-in chokepoints/],
  ];
  for (const [what, breakIt, words] of breaks) {
    await db.query('savepoint snap_pre');
    try {
      await db.query(breakIt);
      const ownerBefore = await ownerOfMembers();
      let refused = '';
      await db.query('savepoint snap_pre_try');
      try { await handOver(); } catch (e) { refused = (e as Error).message; }
      await db.query('rollback to savepoint snap_pre_try');
      expect(`SABOTAGE (I1) ${what}: the handover is refused by its precondition (${refused.slice(0, 110) || 'NOT refused'}), and the guest list is still ${ownerBefore}'s`,
        words.test(refused) && /nothing written/.test(refused) && ownerBefore === 'postgres' && (await ownerOfMembers()) === 'postgres');
    } catch (e) {
      expect(`sabotage (I1) ${what} (${(e as Error).message})`, false);
    } finally { await db.query('rollback to savepoint snap_pre'); }
  }
  // ...and with 0006 in place the precondition passes (the plain handover above, case A, ran through it).

  // C. Sabotage (the anti-goal): without 0006, current_email() reads auth.identities itself. Owned by
  // foundation_owner, row rules and missing rights now apply to it: the diff must name it. (The precondition is
  // skipped here, so the snapshot can show what it would have let through.)
  await db.query('savepoint snap_sab1');
  try {
    await addSnapshotWorld(db, PEOPLE);
    await db.query(OLD_CURRENT_EMAIL);
    const before = await snapshot(db, FOUNDATION_PROBES, PEOPLE);
    await handOver(false);
    const after = await snapshot(db, FOUNDATION_PROBES, PEOPLE);
    const diff = snapshotDiff(before, after);
    expect(`SABOTAGE without 0006, the direct auth.identities read breaks after the handover, and the diff names it (${diff.length} probes: ${diff.slice(0, 2).map((d) => d.slice(0, 70)).join(' | ')})`,
      diff.some((d) => /^foundation\.current_email\(\) as owner/.test(d)) && diff.some((d) => /^public\.current_email\(\) as owner/.test(d)));
  } catch (e) {
    expect(`sabotage: current_email() without 0006 (${(e as Error).message})`, false);
  } finally { await db.query('rollback to savepoint snap_sab1'); }
  // D. Sabotage of a write effect: the owner of the leaving trigger loses its right on the chokepoint.
  await db.query('savepoint snap_sab2');
  try {
    await addSnapshotWorld(db, PEOPLE);
    const before = await snapshot(db, FOUNDATION_PROBES, PEOPLE);
    await handOver();
    await db.query('revoke execute on function foundation_signin.forget_sign_in_records(uuid, text) from foundation_owner');
    const after = await snapshot(db, FOUNDATION_PROBES, PEOPLE);
    const diff = snapshotDiff(before, after);
    expect(`SABOTAGE the leaving trigger's owner loses its right on the chokepoint, and the diff names the leaving probes (${diff.length}: ${diff.slice(0, 2).map((d) => d.slice(0, 60)).join(' | ')})`,
      diff.some((d) => /^someone leaving, as the guest list owner/.test(d)) && diff.some((d) => /^foundation\.leave_guest_list\(admin\) as owner/.test(d)));
  } catch (e) {
    expect(`sabotage: the leaving effect (${(e as Error).message})`, false);
  } finally { await db.query('rollback to savepoint snap_sab2'); }

  // E. SILENT sabotage (the literal worst case): FORCE ROW LEVEL SECURITY on the guest list after the handover. Its
  // new owner now obeys the row rules, matches none, and every definer function reading the table quietly answers
  // false or empty, with no error anywhere. The diff must name them, and they must be seen to be silent.
  await db.query('savepoint snap_sab3');
  try {
    await addSnapshotWorld(db, PEOPLE);
    const before = await snapshot(db, FOUNDATION_PROBES, PEOPLE);
    await handOver();
    await db.query('set local role foundation_owner');
    await db.query('alter table foundation.members force row level security');
    await db.query('reset role');
    const after = await snapshot(db, FOUNDATION_PROBES, PEOPLE);
    const diff = snapshotDiff(before, after);
    const silent = ['foundation.is_member() as owner', 'foundation.directory() as owner', 'foundation.my_member() as owner'].map((n) => answerKind(after[n]));
    expect(`SABOTAGE force row security on the guest list, the definer functions go quietly false/empty, and the diff names them (${diff.length} probes: ${diff.slice(0, 2).map((d) => d.slice(0, 80)).join(' | ')}; their answers now: ${silent.join(', ')})`,
      ['foundation.is_member() as owner', 'foundation.directory() as owner', 'foundation.may_read_member(member) as admin', 'foundation.hook_before_user_created(member) as server'].every((n) => diff.some((d) => d.startsWith(n + ':')))
      && silent.every((k) => k === 'null or false' || k === 'empty'));
  } catch (e) {
    expect(`sabotage: force row security (${(e as Error).message})`, false);
  } finally { await db.query('rollback to savepoint snap_sab3'); }
  // F. Sabotage of a right: the sign-in service loses its right to call the bouncer after the handover. The probe
  // of the right itself shows it in the diff, not just a refusal somewhere downstream.
  await db.query('savepoint snap_sab4');
  try {
    await addSnapshotWorld(db, PEOPLE);
    const before = await snapshot(db, FOUNDATION_PROBES, PEOPLE);
    await handOver();
    await db.query('set local role foundation_owner');
    // SUNSET(leaving-supabase): revokes from supabase_auth_admin, Supabase's sign-in service account (register entry 7), and from authenticated (entry 6).
    await db.query('revoke execute on function foundation.hook_before_user_created(jsonb) from supabase_auth_admin');
    await db.query('revoke execute on function foundation.may_read_member(text) from authenticated');
    await db.query('reset role');
    const diff = snapshotDiff(before, await snapshot(db, FOUNDATION_PROBES, PEOPLE));
    expect(`SABOTAGE the sign-in service and signed-in visitors lose their execute rights, and the diff names the rights (${diff.length} probes: ${diff.slice(0, 3).map((d) => d.slice(0, 70)).join(' | ')})`,
      diff.some((d) => /^the sign-in service may run foundation\.hook_before_user_created: was .*true.*now .*false/.test(d)) && diff.some((d) => /^signed-in visitors may run foundation\.may_read_member: was .*true.*now .*false/.test(d)));
  } catch (e) {
    expect(`sabotage: execute rights (${(e as Error).message})`, false);
  } finally { await db.query('rollback to savepoint snap_sab4'); }
  // G. Sabotage of a raise's words: another trigger refuses an ID change first, with the same SQLSTATE (P0001) and
  // different words. Only P0001 compares messages, so this is seen; a changed permission message is not (unit-tested).
  await db.query('savepoint snap_sab5');
  try {
    await addSnapshotWorld(db, PEOPLE);
    const before = await snapshot(db, FOUNDATION_PROBES, PEOPLE);
    await handOver();
    await db.query('set local role foundation_owner');
    await db.query(`create function foundation.scratch_other_words() returns trigger language plpgsql set search_path = '' as $g$ begin raise exception 'other words'; end $g$`);
    await db.query('create trigger aaa_other_words before update on foundation.members for each row when (old.id is distinct from new.id) execute function foundation.scratch_other_words()');
    await db.query('reset role');
    const after = await snapshot(db, FOUNDATION_PROBES, PEOPLE);
    const diff = snapshotDiff(before, after);
    expect(`SABOTAGE a raise says other words with the same code, and the diff names it (${diff.length} probes: ${diff.slice(0, 1).map((d) => d.slice(0, 150)).join(' | ')})`,
      diff.length === 1 && /^a member ID never changes: .*P0001.*other words/.test(diff[0]));
  } catch (e) {
    expect(`sabotage: a raise's words (${(e as Error).message})`, false);
  } finally { await db.query('rollback to savepoint snap_sab5'); }
  // H. Sabotage of the anchors: is_member() quietly says false to everyone, and the guest list's rule lets everyone
  // read everyone. BOTH snapshots would say the same (so a diff is empty), but the anchors on the before-answers go red.
  await db.query('savepoint snap_sab6');
  try {
    await addSnapshotWorld(db, PEOPLE);
    const some = FOUNDATION_PROBES.filter((p) => /^(foundation\.is_member\(\)|guest list read)/.test(p.name));
    const fine = substanceFailures(await snapshot(db, some, PEOPLE)).filter((f) => /is_member|reads/.test(f)).length;
    await db.query(`create or replace function foundation.is_member() returns boolean language sql stable security definer set search_path = '' as $$ select false $$`);
    await db.query('drop policy members_read_self_or_managers on foundation.members');
    await db.query('create policy members_read_self_or_managers on foundation.members for select to authenticated using (true)');
    const quiet = await snapshot(db, some, PEOPLE);
    const failing = substanceFailures(quiet).filter((f) => /is_member|reads/.test(f));
    expect(`SABOTAGE a function quietly false to everyone and a privacy rule open to everyone: the anchors name them though a before/after diff would be empty (${fine} failing normally; ${failing.length} now: ${failing.map((f) => f.slice(0, 50)).join(' | ')})`,
      fine === 0 && failing.some((f) => /is_member true for the owner/.test(f)) && failing.some((f) => /a member reads only their own row/.test(f)) && failing.some((f) => /a stranger reads no row/.test(f) || /reads at least the three/.test(f)));
  } catch (e) {
    expect(`sabotage: the anchors (${(e as Error).message})`, false);
  } finally { await db.query('rollback to savepoint snap_sab6'); }
  // I. The identity check's bouncer lines after the handover (found by VehicleComparo's rehearsal, Task 9): the master
  // that runs the checks no longer owns the hook, so the check asks as the owner role. Green after the handover; and
  // still red when the bouncer is broken (it lets a stranger in), so the lines have not gone blind.
  await db.query('savepoint snap_hook');
  try {
    await addSnapshotWorld(db, PEOPLE);
    const sub = (await db.query('select id from auth.users where email = $1', [PEOPLE.owner])).rows[0].id as string;
    const hookLines = (r: { lines: string[] }) => r.lines.filter((l) => /hook_before_user_created admits a guest/.test(l));
    await handOver();
    const r = await checkFoundationIdentity(db, { userId: sub, email: PEOPLE.owner });
    const lines = hookLines(r);
    expect(`after the handover both bouncer lines of the identity check are green (${lines.length} lines: ${lines.map((l) => l.slice(0, 2)).join(' ')})`, lines.length === 2 && lines.every((l) => l.startsWith('✅')));
    await db.query('set local role foundation_owner');
    await db.query(`create or replace function foundation.hook_before_user_created(event jsonb) returns jsonb language sql security definer set search_path = '' as $$ select '{}'::jsonb $$`);
    await db.query('reset role');
    const broken = hookLines(await checkFoundationIdentity(db, { userId: sub, email: PEOPLE.owner }));
    expect(`...and red when the bouncer lets a stranger in (${broken.filter((l) => l.startsWith('❌')).length} of ${broken.length} red)`, broken.length === 2 && broken.some((l) => l.startsWith('❌')));
  } catch (e) {
    expect(`the identity check's bouncer lines after the handover (${(e as Error).message})`, false);
  } finally { await db.query('rollback to savepoint snap_hook'); }
  // I2 (review M1). Asking as the owner is faithful only while the hook is security definer and the sign-in service may
  // run both hooks. Sabotage once each: the foundation hook made security invoker (the line must go red on its own,
  // though it still admits and refuses correctly as the owner); the public hook's execute taken from the sign-in service.
  await db.query('savepoint snap_hook2');
  try {
    await addSnapshotWorld(db, PEOPLE);
    const sub = (await db.query('select id from auth.users where email = $1', [PEOPLE.owner])).rows[0].id as string;
    await handOver();
    const green = await checkFoundationIdentity(db, { userId: sub, email: PEOPLE.owner });
    const defLines = (r: { lines: string[] }) => r.lines.filter((l) => /hook_before_user_created admits a guest.*security definer/.test(l));
    const authLine = (r: { lines: string[] }) => r.lines.filter((l) => /the sign-in system may run the foundation bouncer and the public one/.test(l));
    expect(`after the handover the hook lines say security definer and the sign-in service may run both hooks (${defLines(green).length} + ${authLine(green).length} lines)`,
      defLines(green).length === 2 && defLines(green).every((l) => l.startsWith('✅')) && authLine(green).length === 1 && authLine(green)[0].startsWith('✅'));
    await db.query('savepoint snap_invoker');
    await db.query('set local role foundation_owner');
    await db.query(`create or replace function foundation.hook_before_user_created(event jsonb) returns jsonb language sql stable set search_path = '' as $$
      select case when exists (select 1 from foundation.members where email = lower(event #>> '{user,email}')) then '{}'::jsonb
        else jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'not on the guest list')) end $$`);
    await db.query('reset role');
    const inv = defLines(await checkFoundationIdentity(db, { userId: sub, email: PEOPLE.owner }));
    expect(`sabotage caught: the foundation hook made security invoker turns its line red (${inv.map((l) => l.slice(0, 2)).join(' ')})`, inv.length === 2 && inv.filter((l) => l.startsWith('❌')).length === 1 && /NO\)/.test(inv.find((l) => l.startsWith('❌')) ?? ''));
    await db.query('rollback to savepoint snap_invoker');
    await db.query('set local role foundation_owner');
    await db.query('revoke execute on function public.hook_before_user_created(jsonb) from supabase_auth_admin');
    await db.query('reset role');
    const noExec = authLine(await checkFoundationIdentity(db, { userId: sub, email: PEOPLE.owner }));
    expect(`sabotage caught: the sign-in service losing the public hook's execute turns the line red (${noExec.map((l) => l.slice(0, 2)).join(' ')})`, noExec.length === 1 && noExec[0].startsWith('❌'));
  } catch (e) {
    expect(`the identity check's hook lines (security definer, public hook execute) (${(e as Error).message})`, false);
  } finally { await db.query('rollback to savepoint snap_hook2'); }

  // J. Final review I2: the self-verifying handover, as db:roles handover runs it, on scratch (the foundation's suite
  // and a foundation-only map). Green as is; refused, naming the probes, when something breaks after the trial
  // handover; and either way nothing is left handed over (the trials are rolled back; only the caller's real
  // statements would commit).
  await db.query('savepoint snap_verify');
  try {
    const lines = await verifyHandover(db, { map: FOUNDATION_ONLY, suites: [], showValues: true });
    expect(`the self-verifying handover passes on scratch (${lines.join('; ')}), and leaves the guest list master's (${await ownerOfMembers()})`,
      lines.length === 1 && /^foundation: \d+ probes, identical/.test(lines[0]) && (await ownerOfMembers()) === 'postgres');
    let refused = '';
    try {
      await verifyHandover(db, { map: FOUNDATION_ONLY, suites: [], showValues: false, afterTrialHandover: async () => {
        await db.query('set local role foundation_owner');
        await db.query('alter table foundation.members force row level security');
        await db.query('reset role');
      } });
    } catch (e) { refused = (e as Error).message; }
    expect(`SABOTAGE (I2) force row security right after the trial handover: the check refuses, naming the probes without their values (${refused.slice(0, 140) || 'NOT refused'})`,
      /^handover refused, nothing written: \d+ of foundation's probes answer differently/.test(refused) && /foundation\.is_member\(\) as owner/.test(refused) && !/was \[/.test(refused)
      && (await ownerOfMembers()) === 'postgres');
  } catch (e) {
    expect(`the self-verifying handover on scratch (${(e as Error).message})`, false);
  } finally { await db.query('rollback to savepoint snap_verify'); }
}
