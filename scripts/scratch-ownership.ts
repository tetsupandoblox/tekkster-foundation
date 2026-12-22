// Where the app list comes from (Ostiarch phase 1, Task 4), on scratch. Two blocks, both called by scripts/test-scratch.ts
// inside its one rolled-back transaction, and each inside a savepoint it rolls back:
//   ownershipAt0006   live sits at 0006 until the owner applies 0007. On a database that old foundation.apps is not there,
//                     the app list comes from the code, and the migration-safety check must be GREEN (not red for 0007-0011
//                     objects that cannot exist yet) while still red for anything 0006 should have.
//   ownershipFromTable   after 0007: loadOwnership reads foundation.apps; the seed rows equal the code; the statements built
//                     from the table equal the code's; the check goes red when a 0007+ object is missing or a seed row
//                     drifts; and a FOURTH app, only a row in the table, is set up, bridged and judged like the first three.
// Made-up names only (a made-up fourth app, filemakerclone).
import type pg from 'pg';
import { CLOSING_SQL, DOORWAYS_0007, DOORWAYS_0008, DOORWAYS_0009, DOORWAYS_0011, handoverSql, loadOwnership, ownersOf, OWNERS, OWNERSHIP, seedDrift, setupSql, undoSql, type OwnershipMap } from '../src/db/index';
import { standardBridges } from '../src/db/bridges';
import { checkMigrationSafety } from '../src/checks/migration-safety';
import { standIns } from './scratch-roles';

type Expect = (label: string, pass: boolean) => void;
const reds = (r: { lines: string[] }) => r.lines.filter((l) => l.startsWith('❌'));
const brief = (l: string) => l.replace(/^[✅❌] /, '').slice(0, 70);
const run = async (db: pg.Client, sqls: string[]) => { for (const s of sqls) await db.query(s); };
// The check's lines on a database at 0006 (the extensions line, the app list, the ledgers... counted once on scratch).
const PINNED_LINES_0006 = 12;
const same = (a: string[], b: string[]) => a.length === b.length && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

// What the code map says at 0007: the doorways of 0008, 0009 and 0011 are not there yet.
export const codeAt0007 = (): OwnershipMap =>
  ({ ...OWNERSHIP, publicObjects: { ...OWNERSHIP.publicObjects, foundation: OWNERSHIP.publicObjects.foundation.filter((n) => ![...DOORWAYS_0008, ...DOORWAYS_0009, ...DOORWAYS_0011].includes(n)) } });

// Called inside block access0007, right after 0007 is applied (and before 0008): the statements the commands build from the
// table are BYTE-IDENTICAL to the ones built from the code map (cut to what 0007 holds).
export async function tableEqualsCodeAt0007(db: pg.Client, expect: Expect): Promise<void> {
  const { map, source } = await loadOwnership(db);
  const code = codeAt0007();
  const [h, hc, u, uc, s, sc] = [handoverSql(map), handoverSql(code), undoSql(map), undoSql(code), setupSql(map), setupSql(code)];
  expect(`ownershipFromTable: after 0007 loadOwnership says ${source} (${ownersOf(map).length} apps), and handoverSql, undoSql and setupSql built from the table are byte-identical to the code's (${h.length}, ${u.length} and ${s.length} statements)`,
    source === 'table' && h.length > 20 && JSON.stringify(h) === JSON.stringify(hc) && JSON.stringify(u) === JSON.stringify(uc) && JSON.stringify(s) === JSON.stringify(sc)
    && JSON.stringify(map) === JSON.stringify(code));
}

