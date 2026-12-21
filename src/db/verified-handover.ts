// The self-verifying handover (migration-safety design §7, §8 L3; final review I2). Before the real handover
// commits, every probe of the foundation AND of each app is asked twice on this very database, inside the
// handover's own transaction: once before the objects move, once after. Any difference, any error, or a
// before-answer that says nothing (a hollow world) stops the whole command: nothing is written, and the differing
// probe is named.
//
// How, for each suite (the foundation's own, then each app's), inside one savepoint that is always rolled back:
//   1. any App owner of the foundation who isn't one of the suite's made-up people loses that square (before 0007: any
//      such owner on the guest list steps down to admin), since there is exactly one owner and on live the real owner
//      is there; then the suite builds its made-up world;
//   2. its probes are asked (before);
//   3. the handover's statements run;
//   4. its probes are asked again (after);
//   5. roll back to the savepoint: the made-up world AND that trial handover are gone, and the locks they took go too.
// Before any of it, the guard looks for ordinary code an app's tables would run as master, and refuses if it finds any.
// Only when every suite is identical does the real handover run, the same statements on the same database, in the
// same transaction, and commit. A trial handover is the real one's twin, so what was checked is what commits.
//
// Which suites are required: the foundation's always, and one for every app owner that has entries in the map
// being handed over. The live map (db/roles/ownership.ts) has both apps, so a live handover needs both apps'
// probes: db:roles reads each from that app's own folder (scripts/snapshot-probes.ts, export HANDOVER_SUITE),
// named on the command line. Never fetched from anywhere.
//
// Never prints a value on live: the answers hold real guests' names and addresses. Only probe names (and, on
// scratch, the values) are shown.
import type pg from 'pg';
import { refuseIfInvokerCodeReachable } from '../checks/invoker-code';
import { addSnapshotWorld, answerCounts, FOUNDATION_PROBES, snapshot, snapshotDiff, substanceFailures, type Probe, type SnapshotPeople } from '../checks/snapshot';
import { describeDbError } from './connect';
import { HANDOVER_PRECONDITION, handoverSql, ownersOf, type Owner, type OwnershipMap } from './roles';

// One owner's part of the check. An app's file exports one as HANDOVER_SUITE.
export interface HandoverSuite {
  owner: Owner;                                                    // whose probes these are
  people: SnapshotPeople;                                          // made-up people (example.com addresses)
  world: (db: pg.Client, people: SnapshotPeople) => Promise<void>; // builds the made-up world, as master, before the handover
  probes: Probe[];
  anchors?: (before: Record<string, unknown>) => string[];         // what the before-answers must say ([] = all hold)
}

// The foundation's own suite: its probes and world (src/checks/snapshot.ts).
export const FOUNDATION_PEOPLE: SnapshotPeople = {
  owner: 'snap-owner@handover-check.example.com', admin: 'snap-admin@handover-check.example.com',
  member: 'snap-member@handover-check.example.com', stranger: 'snap-stranger@handover-check.example.com',
};
export const FOUNDATION_SUITE: HandoverSuite = {
  owner: 'foundation', people: FOUNDATION_PEOPLE, world: addSnapshotWorld, probes: FOUNDATION_PROBES, anchors: substanceFailures,
};

// The app owners whose probes must be present for this map: every app owner with at least one entry. (A partial
// map, as the rehearsals use, needs only the apps it moves.)
export function requiredSuiteOwners(map: OwnershipMap): Owner[] {
  return ownersOf(map).filter((o) => o === 'foundation' || (map.schemas[o]?.length ?? 0) > 0 || (map.publicObjects[o]?.length ?? 0) > 0);
}

// Before connecting: is every required suite here, once, and well-formed? null when yes.
export function suitesProblem(map: OwnershipMap, suites: HandoverSuite[]): string | null {
  const seen = new Map<Owner, number>();
  for (const s of suites) {
    if (!ownersOf(map).includes(s.owner)) return `a probe set names an unknown owner (${JSON.stringify(s.owner)})`;
    if (!Array.isArray(s.probes) || s.probes.length === 0) return `${s.owner}'s probe set has no probes`;
    if (typeof s.world !== 'function') return `${s.owner}'s probe set has no world to build`;
    seen.set(s.owner, (seen.get(s.owner) ?? 0) + 1);
  }
  const twice = [...seen].filter(([, n]) => n > 1).map(([o]) => o);
  if (twice.length) return `the probes of ${twice.join(', ')} were given twice: name each app's folder once`;
  // The foundation's own suite is built in (verifyHandover adds it): only the apps' must be given.
  const missing = requiredSuiteOwners(map).filter((o) => o !== 'foundation' && !seen.has(o));
  if (missing.length) return `the handover checks every app it moves, and the probes of ${missing.join(' and ')} were not given: run it from one app's folder and name the folder of every other app it moves after it, as  npm run db:roles -- handover . ../<another app's folder>  (each app named above needs its own folder here)`;
  return null;
}

