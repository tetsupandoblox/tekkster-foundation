// The ownership map (migration-safety design §5.2, §5.3): which owner role gets which schemas, and which named
// objects in public. Data only. db:roles' handover gives each entry to <owner>_owner; its undo gives it back to
// postgres. Read from the live catalog, 9 Dec 2026 (pg_catalog selects only).
//
// - A schema entry moves the schema and everything in it: tables, views, sequences, functions, types.
// - A public entry moves exactly one object, found by name at run time; a name matching no object, or more than
//   one (an overloaded function), stops the handover.
// - Indexes, triggers and a table's own sequences are not listed: they always belong to their table's owner and
//   move with it.
// - Ledgers: where each owner's runner records its applied migrations (read by src/db/run.ts).
// - Since foundation 0007 (Ostiarch phase 1) the same map is also data: foundation.apps, seeded by 0007 with exactly
//   these schemas, public objects (the foundation's include its doorways can and can_use) and ledgers. The scratch
//   suite (block access0007) holds the two to each other. Since Ostiarch Task 4 the online commands (db:roles) and the
//   migration-safety check read the table (src/db/ownership-source.ts, loadOwnership) and use this file only where the
//   table does not exist yet (a database before 0007) and offline (the file gate); the check holds the table's three seed
//   rows to this map. Foundation 0008 adds the doorway request_change (the one change path) to both: here
//   through PUBLIC_WRAPPERS, in the table by 0008's own update (block change0008 holds them equal again). Foundation 0009
//   adds Ostiarch's six read doorways (ostiarch_grid, ostiarch_apps, ostiarch_app_roles, ostiarch_log, my_account,
//   log_check) the same way (block reads0009 holds them equal). Foundation 0011 adds ostiarch_requests (the Admin requests
//   the signed-in person could decide) the same way (block requests0011 holds them equal).
import { ADOPTED_PUBLIC, PUBLIC_WRAPPERS } from '../../src/db/fence';
import type { OwnershipMap } from '../../src/db/roles';

export const OWNERSHIP: OwnershipMap = {
  schemas: {
    foundation: ['foundation'],
    palimpath: ['palimpath', 'palimpath_ops'],
    vehiclecomparo: ['ops'],
  },
  publicObjects: {
    // The compatibility wrappers (foundation 0001), and the guest-list rules the foundation adopts (§5.3).
    foundation: [...PUBLIC_WRAPPERS, ...ADOPTED_PUBLIC],
    palimpath: [],
    vehiclecomparo: [
      // Its 12 tables (their indexes move with them).
      'ai_spend', 'comparison_vehicles', 'comparisons', 'fields', 'fill_jobs', 'settings', 'used_prices', 'value_history',
      'variant_trees', 'vehicle_photos', 'vehicle_values', 'vehicles',
      // Its own functions.
      'can_edit_values', 'can_set_cap', 'log_value_change', 'stamp_author', 'guard_human_edits', 'spend_this_month', 'month_resets_at',
      'keepalive',
    ],
  },
  ledgers: {
    foundation: 'foundation.applied_migrations',
    palimpath: 'palimpath_ops.applied_migrations',
    vehiclecomparo: 'ops.applied_migrations',
  },
};