export async function ownershipAt0006(db: pg.Client, expect: Expect): Promise<void> {
  await db.query('savepoint own0006');
  try {
    // As the CLI runs it: an empty search path (rolled back with the savepoint). The apps' own objects are stand-ins.
    await db.query("set local search_path = ''");
    await standIns(db);
    const there = (await db.query(`select to_regclass('foundation.apps') is not null as t`)).rows[0].t as boolean;
    const got = await loadOwnership(db);
    expect(`ownership0006: at 0006 foundation.apps is not there (${there}), so loadOwnership gives the code map, source "${got.source}"`,
      there === false && got.source === 'code' && got.map.publicObjects.foundation.length === OWNERSHIP.publicObjects.foundation.length - [...DOORWAYS_0007, ...DOORWAYS_0008, ...DOORWAYS_0009, ...DOORWAYS_0011].length
      && [...DOORWAYS_0007, ...DOORWAYS_0008, ...DOORWAYS_0009, ...DOORWAYS_0011].every((n) => !got.map.publicObjects.foundation.includes(n)));
    const r = await checkMigrationSafety(db, OWNERSHIP);
    const listLine = r.lines.find((l) => /app list/.test(l)) ?? 'no app list line';
    const bridgeLine = r.lines.find((l) => /the bridges are exactly/.test(l)) ?? '';
    expect(`ownership0006: on a database at 0006 the migration-safety check is green, not red for 0007-0011 objects that cannot exist yet (${r.lines.length} lines, ${reds(r).length} red; "${brief(listLine)}")`,
      r.ok && reds(r).length === 0 && /^✅ the app list comes from the code map \(3 apps\), because foundation\.apps does not exist yet: 0007 is not applied$/.test(listLine)
      && /0007's not applied yet, 0008's not applied yet/.test(bridgeLine) && r.lines.length === PINNED_LINES_0006);
    // Sabotage (once): the green is not blanket forgiveness. What 0006 itself made must still be there.
    await db.query('savepoint own0006_sab');
    try {
      await db.query('drop function public.member_directory()');
      const bad = await checkMigrationSafety(db, OWNERSHIP);
      expect(`ownership0006: ...sabotage: a 0006 doorway (public.member_directory) dropped, and the same check goes red naming it (${reds(bad).length} red: ${reds(bad).map(brief).join(' | ')})`,
        !bad.ok && reds(bad).length === 1 && /public\.member_directory: nothing found/.test(reds(bad)[0]));
    } catch (e) { expect(`ownership0006: sabotage (${(e as Error).message})`, false); }
    finally { await db.query('rollback to savepoint own0006_sab'); }
    await db.query('savepoint own0006_sab2');
    try {
      await db.query('set local role foundation_owner');
      await db.query('reset role');
      await db.query('revoke execute on function foundation.is_member() from palimpath_owner');
      const bad = await checkMigrationSafety(db, OWNERSHIP);
      expect(`ownership0006: ...sabotage: a 0006 bridge taken away (palimpath_owner loses is_member), and only the bridges line goes red (${reds(bad).length} red: ${reds(bad).map(brief).join(' | ')})`,
        !bad.ok && reds(bad).length === 1 && /the bridges are exactly/.test(reds(bad)[0]));
    } catch (e) { expect(`ownership0006: sabotage 2 (${(e as Error).message})`, false); }
    finally { await db.query('rollback to savepoint own0006_sab2'); }
    // Live may be at 0006 AND already handed over (L3 done, 0007 not applied): no table, the app list from code, the ledger
    // cutting the doorways, and every owner already moved. The same check, run as master (as the live check is), must be
    // green and say so; then red when something 0006 made is missing, stepping into foundation_owner (which now owns it) to remove it.
    await db.query('savepoint own0006_handed');
    try {
      const cut = await loadOwnership(db);
      await run(db, handoverSql(cut.map));
      const owner = (await db.query(`select pg_get_userbyid(proowner) as o from pg_proc where oid = 'public.member_directory()'::regprocedure`)).rows[0].o as string;
      const handed = await checkMigrationSafety(db, OWNERSHIP);
      const list = handed.lines.find((l) => /app list/.test(l)) ?? 'no app list line';
      const own = handed.lines.find((l) => /^[✅❌] every map entry is owned by its owner role/.test(l)) ?? 'no handed-over ownership line';
      expect(`ownership0006: at 0006 AND handed over (public.member_directory is foundation_owner's: ${owner === 'foundation_owner'}) the check is green and the app list still comes from the code map (${handed.lines.length} lines, ${reds(handed).length} red; "${brief(list)}"; "${brief(own)}")`,
        owner === 'foundation_owner' && cut.source === 'code' && handed.ok && reds(handed).length === 0 && handed.lines.length === PINNED_LINES_0006
        && /^✅ the app list comes from the code map \(3 apps\), because foundation\.apps does not exist yet: 0007 is not applied$/.test(list) && /^✅ every map entry is owned by its owner role/.test(own));
      await db.query('savepoint own0006_handed_sab');
      try {
        await db.query('set local role foundation_owner');
        await db.query('drop function public.member_directory()');
        await db.query('reset role');
        const bad = await checkMigrationSafety(db, OWNERSHIP);
        expect(`ownership0006: ...sabotage: at 0006 and handed over, a 0006 doorway (public.member_directory) is missing, and the check goes red naming it (${reds(bad).length} red: ${reds(bad).map(brief).join(' | ')})`,
          !bad.ok && reds(bad).length === 1 && /public\.member_directory: nothing found/.test(reds(bad)[0]));
      } catch (e) { expect(`ownership0006: handed-over sabotage (${(e as Error).message})`, false); }
      finally { await db.query('rollback to savepoint own0006_handed_sab'); await db.query('reset role'); }
    } catch (e) { expect(`ownership0006: at 0006 and handed over (${(e as Error).message})`, false); }
    finally { await db.query('rollback to savepoint own0006_handed'); await db.query('reset role'); }
  } catch (e) {
    expect(`ownership0006 (${(e as Error).message})`, false);
  } finally { await db.query('rollback to savepoint own0006'); }
}