export type SnapshotFn = (db: pg.Client, probes: Probe[], people: SnapshotPeople) => Promise<Record<string, unknown>>;

export interface VerifyOptions {
  map: OwnershipMap;
  suites: HandoverSuite[];          // the foundation's is added if missing
  showValues: boolean;              // scratch only: live answers hold real people's data
  snapshotFn?: SnapshotFn;          // tests replace it
  afterTrialHandover?: (owner: Owner) => Promise<void>; // scratch sabotage: break something after a trial handover
  timings?: SuiteTiming[];          // filled with how long each suite took (final re-review N1: how long the sites wait)
}

// How long one suite took, in milliseconds. `held`: from the trial handover's first statement to the savepoint's
// rollback: the time every table it moves is locked against visitors (alter … owner takes Postgres's strongest
// lock, kept until the rollback). `worldAndBefore`: the made-up world and the before answers, when the
// visitors' reads are held only briefly (each foundation probe takes the guest list's strongest lock for about one
// round trip, its world rule made per probe in src/checks/snapshot.ts; the step-down holds the real owner's row for
// the whole suite).
export interface SuiteTiming { owner: Owner; worldAndBefore: number; held: number }
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

const SP = 'handover_check';

// An error met inside the check, said without any row's values on live (final re-review N9). The step-down touches
// the real owner's row, so a trigger's or a check's words can carry their address or name. On live: the SQLSTATE
// code and the words, with everything from "Failing row contains" or DETAIL on cut, every quoted part and every
// address replaced. On scratch the people are made up, so the whole message is shown. Never an address either way.
export function checkErrorWords(e: unknown, showValues: boolean): string {
  const said = describeDbError(e);
  if (showValues) return said;
  const code = (e as { code?: string })?.code;
  const words = said
    .replace(/\s*(?:Failing row contains|DETAIL:?)[\s\S]*$/i, '')
    .replace(/"[^"]*"/g, '"…"').replace(/'[^']*'/g, "'…'")
    .replace(/\([^()]*\)=\([^()]*\)/g, '(…)=(…)')
    .replace(/[^\s"'(),;<>]+@[^\s"'(),;<>]+/g, '<address>');
  return code ? `database error ${code}: ${words} (values hidden on live)` : words;
}

// On live a differing probe is named without its values. One thing is kept: when a side is only the database's own
// refusal code (no words, no data), the code is named, because it tells the owner the cause (final fix wave 3, M2):
// 40001 (a visitor changed a row the probe writes) and 55P03 (a lock wait ran out) both mean "run it again".
const refusalCode = (v: unknown): string | null =>
  v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).join() === 'error' && /^[0-9A-Z]{5}$/.test(String((v as { error: unknown }).error)) ? String((v as { error: string }).error) : null;
function hiddenDiffLine(line: string, before: Record<string, unknown>, after: Record<string, unknown>): string {
  const name = line.replace(/: was .*$/, '');
  const sides = [['before', refusalCode(before[name])], ['after', refusalCode(after[name])]].filter(([, c]) => c).map(([w, c]) => `${w}: database error ${c}`);
  return sides.length ? `${name} (${sides.join(', ')})` : name;
}

// Runs the check. Resolves with one line per suite when every suite is identical; throws (naming the probes) when
// not. Must be called inside the handover's transaction, before its real statements, with search_path ''.
export async function verifyHandover(db: pg.Client, o: VerifyOptions): Promise<string[]> {
  const suites = o.suites.some((s) => s.owner === 'foundation') ? o.suites : [FOUNDATION_SUITE, ...o.suites];
  const problem = suitesProblem(o.map, suites);
  if (problem) throw new Error(`handover refused, nothing written: ${problem}`);
  const snap = o.snapshotFn ?? snapshot;
  // The precondition first, on its own, so its plain words are what the owner sees (not a suite's failure).
  await db.query(HANDOVER_PRECONDITION);
  // Look before writing as master (src/checks/invoker-code.ts): every suite's world and probes write app tables under this
  // master login, so any ordinary code those tables would run is refused here, once, before the first world is built.
  try { await refuseIfInvokerCodeReachable(db); }
  // Its words name only functions, tables and catalog objects, never a row, so they are shown whole even on live.
  catch (e) { throw new Error(`handover refused, nothing written: ${describeDbError(e)}`); }
  const trial = handoverSql(o.map);
  // Constraints that wait until commit (live's guest list has one: VehicleComparo's exactly-one-owner trigger).
  // The world and the probes queue their checks; Postgres refuses to change a table's owner while any are queued
  // ("pending trigger events"). So they run just before the trial handover, then go back to waiting, so the
  // after snapshot runs with the same rules as the before one.
  const waiting = (await db.query(`select format('%I.%I', n.nspname, c.conname) as name from pg_constraint c
    join pg_namespace n on n.oid = c.connamespace where c.condeferrable and c.condeferred order by 1`)).rows.map((r: { name: string }) => r.name);
  const squares = (await db.query(`select to_regclass('foundation.role_assignments') is not null as t`)).rows[0]?.t === true;
  const lines: string[] = [];
  for (const s of suites) {
    let before: Record<string, unknown> = {}, after: Record<string, unknown> = {};
    const t0 = Date.now();
    let tTrial = 0, tHeldEnd = 0;
    await db.query(`savepoint ${SP}`);
    try {
      // The probes run with the database's usual search path, as the apps' own queries do; the handover with none.
      await db.query('set local search_path to default');
      const keep = Object.values(s.people);
      // Room for the world's owner. Before 0007 the guest list's own role column says who is the owner; from 0007 it is a
      // read-only copy of the foundation square, so any other App owner's square is taken away instead (the copy follows).
      if (squares) {
        await db.query(`delete from foundation.role_assignments where app = 'foundation' and role = 'app_owner'
          and member_id in (select id from foundation.members where email is null or email <> all($1::text[]))`, [keep]);
      } else {
        await db.query(`update foundation.members set role = 'admin' where role = 'owner' and left_at is null and email <> all($1::text[])`, [keep]);
      }
      await s.world(db, s.people);
      before = await snap(db, s.probes, s.people);
      await db.query('set constraints all immediate');
      await db.query("set local search_path = ''");
      tTrial = Date.now();
      for (const sql of trial) await db.query(sql);
      if (waiting.length) await db.query(`set constraints ${waiting.join(', ')} deferred`);
      await o.afterTrialHandover?.(s.owner);
      await db.query('set local search_path to default');
      after = await snap(db, s.probes, s.people);
    } catch (e) {
      throw new Error(`handover refused, nothing written: checking ${s.owner}'s probes stopped (${checkErrorWords(e, o.showValues)})`);
    } finally {
      await db.query(`rollback to savepoint ${SP}`).catch(() => {});
      tHeldEnd = Date.now();
      await db.query(`release savepoint ${SP}`).catch(() => {});
    }
    const timing: SuiteTiming = { owner: s.owner, worldAndBefore: (tTrial || tHeldEnd) - t0, held: tTrial ? tHeldEnd - tTrial : 0 };
    o.timings?.push(timing);
    const asked = Object.keys(before).length;
    const counts = answerCounts(before);
    if (asked === 0 || counts.substantive === 0)
      throw new Error(`handover refused, nothing written: ${s.owner}'s probes said nothing before the handover (${asked} asked, ${counts.substantive} with an answer), so an identical "after" would prove nothing`);
    const hollow = s.anchors?.(before) ?? [];
    if (hollow.length)
      throw new Error(`handover refused, nothing written: before the handover, ${s.owner}'s probes did not say what they must (${hollow.length}: ${o.showValues ? hollow.join(' | ') : hollow.map((h) => h.replace(/ \(.*$/, '')).join(' | ')})`);
    const diff = snapshotDiff(before, after);
    if (diff.length || Object.keys(after).length !== asked)
      throw new Error(`handover refused, nothing written: ${diff.length} of ${s.owner}'s probes answer differently after the handover: ${(o.showValues ? diff : diff.map((d) => hiddenDiffLine(d, before, after))).join(' | ')}`);
    lines.push(`${s.owner}: ${asked} probes, identical before and after (${counts.substantive} with an answer, ${counts.refused} refused both times; the tables it moves were held ${seconds(timing.held)})`);
  }
  return lines;
}
