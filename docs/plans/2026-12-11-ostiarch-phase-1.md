# Ostiarch Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Apps become rows; every person has a role per app made of named capabilities; one `can()` answers every permission question, inside the database; each app's data is locked to the people given that app; and Ostiarch (`ostiarch.tekkster.works`) shows and changes all of it through one logged, tamper-evident change path. Nobody's access changes on the day it ships.

**Architecture:** Three new foundation migrations (0007 tables and `can()`, 0008 the change path and chained log, 0009 Ostiarch's read functions), each with thin `public` doorways because only `public` is reachable from the websites. Migration safety's online commands read the app list from `foundation.apps` instead of code. Each app keeps a declaration file (`access.ts`) that the shared runner sends to `foundation.declare()` after its migrations. Ostiarch is a Next.js app in `ostiarch/` inside the foundation repository, acting only with the signed-in person's own session.

**Tech Stack:** TypeScript run with `tsx`, `node:test`, `pg` 8, Postgres 17 on Supabase (live + `tekkster-scratch`), Next.js 16, `@supabase/ssr`.

**Spec:** `docs/ostiarch-design.md` (approved by the owner 11 Dec 2026), phase 1 only (§7). It extends `docs/design.md` §7, §8 and §15.3.

**Repos and branch:** `~/tetsuapps/tekkster-foundation` (Tasks 1–10, 13), `~/tetsuapps/VehicleComparo` (Task 11), `~/tetsuapps/MapsInteractiveFun` (Task 12). Branch `ostiarch-phase-1` in each. Nothing is pushed, tagged, deployed or applied live inside this plan. Task 13 ends with a STOP for the owner.

## Global Constraints

- **Never touch the live database inside this plan.** All writes go to `tekkster-scratch`, opened only through `openScratch()`, inside a transaction that is rolled back. Errors go through `describeDbError`; never print an address.
- Every migration runs with `set local search_path = ''`. Every `security definer` function has `set search_path = ''` and an explicit `revoke execute … from public, anon`.
- **Names (exact):**
  - Role keys `app_owner`, `admin`, `member`, labels `App owner`, `Admin`, `Member`, ranks 100, 50, 10.
  - Built-in capabilities, present for every app: `use`, `manage_people`, `manage_roles`, `read_log`. The `foundation` app also has `manage_apps` and `manage_guest_list`.
  - **The platform owner is the one `app_owner` of the app `foundation`.**
- **Seed apps:** ids `foundation`, `vehiclecomparo`, `palimpath`, with `schemas`, `public_objects` and `ledger` exactly equal to `OWNERSHIP` in `db/roles/ownership.ts` today. Plus `public_objects` for the new public doorways (Tasks 1–3).
- Day-one mapping from `members.role`: `owner` → `app_owner` in all three apps; `member` → `member` in `vehiclecomparo` and `palimpath` (nothing in `foundation`); `admin` → `admin` in `vehiclecomparo` and `palimpath` (nothing in `foundation`: the owner's choice A, design §5.1). Live today: one owner, no admins.
- **`members.role` stays** as a read-only copy of the person's `foundation` role: `app_owner` → `owner`, `admin` → `admin`, otherwise `member`. It's written only by the sync trigger.
- Unknown app, unknown capability, a former guest, or no sign-in → `can()` is **false**, never an error.
- "Not allowed" errors use SQLSTATE `42501` and name the capability that was missing. They never name a person's email.
- **Log fingerprint:** `hash = encode(sha256(convert_to(prev_hash || '|' || id || '|' || to_char(at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US') || '|' || coalesce(actor::text,'') || '|' || kind || '|' || coalesce(app,'') || '|' || coalesce(subject::text,'') || '|' || detail::text, 'UTF8')), 'hex')`. The first line's `prev_hash` is 64 zeros. Writes are serialised with `pg_advisory_xact_lock(hashtext('foundation.change_log'))`.
- **Ostiarch holds no service key and no database address.** It uses `createServerSupabase()` with the person's session, and only `public` doorway RPCs.
- Emails are shown only to the person, the platform owner, and an Admin of an app the person has a role in.
- The foundation repo is public: no addresses, emails, project IDs, real people's names or named work documents. Use made-up people (Jane Doe, John Smith, Joan Anderson) in tests and fixtures, with `@example.invalid` addresses built at run time (no literal emails in files).
- Checks in the house style: positive counts, ✅/❌ lines, and every new check sabotaged once, with the sabotage recorded in the task report.
- Commit messages end with the session's attribution lines.

## Review Focus

1. **An Admin raising their own power:** making themselves or anyone `app_owner`, setting their own role, ticking a capability on a role (`manage_roles` is App owner only), or acting in an app they don't manage. Expected: refused with 42501, nothing written, nothing logged → Task 2 tests.
2. **A former guest with leftover role rows.** Expected: `can()` is false for them everywhere; the grid shows them nowhere → Task 1 test.
3. **Two changes at the same instant.** Expected: the log chain stays valid → Task 2 concurrency test (two scratch connections).
4. **Whitelisting an email that's already on the guest list for another app,** or with different capitals or spaces. Expected: the person gets the role; the reply is the same either way (no leak); no duplicate person → Task 2 tests.
5. **Removing the last App owner of an app, or the platform owner demoting themselves.** Expected: refused → Task 2 tests (handover only, via `transfer_app_owner`).

---

### Task 1: Migration 0007: apps, roles, capabilities, assignments, `can()`

**Files:**
- Create: `db/migrations/0007_apps_roles_capabilities.sql`
- Modify: `db/roles/ownership.ts` and `src/db/fence.ts` (`PUBLIC_WRAPPERS` gains `can`, `can_use`)
- Modify: `src/db/bridges.ts` (new `BRIDGES_0007`: execute on `foundation.can`, `foundation.can_use` to each app owner)
- Test: `scripts/test-scratch.ts` (new block `access0007`), `test/fence.test.ts` (0007 passes the foundation's own gate)

**Interfaces:**
- Produces (SQL):
  - Tables:
    - `foundation.apps(id text pk check (id ~ '^[a-z][a-z0-9_]*$'), name text not null, address text, schemas text[] not null default '{}', public_objects text[] not null default '{}', ledger text, status text not null default 'active' check (status in ('active','retired')), created_at timestamptz not null default now())`
    - `foundation.roles(app, role, label, rank)`, pk `(app, role)`
    - `foundation.capabilities(app, capability, label)`, pk `(app, capability)`
    - `foundation.role_capabilities(app, role, capability)`, pk all three, with foreign keys to both tables above
    - `foundation.role_assignments(member_id uuid references foundation.members(id), app, role, set_at timestamptz not null default now(), set_by uuid references foundation.members(id))`, pk `(member_id, app)`, fk `(app, role)`. Unique index `one_app_owner` on `(app) where role = 'app_owner'`.
  - All five tables: row rules forced, no allow-rules, no grants to `anon` or `authenticated`. They're reached only through functions.
  - Functions:
    - `foundation.caller_member_id() returns uuid`: the active (`left_at is null`) member for `current_email()`, else null.
    - `foundation.can(app text, capability text) returns boolean`: the platform owner is true for any *registered* capability; otherwise the caller's assignment → `role_capabilities`.
    - `foundation.can_use(app text) returns boolean` = `can(app, 'use')`.
    - `foundation.is_platform_owner() returns boolean`.
  - Public doorways: `public.can(app text, capability text)`, `public.can_use(app text)`. Execute to `authenticated` and the app owners. Never `anon`.
  - **Sync trigger** on `role_assignments` (app `foundation` rows) keeps `members.role`. A trigger on `members` refuses any other change to `role`, unless `current_setting('foundation.role_sync', true) = 'on'`.
  - **`foundation.may_read_member(member_email)` is rewritten:** self; or the platform owner; or the caller has `manage_people` in an app where that member has a role. Former guests are never readable by others.

- [ ] **Step 1: Write the failing scratch tests** (block `access0007` in `scripts/test-scratch.ts`, inside the rolled-back transaction, after applying migrations up to 0006, adding made-up members, then 0007). Use `addMadeUpSignIn` and `asRole`-style switching to `authenticated` with that person's claims:
  - Seeding: the made-up owner gets `app_owner` in all three apps; a made-up member gets `member` in `vehiclecomparo` and `palimpath`, and no `foundation` row.
  - **Identical access:** for every made-up active member, `can_use('vehiclecomparo')` and `can_use('palimpath')` equal `is_member()` from before 0007.
  - `can('vehiclecomparo','set_ai_cap')` is false for a member, and false for an unknown capability (`'nope'`), an unknown app, and anon.
  - **A former guest with a leftover assignment row** (inserted as master) gets `can_use` false.
  - `members.role` copy: setting the owner's `foundation` assignment keeps `role = 'owner'`. A direct `update foundation.members set role = 'admin'` as master is refused unless the sync flag is on.
  - The `apps` seed rows equal `OWNERSHIP` (schemas, publicObjects plus the new doorways, ledgers).
  - `may_read_member`: a member reads only themself. The owner reads everyone active.
- [ ] **Step 2: Run** `npm run test:scratch 2>&1 | tail -30`. Expected: ❌ lines for `access0007` (relation `foundation.apps` does not exist).
- [ ] **Step 3: Write `0007_apps_roles_capabilities.sql`**, then update `ownership.ts`, `PUBLIC_WRAPPERS` and `bridges.ts` to match. Seed the built-in roles and capabilities for each app, and the default ticks:
  - `member`: `use`.
  - `admin`: `use`, `manage_people`, `read_log`.
  - `app_owner`: all four built-ins, plus `manage_apps` and `manage_guest_list` on `foundation`.
- [ ] **Step 4: Run** `npm run test:scratch 2>&1 | tail -30` and `npm test`. Expected: every `access0007` line ✅, the suite green, and 0007 passing `foundationFence`.
- [ ] **Step 5: Commit** `0007: apps, roles, capabilities, assignments and can()`.

### Task 2: Migration 0008: one change path and the chained log

**Files:**
- Create: `db/migrations/0008_change_path_and_log.sql`
- Modify: `db/roles/ownership.ts`, `src/db/fence.ts` (doorways `request_change`, `declare` is not a doorway), `src/db/bridges.ts` (`BRIDGES_0008`: execute on `foundation.declare` to each app owner)
- Test: `scripts/test-scratch.ts` block `change0008`

**Interfaces:**
- Consumes: Task 1's tables and `can()`.
- Produces (SQL):
  - `foundation.change_log(id bigint generated always as identity primary key, at timestamptz not null default clock_timestamp(), actor uuid, kind text not null, app text, subject uuid, detail jsonb not null default '{}', prev_hash text not null, hash text not null)`. A trigger refuses update, delete and truncate for everyone. No grants.
  - `foundation.log_change(kind text, app text, subject uuid, detail jsonb) returns bigint` (internal; not executable by anyone but its owner).
  - `foundation.verify_change_log() returns table(ok boolean, checked bigint, first_bad bigint)`.
  - `foundation.request_change(kind text, app text, detail jsonb) returns bigint` (the log id), with public doorway `public.request_change`. Kinds and their rules:
    - `whitelist` `{email, name, role}`: needs `manage_people` in `app`. The email is normalised (trim, lower). The person is created if absent, or reused if present. Either way the result is identical, so nothing leaks.
    - `set_role` `{member, role|null}`: needs `manage_people`. Never on yourself. Never to or from `app_owner`. Never a role ranked above your own in that app. `null` removes the square.
    - `remove_from_guest_list` `{member}`: needs `manage_guest_list` in `foundation`, so it's platform owner only. Uses the existing leaving logic (`leave_guest_list`).
    - `new_role` `{role, label, rank}`: needs `manage_roles`. The rank must be below 100.
    - `role_capability` `{role, capability, on}`: needs `manage_roles`. Never on `app_owner`'s row. The capability must be registered.
    - `add_app` `{id, name, address}`: needs `manage_apps`. Makes the row, its built-in roles, capabilities and ticks, and the caller's `app_owner`.
    - `transfer_app_owner` `{member}`: the current App owner of `app`, or the platform owner. The old owner becomes `admin`. For `app = 'foundation'`, the current platform owner only.
    - `setting`: always refused, `not yet (design §5.10)`.
    - Any other kind: refused.
    - Every accepted change writes exactly one log line in the same transaction. A refused one writes nothing.
  - `foundation.declare(app text, declaration jsonb) returns integer` (names added). Rules:
    - The caller must be `pg_has_role(session_user, app || '_owner', 'MEMBER')`.
    - It adds capability and role names only.
    - It refuses the built-in names, and any non-empty `parts` or `settings` (`not yet`).
    - **Defaults:** a capability declared *for the first time* gets ticks for `app_owner` plus the roles in its `defaultRoles`. An existing capability's ticks are never changed by `declare`.
    - Logged as kind `declare`, actor null.
- **Ruling recorded for the owner:** design §6.2a says declaring "can never give a capability to a role". This plan allows defaults only for a brand-new, app-specific capability, because nobody holds it yet. That's establishing, not raising, and it's needed so day one keeps today's access (VehicleComparo members edit values). Built-in and existing capabilities are never touched.

- [ ] **Step 1: Write the failing scratch tests** (`change0008`), with made-up Joan as `admin` of `palimpath` only, and made-up Jane as `member` of `palimpath`:
  - Joan `whitelist`s a new email into `palimpath` as member → accepted. One log line. The person exists with only that square.
  - Joan `whitelist`s an email already in `vehiclecomparo` → accepted, with the same reply shape. Now in both apps. Jane's address written with capitals and surrounding spaces (built at run time) maps to the same person.
  - **Refused, nothing written, nothing logged (42501):**
    - Joan `set_role` on herself;
    - Joan sets anyone to `app_owner`;
    - Joan acts in `vehiclecomparo`;
    - Joan `role_capability`;
    - Joan `remove_from_guest_list`;
    - Joan `add_app`;
    - `setting`;
    - an unknown kind.
  - **The owner:**
    - `transfer_app_owner` of `palimpath` to Joan → Joan is `app_owner` and the owner is `admin`.
    - Making a second `app_owner` directly → refused (unique index).
    - The platform owner `set_role` on themself in `foundation` → refused.
  - **The log:** `verify_change_log()` is ok, and checked equals the count. As master, `update foundation.change_log set detail='{}' where id = <first>` → refused by the trigger. With the trigger disabled for the test only, the edit makes `verify_change_log()` report `ok = false` and `first_bad = <that id>`.
  - **Concurrency:**
    - While connection A has an open (uncommitted) `request_change`, a second scratch connection B reads `pg_locks` and sees A holding the advisory lock `hashtext('foundation.change_log')`.
    - B's own `request_change` with `set local lock_timeout = '1s'` fails with 55P03, proving it waits rather than racing.
    - Both roll back.
    - Then a single connection writes 200 lines, and `verify_change_log()` is ok with `checked = 200` plus the seed lines.
  - **`declare`:** as `vehiclecomparo_owner` for `vehiclecomparo` with `{capabilities:[{name:'edit_values',label:'Edit values',defaultRoles:['member','admin']}]}` → `member` has `edit_values`. Declaring again with `defaultRoles: []` changes no ticks. As `vehiclecomparo_owner` for `palimpath` → refused. Declaring `use` → refused. Non-empty `settings` → refused.
- [ ] **Step 2: Run** `npm run test:scratch 2>&1 | tail -40`. Expected: ❌ for `change0008`.
- [ ] **Step 3: Write `0008_change_path_and_log.sql`**: one private `apply_<kind>` function per kind, dispatched by `request_change`. Then update the ownership, doorways and bridges.
- [ ] **Step 4: Run** `npm run test:scratch 2>&1 | tail -40` and `npm test`. Expected: all ✅, the suite green.
- [ ] **Step 5: Commit** `0008: one change path, chained tamper-evident log, declare()`.

### Task 3: Migration 0009: Ostiarch's read functions

**Files:**
- Create: `db/migrations/0009_ostiarch_reads.sql`
- Modify: `db/roles/ownership.ts`, `src/db/fence.ts` (`PUBLIC_WRAPPERS`)
- Test: `scripts/test-scratch.ts` block `reads0009`

**Interfaces:**
- Produces (each a `foundation.` function with a same-named `public.` doorway, executable by `authenticated` only):
  - `ostiarch_grid() returns table(member_id uuid, name text, email text, whitelisted_at timestamptz, app text, role text, role_label text, set_at timestamptz, set_by_name text, via_group text)`:
    - one row per visible square;
    - plus one row with `app` null for each person the platform owner sees with no squares;
    - `via_group` is always null in phase 1;
    - visible = platform owner: everyone active; otherwise only squares in apps where the caller has `manage_people`, and only people with a square there;
    - `email` is null when the caller may not see it.
  - `ostiarch_apps() returns table(id text, name text, address text, app_owner_name text, may_manage_roles boolean)`: the apps the caller has `manage_people` or `manage_roles` in (all, for the platform owner).
  - `ostiarch_app_roles(app text) returns table(role text, label text, rank int, capability text, capability_label text, granted boolean)`: needs `manage_people` or `manage_roles` in `app`, else empty.
  - `ostiarch_log(max_rows int default 500) returns table(id bigint, at timestamptz, actor_name text, kind text, app text, subject_name text, detail jsonb)`: the platform owner sees all; others see lines whose `app` has `read_log` for them. `detail` has any `email` key removed unless the caller may see it.
  - `my_account() returns jsonb`: `{name, email, apps:[{id, name, address, role_label}]}`, for the caller only.
  - `log_check() returns table(ok boolean, checked bigint)`: wraps `verify_change_log()`. It answers only for the platform owner, and is empty otherwise.

- [ ] **Step 1: Write the failing scratch tests** (`reads0009`), reusing Task 2's made-up Joan, Jane and owner:
  - The owner's grid has every made-up person, plus a no-squares row for a freshly whitelisted-then-unassigned person.
  - **Joan's grid** has only `palimpath` squares, and nobody who isn't in `palimpath`. It shows emails of `palimpath` people only.
  - Jane's grid is empty. Jane's `my_account()` lists exactly `palimpath`.
  - Joan's `ostiarch_log` has her `palimpath` lines and none of `vehiclecomparo`'s.
  - `ostiarch_app_roles('vehiclecomparo')` is empty for Joan.
  - anon gets permission denied on every doorway.
- [ ] **Step 2: Run** `npm run test:scratch 2>&1 | tail -40`. Expected: ❌ for `reads0009`.
- [ ] **Step 3: Write `0009_ostiarch_reads.sql`.**
- [ ] **Step 4: Run** the same command and `npm test`. Expected: all ✅.
- [ ] **Step 5: Commit** `0009: Ostiarch's read functions`.

### Task 4: Migration safety reads the app list from `foundation.apps`

**Files:**
- Create: `src/db/ownership-source.ts`
- Modify: `src/db/roles.ts` (`OWNERS` becomes the seed list; `type Owner = string`), `src/db/roles-cli.ts`, `src/db/verified-handover.ts`, `src/db/bridges.ts` (`APP_OWNERS` derived from the map), `src/checks/migration-safety.ts`, `scripts/scratch-roles.ts`, `scripts/scratch-snapshot.ts`, `src/db/index.ts`
- Test: `test/ownership-source.test.ts`, `scripts/test-scratch.ts` block `ownershipFromTable`

**Interfaces:**
- Produces:
  ```ts
  export async function loadOwnership(db: pg.Client): Promise<{ map: OwnershipMap; source: 'table' | 'code' }>;
  // 'table' when foundation.apps exists (active rows, foundation first); else OWNERSHIP from code.
  export function ownershipFromRows(rows: { id: string; schemas: string[]; public_objects: string[]; ledger: string | null }[]): OwnershipMap;
  export function seedDrift(table: OwnershipMap, code: OwnershipMap): string[];   // [] when the three seed apps match exactly
  ```
- `OwnershipMap`'s `Record<Owner, …>` keys become `string`. Every reader listed in the inventory takes the loaded map.
- **Standard bridges per app (design §6.1):** `bridges.ts` gains `standardBridges(app: string): Bridge[]`: usage on schema `foundation`, plus execute on `foundation.is_member()`, `my_member()`, `current_email()`, `directory()`, `can(text,text)`, `can_use(text)` and `declare(text,jsonb)`, all to `<app>_owner`. `db:roles setup` grants them for every non-foundation app in the loaded map. The checks compare against `standardBridges` for each app, plus the existing named extras. For the two seed apps, the result must equal today's `BRIDGES` plus `BRIDGES_0007` and `BRIDGES_0008` exactly (test it).
- `checkMigrationSafety` gains a line: `the app list comes from foundation.apps (<n> apps), and its seed rows match the code map`. Plus the cross-app line: no active app's policy schemas overlap another app's. Each app passes its `POLICY`, and the check compares it against the table.

- [ ] **Step 1: Write the failing tests:**
  - `ownershipFromRows` on the three seed rows equals `OWNERSHIP`.
  - With a fourth row `{id:'filemakerclone', schemas:['filemakerclone'], …}`, `handoverSql(map)` covers `filemakerclone_owner`, and `APP_OWNERS` includes it.
  - `seedDrift` names a changed schema.
  - Scratch: after 0007, `loadOwnership` says `table`. **`handoverSql` from the table map is byte-identical to `handoverSql(OWNERSHIP)`,** and the same for `setupSql` and `undoSql`.
- [ ] **Step 2: Run** `npm test` and `npm run test:scratch`. Expected: FAIL (`loadOwnership` missing).
- [ ] **Step 3: Implement,** and thread the loaded map through every reader. Offline readers (the file gate, `GATE_CONTEXT`) keep `OWNERSHIP` from code: the design keeps the offline gate offline (§6.1).
- [ ] **Step 4: Run** `npm test`, `npm run test:scratch`, and the existing roles and snapshot rehearsals. Expected: all green, the rehearsal output unchanged.
- [ ] **Step 5: Commit** `Migration safety reads the app list from foundation.apps; the seed rows must match the code map`.

### Task 5: The declaration file and the runner sending it

**Files:**
- Create: `src/access.ts`
- Modify: `src/db/app-migrate.ts`, `package.json` (`exports['./access']`), `src/checks/index.ts`
- Create: `src/checks/declaration.ts`
- Test: `test/access.test.ts`, `scripts/test-scratch.ts` block `declareViaRunner`

**Interfaces:**
- Produces:
  ```ts
  export interface AppAccess {
    app: string;
    capabilities: { name: string; label: string; defaultRoles?: ('member' | 'admin')[] }[];
    roles?: { name: string; label: string; rank: number }[];
    parts?: [];      // phase 2
    settings?: [];   // design §5.10, reserved
  }
  export function accessProblems(a: AppAccess): string[];   // built-in names, bad names (^[a-z][a-z0-9_]*$), duplicates, rank >= 100, non-empty parts/settings
  export async function can(supabase: SupabaseClient, app: string, capability: string): Promise<boolean>;   // rpc('can'); any error → false
  // applyAppMigrations(db, opts & { access?: AppAccess }): after the files, as the owner, `select foundation.declare($1, $2::jsonb)`, same transaction
  export async function checkDeclaration(db: pg.Client, access: AppAccess): Promise<CheckResult>;
  // both ways: in file not in db → "run npm run db:migrate"; in db not in file → "removed from access.ts but still declared"
  ```
- [ ] **Step 1: Write the failing tests:**
  - `accessProblems` covers each bad case.
  - `can()` returns false on an RPC error.
  - Scratch: `applyAppMigrations` with an `access` declares the names. `checkDeclaration` is green afterwards, and red (both directions, separately) when sabotaged.
- [ ] **Step 2: Run** `npm test` and `npm run test:scratch`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both. Expected: green, plus the sabotage results recorded.
- [ ] **Step 5: Commit** `access.ts declarations, sent by the shared runner; the declaration check`.

### Task 6: Per-app doors, the "who is asking" check, the access-integrity check

**Files:**
- Modify: `src/member.ts` (add `accessFor`), `src/db/fence.ts` (refuse `auth.` references in app policies)
- Create: `src/checks/auth-boundary.ts`, `src/checks/access-integrity.ts`
- Test: `test/member.test.ts`, `test/fence-policy.test.ts`, `test/auth-boundary.test.ts`, `scripts/test-scratch.ts` block `integrity`

**Interfaces:**
- Produces:
  ```ts
  export async function accessFor<M>(supabase: SupabaseClient, app: string): Promise<{ signedIn: boolean; email: string | null; member: M | null; canUse: boolean }>;
  // memberFor, then rpc('can_use', { app }); canUse false on any error
  export function checkAuthStaysInFoundation(appRoot: string, opts: { migrationsDir: string; beforeTheGate: { file: string }[] }): CheckResult;
  // red on `auth.uid(`, `auth.jwt(`, `auth.users`, `auth.identities`, or `auth.` schema use in judged migrations, or in app/, lib/, proxy.ts, components/; scripts/ is excluded (test scaffolding); positive count of files scanned
  export async function checkAccessIntegrity(db: pg.Client): Promise<CheckResult>;
  // lines: the log chain verifies (<n> lines); exactly one app_owner per active app (<n> apps); a platform owner exists; members.role matches the foundation role for every active member; no former guest holds a square
  ```
- The fence refuses `auth.` in an app's (non-foundation) policy: `using (auth.uid() = x)` and `select auth.jwt()` are refused with "ask the foundation (can, can_use, my_member)".
- [ ] **Step 1: Write the failing tests,** including sabotage fixtures:
  - a planted `auth.uid()` in a fixture app migration, and in a fixture `lib/x.ts`, each goes red;
  - a before-the-gate file containing `auth.uid()` stays skipped;
  - `checkAccessIntegrity` goes red for each broken fact on scratch (a second app owner forced with the index dropped inside the test transaction; a role copy mismatch; a former guest with a square).
- [ ] **Step 2: Run** `npm test` and `npm run test:scratch`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both. Expected: green.
- [ ] **Step 5: Commit** `accessFor; the who-is-asking check; the access-integrity check; the gate refuses auth. in app policies`.

### Task 7: Ostiarch: the app, sign-in, the door, My account

**Files:**
- Create: `ostiarch/package.json` (name `ostiarch`, private; deps `next` 16, `react`, `react-dom`, `@supabase/ssr`, `@supabase/supabase-js`, `server-only`, `tekkster-foundation: "file:.."`), `ostiarch/next.config.ts`, `ostiarch/tsconfig.json`, `ostiarch/proxy.ts`, `ostiarch/app/layout.tsx`, `ostiarch/app/login/page.tsx` (+ Google button as in the apps), `ostiarch/app/auth/callback/route.ts`, `ostiarch/app/auth/signout/route.ts`, `ostiarch/app/account/page.tsx`, `ostiarch/app/privacy/page.tsx`, `ostiarch/app/page.tsx`, `ostiarch/lib/ostiarch.ts`, `ostiarch/scripts/check.ts`
- Modify: the foundation's `.gitignore` (`ostiarch/node_modules`, `ostiarch/.next`), `test/` (new `test/ostiarch-packaging.test.ts`)

**Interfaces:**
- Consumes: `accessFor`, `createServerSupabase`, `proxySession`, the doorways from Tasks 1–3.
- Produces: `lib/ostiarch.ts` typed wrappers: `grid()`, `apps()`, `appRoles(app)`, `log()`, `myAccount()`, `requestChange(kind, app, detail)`. Each calls the same-named public RPC and throws `OstiarchError(message)` on refusal, with the database's words.
- **The door:**
  - public paths: `/login`, `/auth/callback`, `/privacy`;
  - not signed in → `/login`;
  - signed in but not on the guest list → `/not-invited`;
  - `/` → the grid if `ostiarch_apps()` is non-empty, else redirect `/account`.
- **My account:** name, email, the apps they can use (from `my_account()`), sign out, and a "Delete my account" link that reaches `leave_guest_list` (with a confirm step).
- **Privacy page:** what Ostiarch shows to whom (emails only to the person and the people managing them), the log, and that it holds no keys.
- [ ] **Step 1: Write the failing tests:**
  - `test/ostiarch-packaging.test.ts`: the foundation's `package.json` `files` does not include `ostiarch`.
  - `ostiarch/scripts/check.ts`: every route is on the public list or behind the door (the S9 gate check from `tekkster-foundation/checks`), `checkAuthStaysInFoundation` is green, no `SUPABASE_DB_URL` or service key is referenced, and `npx tsc --noEmit` is clean.
- [ ] **Step 2: Run** `npm test` (foundation) and `cd ostiarch && npm install && npx tsx scripts/check.ts`. Expected: FAIL (no app yet).
- [ ] **Step 3: Implement.** It's a plain, clear layout. Clarity first: one header with tabs, which later tasks fill in.
  - **Builder:** confirm that a build from `ostiarch/` resolves `tekkster-foundation: "file:.."` the way Vercel will. Copy the repo to a temporary folder (`git clone` of the local repo), `cd ostiarch && npm install && npx next build` there, and record the result.
  - If `file:..` fails, use the tag pin `github:tetsupandoblox/tekkster-foundation#v0.7.0` for deploys (local `file:..` for development), and ledger the ruling.
- [ ] **Step 4: Run** the same, plus `cd ostiarch && npx next build`. Expected: green, and the build succeeds.
- [ ] **Step 5: Commit** `Ostiarch: the app, its door, sign-in and My account`.

### Task 8: Ostiarch: the People × Apps grid

**Files:**
- Create: `ostiarch/lib/grid.ts`, `ostiarch/components/PeopleGrid.tsx` (client), `ostiarch/components/SquarePanel.tsx`, `ostiarch/components/WhitelistForm.tsx`
- Modify: `ostiarch/app/page.tsx`
- Test: `ostiarch/lib/grid.test.ts` (run with `tsx --test`)

**Interfaces:**
- Produces:
  ```ts
  export type GridRow = { memberId: string; name: string; email: string | null; whitelistedAt: string; squares: Record<string, { role: string; label: string; setAt: string; setByName: string | null }> };
  export function toGridRows(raw: Awaited<ReturnType<typeof grid>>): GridRow[];   // one row per person; the app-null row means no squares
  export type GridView = { sort: { column: 'name' | 'whitelisted' | string; dir: 'asc' | 'desc' }; filters: { name?: string; noRoles?: boolean; hasRoleIn?: string; byColumn?: Record<string, string[]> } };
  export function viewRows(rows: GridRow[], view: GridView): GridRow[];
  ```
- **The screen (design §5.2):**
  - columns: Person, one per app, Whitelisted last;
  - the header row and the Person column are frozen (`position: sticky`);
  - sort and filter on every column;
  - the Person filter offers No roles yet / Has a role in… / name contains;
  - yellow rows = no squares;
  - each square's `title` = "<Label> since <date>, set by <name>";
  - clicking a square opens `SquarePanel` (role picker limited to what the caller may set; "remove");
  - the "+ Whitelist" form has email, name, app and role.
- [ ] **Step 1: Write the failing tests** for `toGridRows` (squares merged, no-squares person kept) and `viewRows`:
  - sort by name and by Whitelisted, both directions;
  - the noRoles filter;
  - hasRoleIn;
  - name contains, ignoring case;
  - a column filter picks rows whose square is in the chosen roles.
- [ ] **Step 2: Run** `cd ostiarch && npx tsx --test lib/grid.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the pure functions, then the components. Changes go through `requestChange`, and the grid refreshes from the server afterwards.
- [ ] **Step 4: Run** the tests, `npx tsx scripts/check.ts` and `npx next build`. Expected: green.
- [ ] **Step 5: Commit** `Ostiarch: the People × Apps grid`.

### Task 9: Ostiarch: Apps & their roles, and the Log

**Files:**
- Create: `ostiarch/app/apps/page.tsx`, `ostiarch/components/CapabilityTable.tsx`, `ostiarch/components/NewRoleForm.tsx`, `ostiarch/components/AddAppForm.tsx`, `ostiarch/app/log/page.tsx`, `ostiarch/lib/log.ts`
- Test: `ostiarch/lib/log.test.ts`

**Interfaces:**
- Produces: `export function describeChange(line: { kind: string; detail: Record<string, unknown>; subjectName: string | null }): string`. It gives one plain sentence per kind (`set_role` → "role: Member → Admin", `whitelist` → "whitelisted", `transfer_app_owner` → "App owner handed to …"). An unknown kind gives its name.
- **Apps & their roles (design §5.3):**
  - the app list on the left;
  - the capability table on the right: capabilities down, roles across, ✔ = granted. Editable only with `manage_roles`, and never on the App owner column;
  - "+ New role";
  - the app's address and App owner;
  - "+ Add an app" for the platform owner only. Its form says plainly that the database area is created separately with `db:roles`.
- **The Log (design §5.6):**
  - When, Who did it, What (`describeChange`), Person, App;
  - sort and filter per column;
  - a footer for the platform owner: "chain verified: <n> lines", or "⚠️ chain broken at line <id>", from Task 3's `log_check()`.
- [ ] **Step 1: Write the failing tests** for `describeChange`: every kind in Task 2, plus an unknown one.
- [ ] **Step 2: Run** `cd ostiarch && npx tsx --test lib/log.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests, `npx tsx scripts/check.ts` and `npx next build`. Expected: green.
- [ ] **Step 5: Commit** `Ostiarch: Apps & their roles, and the Log`.

### Task 10: Foundation release candidate 0.7.0 and its phrasebook (not tagged or pushed)

**Files:**
- Modify: `package.json` (`0.7.0`), `package-lock.json`, `CHANGELOG.md` (module-line format), `README.md` (one paragraph on Ostiarch), `docs/database.md` (new section "Ostiarch phase 1 (0.7.0): the live steps", written by Task 13), `docs/sunset-register.md` (any new Supabase-only spots: `auth` claims read in `current_email` stay; the `pg_has_role(session_user…)` in `declare`, if judged Supabase-pooler-specific)
- [ ] **Step 1:** Run `npm test`, `npm run test:scratch` and `npm run release:check`. Expected: all green except "clean tree".
- [ ] **Step 2:** Commit `0.7.0 release candidate: Ostiarch phase 1`. Re-run `npm run release:check`. Expected: PASS (`ready to tag v0.7.0`). Do not tag.

### Task 11: VehicleComparo: declare, lock the data to the app, retire `/admin`

**Files:**
- Create: `access.ts` (`app: 'vehiclecomparo'`; capabilities `edit_values` (defaultRoles member, admin), `set_ai_cap` (no defaults: App owner only)), `supabase/migrations/0020_access_per_app.sql`, `app/no-access/page.tsx`
- Modify: `proxy.ts` (use `accessFor(…, 'vehiclecomparo')`: no member → `/not-invited`; member but `!canUse` → `/no-access`; remove the `/admin` gate), `lib/capabilities.ts` (`canEditValues`/`canSetCap` ask `can()`; the role-based helpers go), `scripts/migrate.ts` (pass `access`), `scripts/preflight.ts` (add `checkDeclaration`, `checkAccessIntegrity`, `checkAuthStaysInFoundation`), `app/privacy/page.tsx` (people and access are managed in Ostiarch; link), `package.json` (pin the foundation to the local branch for development as in migration safety, then `#v0.7.0` at release)
- Delete: `app/admin/` (page, actions, RolesTable, AdminForms), `scripts/seed-admin.ts` and its npm script (Ostiarch's whitelist replaces it)
- Test: `scripts/rehearse.ts` additions; `scripts/*.test.ts` for `lib/capabilities.ts`

**0020 does:**
- The 13 read policies move from `public.is_member()` to `foundation.can_use('vehiclecomparo')`.
- `public.can_edit_values()` becomes `foundation.can('vehiclecomparo','edit_values')`.
- `public.can_set_cap()` becomes `foundation.can('vehiclecomparo','set_ai_cap')`.
- Policies using the adopted `can_administer()` stay as they are. Those functions read the `members.role` copy, which still says owner for the owner. Ledger it.

- [ ] **Step 1: Write the failing rehearsal lines (scratch):**
  - after 0020, a made-up member reads vehicles and can edit values;
  - a made-up person whitelisted only into `palimpath` reads **nothing** in VehicleComparo's tables (each of the 13 read policies);
  - a member can't set the AI cap;
  - the App owner can;
  - `checkDeclaration` is green;
  - `checkAuthStaysInFoundation` is green.
- [ ] **Step 2: Run** `npm run rehearse 2>&1 | tail -40`. Expected: ❌ on the new lines.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run rehearse`, `npm test`, `npx tsc --noEmit` and `npm run lint`. Expected: green.
- [ ] **Step 5: Commit** `Access per app: declare, can_use on every read rule, can() for values and the AI cap, /admin retires to Ostiarch`.

### Task 12: Palimpath: declare and lock the door to the app

**Files:**
- Create: `access.ts` (`app: 'palimpath'`, `capabilities: []`), `app/no-access/page.tsx`
- Modify: `proxy.ts` (`accessFor(…, 'palimpath')`; `!canUse` → `/no-access`), `lib/gated-asset.ts` (403 unless `can_use('palimpath')`), `scripts/migrate.ts` (pass `access`), `scripts/db-checks.ts` (the three checks), the privacy pages (both; Ostiarch manages access), `package.json` (pin as in Task 11)
- Test: `scripts/rehearse.ts` additions

- [ ] **Step 1: Write the failing rehearsal lines:**
  - a made-up person whitelisted only into `vehiclecomparo` gets `can_use('palimpath')` false, and the gated-asset helper refuses them (unit-test the helper with a stubbed `can`);
  - the declaration check is green;
  - the who-is-asking check is green.
- [ ] **Step 2: Run** `npm run rehearse 2>&1 | tail -30`. Expected: ❌.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run rehearse`, `npm test`, `npx tsc --noEmit` and the existing privacy check. Expected: green.
- [ ] **Step 5: Commit** `Access per app: declare, the door and the data routes ask can_use`.

### Task 13: The full scratch rehearsal and the live phrasebook

**Files:**
- Modify: `scripts/test-scratch.ts` (one end-to-end block `phase1Rehearsal`), `docs/database.md` (section "Ostiarch phase 1 (0.7.0): the live steps")
- Test: the rehearsal itself; `test/final-wave-3.test.ts`-style phrasebook test `test/ostiarch-phrasebook.test.ts`

- [ ] **Step 1: The rehearsal** (scratch, rolled back):
  - foundation 0001–0006, then handover, as on live today;
  - then 0007–0009 as `foundation_deploy`;
  - then VehicleComparo 0020 plus its declaration as `vehiclecomparo_deploy`;
  - then Palimpath's declaration as `palimpath_deploy`.
  - Then check:
    - the snapshot suites from migration safety are identical before and after (`HANDOVER_SUITE`s);
    - every made-up member's access is identical;
    - **the owner's acceptance test (design §5.1):** made-up Joan as Admin of `palimpath` and Member of `vehiclecomparo` can whitelist into `palimpath`, can't see VehicleComparo's column, and can't set the AI cap;
    - `checkAccessIntegrity` is green.
  - Print each step's timing.
- [ ] **Step 2: Write the phrasebook,** one step per commit-worthy action, in the house style ("What this does / What to look for / Undo"):
  - **P1:** pin both apps' branches to `#v0.7.0` after the owner tags.
  - **P2:** `! cd ~/tetsuapps/VehicleComparo && npm run db:foundation` (applies 0007–0009 as the foundation's own login).
  - **P3:** each app's `npm run db:migrate` (VehicleComparo 0020 plus the declaration; Palimpath the declaration).
  - **P4:** both preflights all green.
  - **P5:** create the Vercel project `ostiarch` (root directory `ostiarch/`, domain `ostiarch.tekkster.works`, the same two public Supabase variables as the apps, **no** service key), and add `https://ostiarch.tekkster.works/**` to Supabase's Redirect URLs.
  - **P6:** the owner signs in at Ostiarch, sees the grid with himself as App owner everywhere, and makes one harmless change (whitelist a spare test account into `palimpath` as Member). Then checks the Log line, then removes the square.
  - **P7:** point `ostiarch.com` at `ostiarch.tekkster.works` as a redirect in Vercel.
  - **P8:** merge and push both apps (VehicleComparo's `/admin` disappears).
  - **Undo for each:** P2's tables only add. VehicleComparo's 0020 undo is a new migration restoring `is_member()` in the 13 rules, written and rehearsed now as `supabase/undo/0020_undo.sql` (not in the migrations folder).
- [ ] **Step 3: The phrasebook test:** it asserts that each P-step's command text appears, that P5 says "no service key", and that the undo file exists. Run `npm test`. Expected: green.
- [ ] **Step 4: Commit** `Phase 1 rehearsal and live phrasebook`. **STOP for the owner.**
