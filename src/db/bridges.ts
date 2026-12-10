// The bridges (migration-safety design §5.2): every right an app owner holds on something it does not own, and the
// two the master holds on the guest list. One list, read by the migration-safety check (src/checks/migration-safety.ts),
// which goes red on any extra right and on any missing one.
//
// Where each bridge is granted (so the list and the grants can't quietly drift apart):
//   - FROM_0006 mirrors db/migrations/0006 by hand, and is held to it by the scratch rehearsal: the real 0006 runs
//     there, and the check must be green against what it actually granted.
//   - ADOPTED and LEDGERS are DERIVED from the same constants the grants are built from (ADOPTED_CALLED in
//     src/db/roles.ts, the ownership map's ledgers), so they cannot differ.
//   - CHOKEPOINT_GUEST_LIST and PUBLIC_CREATE mirror db:roles' handover and setup by hand (same rehearsal guard).
import { OWNERSHIP } from '../../db/roles/ownership';
import { ADOPTED_CALLED, OWNERS } from './roles';

export interface Bridge { grantee: string; kind: 'schema' | 'table' | 'function'; object: string; privilege: string }

const APP_OWNERS = ['palimpath_owner', 'vehiclecomparo_owner'];
const each = (grantees: string[], kind: Bridge['kind'], object: string, privileges: string[]): Bridge[] =>
  grantees.flatMap((grantee) => privileges.map((privilege) => ({ grantee, kind, object, privilege })));

const FROM_0006: Bridge[] = [
  ...each(APP_OWNERS, 'schema', 'foundation', ['USAGE']),
  ...each(['vehiclecomparo_owner'], 'table', 'foundation.members', ['REFERENCES']),
  ...['is_member', 'my_member', 'current_email', 'directory'].flatMap((f) => each(APP_OWNERS, 'function', `foundation.${f}()`, ['EXECUTE'])),
  ...['current_email', 'my_member'].flatMap((f) => each(['vehiclecomparo_owner'], 'function', `public.${f}()`, ['EXECUTE'])),
];
const ADOPTED: Bridge[] = ADOPTED_CALLED.flatMap((f) => each(APP_OWNERS, 'function', f, ['EXECUTE']));
// SUNSET(leaving-supabase): the chokepoints run as master, which Supabase names postgres (register entry 4).
const CHOKEPOINT_GUEST_LIST: Bridge[] = [
  ...each(['postgres'], 'schema', 'foundation', ['USAGE']),
  ...each(['postgres'], 'table', 'foundation.members', ['SELECT']),
];
const LEDGERS: Bridge[] = OWNERS.flatMap((o) => {
  const [schema] = OWNERSHIP.ledgers[o].split('.');
  return [...each([`${o}_owner`], 'schema', schema, ['USAGE']), ...each([`${o}_owner`], 'table', OWNERSHIP.ledgers[o], ['SELECT', 'INSERT'])];
});
const PUBLIC_CREATE: Bridge[] = each(['foundation_owner', 'vehiclecomparo_owner'], 'schema', 'public', ['CREATE']);

export const BRIDGES: Bridge[] = [...FROM_0006, ...ADOPTED, ...CHOKEPOINT_GUEST_LIST, ...LEDGERS, ...PUBLIC_CREATE];

// The same list by the live step that grants each part (spec §8), so the check can judge the stages between the steps:
// after L1 only SETUP_BRIDGES are held; after L2 also BRIDGES_0006; the rest (adopted functions, the chokepoint's read
// of the guest list) arrive with the handover (L3).
export const SETUP_BRIDGES: Bridge[] = [...LEDGERS, ...PUBLIC_CREATE];
export const BRIDGES_0006: Bridge[] = FROM_0006;
export const BRIDGES_0006_FILE = '0006_signin_chokepoints_and_bridges.sql';