export async function ownershipFromTable(db: pg.Client, expect: Expect): Promise<void> {
  const { map, source } = await loadOwnership(db);
  const drift = seedDrift(map, OWNERSHIP);
  expect(`ownershipFromTable: loadOwnership reads foundation.apps (source ${source}; ${ownersOf(map).join(', ')}), and its seed rows match the code map (${drift.length} drift${drift.length ? `: ${drift.join('; ')}` : ''})`,
    source === 'table' && same(ownersOf(map), [...OWNERS]) && ownersOf(map)[0] === 'foundation' && drift.length === 0);
  // The same statements as the code's, in the same entries; at 0010 the foundation's list is in another ORDER than the code's
  // (0008 and 0009 append their doorways after 0007's seed, which lists the adopted rules first), so as sets here. At 0007,
  // where the two lists have the same order, they are byte-identical: block access0007.
  const [h, hc, u, uc, s, sc] = [handoverSql(map), handoverSql(OWNERSHIP), undoSql(map), undoSql(OWNERSHIP), setupSql(map), setupSql(OWNERSHIP)];
  expect(`ownershipFromTable: at 0010 the table's handover, undo and setup statements are the code's, entry for entry (${h.length}, ${u.length} and ${s.length} statements; same set, order aside)`,
    h.length > 20 && same(h, hc) && same(u, uc) && JSON.stringify(s) === JSON.stringify(sc));

  await db.query('savepoint fromtable');
  try {
    await db.query("set local search_path = ''");
    await standIns(db);
    const r = await checkMigrationSafety(db, OWNERSHIP);
    const list = r.lines.find((l) => /app list/.test(l)) ?? 'no app list line';
    const overlap = r.lines.find((l) => /schemas overlap/.test(l)) ?? 'no overlap line';
    expect(`ownershipFromTable: the check is green and says the app list comes from foundation.apps (${r.lines.length} lines, ${reds(r).length} red; "${brief(list)}"; "${brief(overlap)}")`,
      r.ok && /^✅ the app list comes from foundation\.apps \(3 apps\), and its seed rows match the code map$/.test(list) && /^✅ no app's schemas overlap another's \(4 schemas of 3 apps\)$/.test(overlap));

    const sabotage = async (what: string, sqls: string[], pass: (red: string[]) => boolean) => {
      await db.query('savepoint own_sab');
      try {
        await run(db, sqls);
        const bad = await checkMigrationSafety(db, OWNERSHIP);
        expect(`ownershipFromTable: sabotage: ${what} (${reds(bad).length} red: ${reds(bad).map(brief).join(' | ')})`, !bad.ok && pass(reds(bad)));
      } catch (e) { expect(`ownershipFromTable: sabotage: ${what} (${(e as Error).message})`, false); }
      finally { await db.query('rollback to savepoint own_sab'); }
    };
    const dropPublic = (name: string) => `do $d$ declare f regprocedure; begin for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = '${name}' loop execute 'drop function ' || f; end loop; end $d$`;
    // Once 0007 IS applied, a missing 0007+ object is red (the table lists it, so the check expects it).
    await sabotage('a 0007 doorway (public.can_use) missing, with 0007 applied', [dropPublic('can_use')],
      (red) => red.some((l) => /public\.can_use: nothing found/.test(l)));
    await sabotage("a 0008 doorway (public.request_change) missing, with 0008 applied", [dropPublic('request_change')],
      (red) => red.some((l) => /public\.request_change: nothing found/.test(l)));
    await sabotage("a 0009 doorway (public.my_account) missing, with 0009 applied", [dropPublic('my_account')],
      (red) => red.some((l) => /public\.my_account: nothing found/.test(l)));
    await sabotage("a 0011 doorway (public.ostiarch_requests) missing, with 0011 applied", [dropPublic('ostiarch_requests')],
      (red) => red.some((l) => /public\.ostiarch_requests: nothing found/.test(l)));
    await sabotage("a 0007 bridge taken away (vehiclecomparo_owner loses foundation.can), with 0007 applied", ['revoke execute on function foundation.can(text, text) from vehiclecomparo_owner'],
      (red) => red.length === 1 && /the bridges are exactly.*1 missing: vehiclecomparo_owner execute on function foundation\.can/.test(red[0]));
    await sabotage('a seed row drifts (palimpath loses a schema in foundation.apps)', ["update foundation.apps set schemas = '{palimpath}' where id = 'palimpath'"],
      (red) => red.length === 1 && /seed rows match the code map; wrong: palimpath: schemas are \[palimpath\] in the table, \[palimpath, palimpath_ops\] in the code/.test(red[0]));
    await sabotage('two apps claim one schema (palimpath also lists ops, which is VehicleComparo\'s)', ["update foundation.apps set schemas = '{palimpath,palimpath_ops,ops}' where id = 'palimpath'"],
      (red) => red.some((l) => /schemas overlap another's.*wrong: ops: palimpath and vehiclecomparo|schemas overlap another's.*wrong: ops: vehiclecomparo and palimpath/.test(l)) && red.some((l) => /seed rows match/.test(l)));
    await sabotage('a seed row is retired (palimpath set to retired: the active list has two apps)', ["update foundation.apps set status = 'retired' where id = 'palimpath'"],
      (red) => red.some((l) => /seed rows match.*palimpath: no such app in foundation\.apps/.test(l)));
    // Each app's POLICY against the table.
    const { FOUNDATION_POLICY } = await import('../src/db/fence');
    const good = await checkMigrationSafety(db, OWNERSHIP, { policies: { foundation: FOUNDATION_POLICY, palimpath: { own: ['palimpath', 'palimpath_ops'], reads: [] }, vehiclecomparo: { own: ['ops'], ownsPublic: true, reads: [] } } });
    const polLine = good.lines.find((l) => /migration policy/.test(l)) ?? 'no policy line';
    expect(`ownershipFromTable: each app's POLICY is compared with the table (${good.ok ? 'green' : 'red'}; "${brief(polLine)}")`, good.ok && /^✅ each app's migration policy owns exactly the schemas the app list gives it \(3 policies\)$/.test(polLine));
    const off = await checkMigrationSafety(db, OWNERSHIP, { policies: { foundation: FOUNDATION_POLICY, palimpath: { own: ['palimpath'], reads: [] }, vehiclecomparo: { own: ['ops'], reads: [] } } });
    expect(`ownershipFromTable: sabotage: palimpath's policy owns one schema where the table lists two, and the policy line goes red (${reds(off).map(brief).join(' | ')})`,
      !off.ok && reds(off).length === 1 && /palimpath: its policy owns \[palimpath\], the app list gives it \[palimpath,palimpath_ops\]/.test(reds(off)[0]));
  } catch (e) {
    expect(`ownershipFromTable (${(e as Error).message})`, false);
  } finally { await db.query('rollback to savepoint fromtable'); }

  // A fourth app: nothing but a row in the table. Set up, bridged and judged like the first three.
  await db.query('savepoint fourth');
  try {
    await db.query("set local search_path = ''");
    await standIns(db);
    await db.query(`insert into foundation.apps (id, name, schemas, public_objects, ledger) values ('filemakerclone', 'Filemaker Clone', '{filemakerclone}', '{}', 'filemakerclone.applied_migrations')`);
    const four = await loadOwnership(db);
    expect(`ownershipFromTable: a fourth app, one row in foundation.apps, is in the loaded map (${ownersOf(four.map).join(', ')})`, four.source === 'table' && ownersOf(four.map).includes('filemakerclone') && ownersOf(four.map).length === 4);
    await run(db, setupSql(four.map, { standardBridges: true }));
    const std = standardBridges('filemakerclone').filter((b) => b.kind === 'function');
    const held: boolean[] = [];
    for (const b of std) held.push((await db.query(`select has_function_privilege('filemakerclone_owner', to_regprocedure($1), 'execute') as h`, [b.object.replace(/\(.*\)/, (m) => `(${m.slice(1, -1).split(',').map((a) => a.trim().split(' ').pop()).filter(Boolean).join(',')})`)])).rows[0].h as boolean);
    const usage = (await db.query(`select has_schema_privilege('filemakerclone_owner', 'foundation', 'usage') as u`)).rows[0].u as boolean;
    expect(`ownershipFromTable: db:roles setup gave filemakerclone_owner the standard bridges: usage on foundation (${usage}) and execute on ${held.filter(Boolean).length}/${std.length} functions`, usage && std.length === 7 && held.every(Boolean));
    const green = await checkMigrationSafety(db, OWNERSHIP);
    const bridgeLine = green.lines.find((l) => /the bridges are exactly/.test(l)) ?? '';
    expect(`ownershipFromTable: with four apps the check is green before the handover (${green.lines.length} lines, ${reds(green).length} red${green.ok ? '' : `: ${reds(green).map(brief).join(' | ')}`}; "${brief(bridgeLine)}")`,
      green.ok && /app list comes from foundation\.apps \(4 apps\)/.test(green.lines.join('\n')) && /schemas of 4 apps/.test(green.lines.join('\n')));
    await run(db, [...handoverSql(four.map), ...CLOSING_SQL]);
    const handed = await checkMigrationSafety(db, OWNERSHIP);
    const owner = (await db.query(`select pg_get_userbyid(nspowner) as o from pg_namespace where nspname = 'filemakerclone'`)).rows[0].o as string;
    expect(`ownershipFromTable: the handover moves the fourth app's schema to its owner role (${owner}), and the check is green after it (${handed.lines.length} lines, ${reds(handed).length} red${handed.ok ? '' : `: ${reds(handed).map(brief).join(' | ')}`})`,
      owner === 'filemakerclone_owner' && handed.ok);
    await db.query('savepoint fourth_sab');
    try {
      await db.query('set local role foundation_owner');
      await db.query('revoke execute on function foundation.declare(text, jsonb) from filemakerclone_owner');
      await db.query('reset role');
      const bad = await checkMigrationSafety(db, OWNERSHIP);
      expect(`ownershipFromTable: sabotage: the fourth app loses its standard bridge on declare, and the bridges line names it (${reds(bad).length} red: ${reds(bad).map(brief).join(' | ')})`,
        !bad.ok && reds(bad).length === 1 && /1 missing: filemakerclone_owner execute on function foundation\.declare/.test(reds(bad)[0]));
    } catch (e) { expect(`ownershipFromTable: fourth-app sabotage (${(e as Error).message})`, false); }
    finally { await db.query('rollback to savepoint fourth_sab'); await db.query('reset role'); }
  } catch (e) {
    expect(`ownershipFromTable: a fourth app (${(e as Error).message})`, false);
  } finally { await db.query('rollback to savepoint fourth'); }
}

// A fourth app added to a database that is ALREADY handed over (the real case: live after L3). After the handover
// foundation_owner owns the schema and the functions, and master holds no grant option on them, so setup must grant the
// standard bridges as foundation_owner. Run on the database as it is at 0010 (before any handover): hands over the three
// seed apps first, then sets up a fourth.
export async function fourthAppAfterHandover(db: pg.Client, expect: Expect): Promise<void> {
  await db.query('savepoint fourth_after');
  try {
    await db.query("set local search_path = ''");
    await standIns(db);
    const three = await loadOwnership(db);
    await run(db, [...handoverSql(three.map), ...CLOSING_SQL]);
    const owned = (await db.query(`select pg_get_userbyid(nspowner) as o from pg_namespace where nspname = 'foundation'`)).rows[0].o as string;
    const before = await checkMigrationSafety(db, OWNERSHIP);
    expect(`fourth app after the handover: the three seed apps are handed over (foundation is ${owned}'s) and the check is green (${before.lines.length} lines, ${reds(before).length} red)`, owned === 'foundation_owner' && before.ok);
    // The new app's row, added as foundation_owner (the table is its now: master can no longer write to it).
    await db.query('set local role foundation_owner');
    await db.query(`insert into foundation.apps (id, name, schemas, public_objects, ledger) values ('filemakerclone', 'Filemaker Clone', '{filemakerclone}', '{}', 'filemakerclone.applied_migrations')`);
    await db.query('reset role');
    const four = await loadOwnership(db);
    let failed = '';
    await db.query('savepoint setup_four');
    try { await run(db, setupSql(four.map, { standardBridges: true })); await db.query('release savepoint setup_four'); }
    catch (e) { failed = (e as Error).message; await db.query('rollback to savepoint setup_four'); }
    if (failed) { expect(`fourth app after the handover: db:roles setup for a new app runs without error (FAILED: ${failed.slice(0, 120)})`, false); return; }
    const std = standardBridges('filemakerclone').filter((b) => b.kind === 'function');
    const sigs = std.map((b) => b.object.replace(/\(.*\)/, (m) => `(${m.slice(1, -1).split(',').map((a) => a.trim().split(' ').pop()).filter(Boolean).join(',')})`));
    const held: boolean[] = [];
    for (const f of sigs) held.push((await db.query(`select has_function_privilege('filemakerclone_owner', to_regprocedure($1), 'execute') as h`, [f])).rows[0].h as boolean);
    const usage = (await db.query(`select has_schema_privilege('filemakerclone_owner', 'foundation', 'usage') as u`)).rows[0].u as boolean;
    expect(`fourth app after the handover: db:roles setup for a new app runs without error (${failed ? `FAILED: ${failed.slice(0, 80)}` : 'ok'}) and gives filemakerclone_owner usage on foundation (${usage}) and execute on ${held.filter(Boolean).length}/${std.length} functions`,
      failed === '' && usage && std.length === 7 && held.every(Boolean));
    await run(db, handoverSql(four.map));
    const after = await checkMigrationSafety(db, OWNERSHIP);
    const bridge = after.lines.find((l) => /the bridges are exactly/.test(l)) ?? '';
    expect(`fourth app after the handover: the migration-safety check is green with four apps, the bridges line included (${after.lines.length} lines, ${reds(after).length} red${after.ok ? '' : `: ${reds(after).map(brief).join(' | ')}`}; "${brief(bridge)}")`,
      after.ok && /app list comes from foundation\.apps \(4 apps\)/.test(after.lines.join('\n')) && /^✅/.test(bridge));
    // Sabotage: with the new app's bridges not granted, the check names exactly what is missing.
    await db.query('savepoint fourth_after_sab');
    try {
      await db.query('set local role foundation_owner');
      await db.query('revoke execute on function foundation.can_use(text) from filemakerclone_owner');
      await db.query('reset role');
      const bad = await checkMigrationSafety(db, OWNERSHIP);
      expect(`fourth app after the handover: ...sabotage: one standard bridge missing (can_use) and the bridges line names it (${reds(bad).length} red: ${reds(bad).map(brief).join(' | ')})`,
        !bad.ok && reds(bad).length === 1 && /1 missing: filemakerclone_owner execute on function foundation\.can_use/.test(reds(bad)[0]));
    } catch (e) { expect(`fourth app after the handover: sabotage (${(e as Error).message})`, false); }
    finally { await db.query('rollback to savepoint fourth_after_sab'); await db.query('reset role'); }
  } catch (e) {
    expect(`fourth app after the handover (${(e as Error).message})`, false);
  } finally { await db.query('rollback to savepoint fourth_after'); await db.query('reset role'); }
}
