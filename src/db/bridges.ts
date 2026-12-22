// The bridges (migration-safety design §5.2): every right an app owner holds on something it does not own, and the
// two the master holds on the guest list. One list, read by the migration-safety check (src/checks/migration-safety.ts),
// which goes red on any extra right and on any missing one.
//
// Where each bridge is granted (so the list and the grants can't quietly drift apart):
//   - The STANDARD bridges (design §6.1: usage on foundation, execute on is_member, my_member, current_email, directory,
//     can, can_use and declare) are built from STANDARD_FUNCTIONS in src/db/roles.ts, the list db:roles setup grants a new
//     app from, so the grants and this list cannot differ. For the two seed apps they must equal what migrations 0006,
//     0007 and 0008 granted by hand: the scratch rehearsal runs the real files and the check must be green against them.
//   - The named EXTRAS are the seed apps' own history (VehicleComparo's guest-list reference, the public doorways can and
//     can_use): only the seed apps have them.
//   - ADOPTED and LEDGERS are DERIVED from the same constants the grants are built from (ADOPTED_CALLED in
//     src/db/roles.ts, the ownership map's ledgers), so they cannot differ.
//   - The master's read of the guest list (stage handover) and create on public (stage setup) mirror db:roles' handover
//     and setup by hand (same rehearsal guard). VehicleComparo's create on public is TAKEN_BACK by the closing (CLOSING_SQL in
//     src/db/roles.ts): from foundation 0012 on, on a handed-over database, it is no longer one of the bridges.
import { OWNERSHIP } from '../../db/roles/ownership';
import { ADOPTED_CALLED, ownersOf, STANDARD_FUNCTIONS, type OwnershipMap } from './roles';

export interface Bridge { grantee: string; kind: 'schema' | 'table' | 'function'; object: string; privilege: string }

const each = (grantees: string[], kind: Bridge['kind'], object: string, privileges: string[]): Bridge[] =>
  grantees.flatMap((grantee) => privileges.map((privilege) => ({ grantee, kind, object, privilege })));

// The app owner roles of a map: every app but the foundation, each as <app>_owner.
export const appOwners = (map: OwnershipMap): string[] => ownersOf(map).filter((o) => o !== 'foundation').map((o) => `${o}_owner`);
export const APP_OWNERS = appOwners(OWNERSHIP);

// What every app owner holds on the foundation (design §6.1), by the migration that grants each part. Usage on the
// schema came with 0006.
const STANDARD_FILES = ['0006', '0007', '0008'] as const;
const standardAt = (app: string, file: (typeof STANDARD_FILES)[number]): Bridge[] => [
  ...(file === '0006' ? each([`${app}_owner`], 'schema', 'foundation', ['USAGE']) : []),
  ...STANDARD_FUNCTIONS.filter((f) => f.file === file).flatMap((f) => each([`${app}_owner`], 'function', f.named, ['EXECUTE'])),
];
export const standardBridges = (app: string): Bridge[] => STANDARD_FILES.flatMap((f) => standardAt(app, f));

// The seed apps' named extras, by migration (only for a seed app that the map holds).
const EXTRAS: Record<'0006' | '0007', (app: string) => Bridge[]> = {
  '0006': (app) => app !== 'vehiclecomparo' ? [] : [
    ...each(['vehiclecomparo_owner'], 'table', 'foundation.members', ['REFERENCES']),
    ...['current_email', 'my_member'].flatMap((f) => each(['vehiclecomparo_owner'], 'function', `public.${f}()`, ['EXECUTE'])),
  ],
  // 0007: the public doorways can and can_use, so the apps' own functions and row rules may ask them.
  '0007': (app) => !['palimpath', 'vehiclecomparo'].includes(app) ? [] :
    ['public.can(app text, capability text)', 'public.can_use(app text)'].flatMap((f) => each([`${app}_owner`], 'function', f, ['EXECUTE'])),
};

export interface BridgeStages {
  setup: Bridge[];      // after L1: the ledgers and create on public
  b0006: Bridge[];      // arrives with 0006
  b0007: Bridge[];      // whenever 0007 runs, at any stage (on live: after the handover)
  b0008: Bridge[];      // likewise
  handover: Bridge[];   // arrives with the handover (L3): the adopted functions, the chokepoint's read of the guest list
}

// The bridges of a map, by the live step that grants each part (spec §8), so the check can judge the stages between
// the steps. Pure: the same map always gives the same lists.
export function bridgeStages(map: OwnershipMap): BridgeStages {
  const apps = ownersOf(map).filter((o) => o !== 'foundation');
  const forApps = (file: (typeof STANDARD_FILES)[number]) => apps.flatMap((a) => [...standardAt(a, file), ...(file === '0008' ? [] : EXTRAS[file](a))]);
  const ledgers = ownersOf(map).flatMap((o) => {
    const [schema] = map.ledgers[o].split('.');
    return [...each([`${o}_owner`], 'schema', schema, ['USAGE']), ...each([`${o}_owner`], 'table', map.ledgers[o], ['SELECT', 'INSERT'])];
  });
  const seedApps = apps.filter((a) => ['palimpath', 'vehiclecomparo'].includes(a)).map((a) => `${a}_owner`);
  return {
    setup: [...ledgers, ...each(['foundation_owner', 'vehiclecomparo_owner'], 'schema', 'public', ['CREATE'])],
    b0006: forApps('0006'),
    b0007: forApps('0007'),
    b0008: forApps('0008'),
    handover: [
      ...ADOPTED_CALLED.flatMap((f) => each(seedApps, 'function', f, ['EXECUTE'])),
      // SUNSET(leaving-supabase): the chokepoints run as master, which Supabase names postgres (register entry 4).
      ...each(['postgres'], 'schema', 'foundation', ['USAGE']),
      ...each(['postgres'], 'table', 'foundation.members', ['SELECT']),
    ],
  };
}

// Taken back by the closing (CLOSING_SQL, src/db/roles.ts), which goes on right before this migration.
export const TAKEN_BACK: Bridge = { grantee: 'vehiclecomparo_owner', kind: 'schema', object: 'public', privilege: 'CREATE' };
export const CLOSED_FROM_FILE = '0012_close_the_doors.sql';

const SEED = bridgeStages(OWNERSHIP);
export const BRIDGES: Bridge[] = [...SEED.b0006, ...SEED.b0007, ...SEED.b0008, ...SEED.handover, ...SEED.setup];

// The same list by the live step that grants each part (spec §8), for the seed apps: after L1 only SETUP_BRIDGES are
// held; after L2 also BRIDGES_0006; the rest (adopted functions, the chokepoint's read of the guest list) arrive with
// the handover (L3).
export const SETUP_BRIDGES: Bridge[] = SEED.setup;
export const BRIDGES_0006: Bridge[] = SEED.b0006;
export const BRIDGES_0006_FILE = '0006_signin_chokepoints_and_bridges.sql';
// 0007's arrive whenever 0007 runs, at any stage (on live: after the handover). Listed only once the ledger says so.
export const BRIDGES_0007: Bridge[] = SEED.b0007;
export const BRIDGES_0007_FILE = '0007_apps_roles_capabilities.sql';
// 0008's likewise: listed once the ledger says 0008 ran.
export const BRIDGES_0008: Bridge[] = SEED.b0008;
export const BRIDGES_0008_FILE = '0008_change_path_and_log.sql';
