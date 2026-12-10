# Migration Safety Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every app's migrations pass one shared gate and run as that app's own limited database login, so no migration can reach another app, the guest list or the sign-in records, while nothing changes for anyone using the apps.

**Architecture:** The foundation's fence becomes `fence(dir, policy)`, and one runner, `applyAppMigrations`, serves every app. A master-run setup script, `db:roles`, creates two roles per owner (a no-login `_owner`, and a `_deploy` login that may only step into it), plus two master-owned sign-in chokepoints in schema `foundation_signin`. It hands ownership over and grants the bridges. A before-and-after behaviour snapshot proves identical answers. A sunset register, with a drift check and a Supabase-only installer guard, keeps the Supabase workarounds from being forgotten.

**Tech Stack:** TypeScript run with `tsx`, `node:test`, `pg` 8, Postgres 17 on Supabase (live + `tekkster-scratch`).

**Spec:** `docs/migration-safety-design.md` (approved by the owner 9 Dec 2026; §5.7 and §8 refined while planning, same day).

**Repos:** `~/tetsuapps/tekkster-foundation` (Tasks 1–8), `~/tetsuapps/VehicleComparo` (Task 9), `~/tetsuapps/MapsInteractiveFun` (Task 10), all three (Task 11). Work on a branch `migration-safety` in each; nothing is pushed or applied live inside this plan.

**Execution order:** Tasks 1, 2, then Task 4 Steps 1–4 (so the roles and chokepoints exist), then Task 3, then Task 4 Steps 5–7, then 5–11. Task 3's 0006 grants to roles that Task 4 creates.

## Global Constraints

- **Never touch the live database inside this plan.** Live runs are read-only catalog reads, or rolled-back transactions (as existing checks do). All writes go to `tekkster-scratch`, and every scratch write is rolled back, except Task 11's login proof, which drops what it creates in a `finally`.
- Scratch is opened only through `openScratch()` (it refuses the live database two ways). Never print an address: every error goes through `describeDbError`.
- Role names: `foundation_owner`, `foundation_deploy`, `palimpath_owner`, `palimpath_deploy`, `vehiclecomparo_owner`, `vehiclecomparo_deploy`. Owners: `nologin noinherit nobypassrls`. Deploys: `login noinherit nobypassrls`, granted their owner `with inherit false, set true`. Master (`postgres`) gets each `_owner` `with set true, inherit false`.
- Chokepoint schema `foundation_signin`, owned by `postgres`. Functions `foundation_signin.my_verified_email() returns text` (no arguments) and `foundation_signin.forget_sign_in_records(member uuid, email text) returns void`. Execute is granted to `foundation_owner` only.
- Env variables: `MIGRATE_DATABASE_URL` (the app's deploy login), `FOUNDATION_MIGRATE_DATABASE_URL` (foundation_deploy), and `SUPABASE_DB_URL` (master, unchanged).
- Passwords: 32 random bytes (hex), shown once on screen by `db:roles --new-password <role>`, never written to disk by any script, never on Vercel or GitHub.
- Every migration runs with `set local search_path = ''`. Every `security definer` function has `set search_path = ''`.
- Sunset tag spelling: `SUNSET(leaving-supabase)`. Register file: `docs/sunset-register.md` in the foundation.
- Checks in the house style: positive counts (a check that saw nothing is red), and every new check sabotaged once, with the sabotage recorded.
- The foundation repo is public: no addresses, emails, project IDs or named work documents in any file.
- Commit messages end with the session's attribution lines.

## Review Focus

1. **A privileged function that silently returns nothing after the handover** (row rules now apply to its owner). Expected: identical answers and effects, reads and writes → Task 6's snapshot over every definer function, plus Task 9's VehicleComparo triggers.
2. **The master address pasted into `MIGRATE_DATABASE_URL`**, or a deploy URL naming another app's deploy role. Expected: the runner refuses before running anything → Task 2 tests.
3. **An applied migration edited after the fact, or a file inserted before an applied one.** Expected: refuse, naming the file → Task 2 tests.
4. **A migration whose dangerous statement hides in a function body, a `do` block, quoted identifiers or odd spacing** (`"foundation" . "members"`, `DELETE/**/FROM`). Expected: the gate still refuses; and where it can't see (`execute format`), the database refuses → Task 1 hostile set + Task 11 login proof. *(Later, 10 Dec: on Supabase the database does not refuse extension changes; see design §5.9 for the three layers that answer it.)*
5. **Running `db:roles` twice, or half-failing.** Expected: the second run changes nothing; a failure leaves nothing half-done (one transaction) → Task 4 tests.

---

### Task 1: One gate for every app — `fence(dir, policy)`

**Files:**
- Modify: `src/db/fence.ts` (the rules stay; the target sets become the policy)
- Modify: `src/db/index.ts` (export `fence`, `MigrationPolicy`, `FOUNDATION_POLICY`, `ADOPTED_PUBLIC`, `MASTER_OWNED_SCHEMAS`, `readBeforeTheGate`)
- Test: `test/fence.test.ts` (existing tests stay green unchanged), new `test/fence-policy.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface MigrationPolicy {
    own: string[];               // schemas this owner may change, e.g. ['palimpath', 'palimpath_ops']
    publicNames?: string[];      // named public objects it may change
    ownsPublic?: boolean;        // VehicleComparo until step 6: may create in public, except FOUNDATION_PUBLIC_NAMES
    reads: string[];             // schemas it may name only as a reference (FK target, function call, type)
    beforeTheGate?: { file: string; sha256: string }[];   // skipped only while bytes match
  }
  export function fence(dir: string, policy: MigrationPolicy): { checked: number; skipped: string[]; failures: string[] };
  export const ADOPTED_PUBLIC: string[];   // ['check_one_owner','guard_members','transfer_ownership','is_member','can_administer','can_manage_admins']
  export const FOUNDATION_POLICY: MigrationPolicy;  // { own: ['foundation'], publicNames: [...PUBLIC_WRAPPERS, ...ADOPTED_PUBLIC], reads: [] }
  export const MASTER_OWNED_SCHEMAS: string[];      // ['foundation_signin']
  export function readBeforeTheGate(path: string): { file: string; sha256: string }[];   // [] when the file is absent
  export function foundationFence(dir: string): { checked: number; failures: string[] }; // = fence(dir, FOUNDATION_POLICY), kept for old imports
  ```

- [ ] **Step 1: Write the failing tests** in `test/fence-policy.test.ts`. Use `PAL = { own: ['palimpath','palimpath_ops'], reads: ['foundation'] }`. Each is one file through `fence(dir(...), PAL)`:
  - refused (one failure each, the message naming the target): the 9 Dec review's seven: `delete from foundation.members where true;` · `truncate foundation.members;` · `grant select on foundation.members to anon;` · `create materialized view foundation.mv as select 1;` · `create extension pg_trgm;` · `insert into foundation.members (id) values (gen_random_uuid());` · `update foundation.members set role = 'owner';`
  - refused, new rules: `create role x;` · `alter role authenticated set search_path = public;` · `grant palimpath_owner to anon;` · `set role postgres;` · `reset role;` · `set session authorization postgres;` · a `security definer` function in `palimpath` without `set search_path = ''` · `create table palimpath.t (m uuid); alter table foundation.members add column x int;` (a change through a `reads` schema) · `create function foundation_signin.my_verified_email() …` (a master-owned schema) · `"foundation" . "members"` and `DELETE/**/FROM foundation.members` spellings
  - allowed (no failures): `create table palimpath.t (id uuid primary key, m uuid references foundation.members(id));` · `create policy p on palimpath.t for select to authenticated using (foundation.is_member());` · `grant select on palimpath.t to authenticated;` · `alter default privileges in schema palimpath revoke execute on functions from public;`
  - with `{ own: [], ownsPublic: true, reads: ['foundation'] }`: `create table public.vehicles2 (id int);` allowed; `create or replace function public.guard_members() …` refused (adopted); `create or replace view public.members …` refused (wrapper)
  - `beforeTheGate`: a file listed with its correct sha256 is skipped (in `skipped`, no failure even if it contains `cascade`); the same file with one byte changed is judged (and fails on `cascade`), and the failure says the fingerprint no longer matches
  - `fence(dir, FOUNDATION_POLICY)` gives exactly `foundationFence(dir)`'s result on every fixture in `test/fence.test.ts`

- [ ] **Step 2: Run and watch them fail**

  Run: `npm test 2>&1 | tail -20`
  Expected: FAIL: `fence` is not exported.

- [ ] **Step 3: Implement.** Turn `foundationFence`'s rule set into `fence(dir, policy)`. "Inside" = schema in `policy.own`, or a public name on `policy.publicNames`, or (with `ownsPublic`) any public name except `PUBLIC_WRAPPERS ∪ ADOPTED_PUBLIC`. Keep `stripComments`, and also strip `/* … */` comments outside strings. Normalise quoted and spaced names with the existing `unquote`. `reads` schemas are allowed in `references X`, function calls `X.f(`, `using (…)`/`with check (…)` expressions, and casts, but are never the target of create/alter/drop, data changes, grants, triggers, policies or indexes. Master-owned schemas are always outside. The existing leaver-deletion exception is kept for `FOUNDATION_POLICY` only, and Task 3 removes its use.

- [ ] **Step 4: Run the tests and watch them pass**

  Run: `npm test 2>&1 | tail -5`
  Expected: PASS, every test, old and new.

- [ ] **Step 5: Sabotage** each new rule once (comment it out, watch its test go red, restore). Note the count in the commit message.

- [ ] **Step 6: Commit** — `git commit -m "Fence: one gate for every app (fence(dir, policy)), with the review's seven attacks and the new rules"`

---

### Task 2: One runner — `applyAppMigrations`

**Files:**
- Create: `src/db/run.ts` (pure parts: plan, fingerprints, address check)
- Create: `src/db/app-migrate.ts` (the database part)
- Modify: `src/db/index.ts` (exports)
- Test: `test/run.test.ts`

**Interfaces:**
- Consumes: `fence`, `MigrationPolicy` (Task 1); `connectTo`, `envValue`, `describeDbError` (existing).
- Produces:
  ```ts
  export type MigrationPlan = { apply: string[] } | { refuse: string };
  export function planMigrations(files: string[], done: Set<string>, until?: string): MigrationPlan; // VehicleComparo's, moved verbatim
  export function sha256Of(path: string): string;
  export function fingerprintProblems(dir: string, ledger: { filename: string; fingerprint: string | null }[]): string[]; // changed, missing, or inserted-before-applied
  export function deployAddressProblem(url: string, expectedRole: string): string | null; // refuses 'postgres', any non-'_deploy' user, or another owner's deploy
  export async function applyAppMigrations(opts: {
    dir: string; policy: MigrationPolicy; owner: string;          // owner = 'palimpath' | 'vehiclecomparo' | …
    ledger: string;                                                // e.g. 'palimpath_ops.applied_migrations'
    urlVar?: string;                                               // default 'MIGRATE_DATABASE_URL'
    until?: string;
  }): Promise<{ applied: string[]; already: string[]; beforeTheGate: number }>;
  export async function appMigrateCli(opts: Omit<Parameters<typeof applyAppMigrations>[0], 'until'>): Promise<void>; // reads --until from argv, prints, sets exitCode
  ```

- [ ] **Step 1: Write the failing tests** in `test/run.test.ts`:
  - `planMigrations`: VehicleComparo's existing cases, copied from `VehicleComparo/scripts/migrate-plan.test.ts` (two waiting without `--until` → refuse; `--until` naming no file → refuse; `--until` applies only up to it).
  - `fingerprintProblems`: matching → `[]`; an applied file's bytes changed → one problem naming it; an applied file missing from disk → one problem; a new file sorting *before* the last applied one → one problem ("inserted before an applied migration"); ledger rows with `fingerprint: null` → one problem ("not fingerprinted yet: run db:roles --fingerprint").
  - `deployAddressProblem(url, 'palimpath_deploy')`: user `postgres.abc` → refuse ("the master account"); `postgres` → refuse; `vehiclecomparo_deploy.abc` → refuse ("another owner's"); `palimpath_deploy.abc` → `null`; `palimpath_deploy` (no project suffix) → `null`.

- [ ] **Step 2: Run, watch fail.** `npm test 2>&1 | tail -20` → FAIL: module `../src/db/run.ts` not found.

- [ ] **Step 3: Implement** `run.ts`. Then `app-migrate.ts`, in this order:
  1. gate failures → throw before connecting;
  2. `deployAddressProblem` → throw;
  3. connect; `select current_user` must equal `${owner}_deploy`;
  4. read the ledger (`filename, fingerprint`); `fingerprintProblems` → throw;
  5. `planMigrations`;
  6. per file: `begin; set local role ${owner}_owner; set local search_path = ''; <file>; insert ledger (filename, fingerprint, applied_by = '${owner}_deploy'); commit`, with rollback and stop on error.

  The ledger insert runs *after* stepping in, so `${owner}_owner` must hold insert on its ledger (Task 4 grants it). It creates nothing outside a file's transaction.

- [ ] **Step 4: Run, watch pass.** `npm test 2>&1 | tail -5` → PASS.

- [ ] **Step 5: Commit** — `"Runner: one for every app (deploy login only, fingerprints, one live step at a time, step-in per file)"`

---

### Task 3: Foundation migration 0006 — route through the chokepoints, grant the bridges

**Files:**
- Create: `db/migrations/0006_signin_chokepoints_and_bridges.sql`
- Create: `db/signin/chokepoints.sql` (the master-run SQL for `foundation_signin`; applied by `db:roles`, Task 4, never by a migration)
- Test: `scripts/test-scratch.ts` (extend)

**Interfaces:**
- Consumes: the chokepoint signatures in Global Constraints.
- Produces: `foundation.current_email()` now `select foundation_signin.my_verified_email()`; `foundation.forget_sign_in()` now calls `foundation_signin.forget_sign_in_records(old.id, old.email)`; bridges: `grant usage on schema foundation to palimpath_owner, vehiclecomparo_owner`, `grant references on foundation.members to vehiclecomparo_owner`, and `grant execute` on `foundation.is_member, my_member, current_email, directory, can_administer` (the adopted ones by their public names) to both app owners. **0006 refuses to start if `foundation_signin.my_verified_email` doesn't exist** (`do $$ … raise exception 'run db:roles first' …`).

- [ ] **Step 1: Write `db/signin/chokepoints.sql`:**
  - `my_verified_email()` has exactly today's body of `foundation.current_email()` (0001, lines 73–79).
  - `forget_sign_in_records(member, email)`:
    - first raises unless `exists (select 1 from foundation.members where id = member and left_at is not null)` and `not exists (select 1 from foundation.members where email = lower(trim(email)) and left_at is null)`;
    - then runs today's two `delete` statements from 0005 (lines 33–48), with `old.email` → the argument.
  - Both are `security definer set search_path = ''`, owned by `postgres`, `revoke all … from public, anon, authenticated, service_role`, and `grant execute … to foundation_owner`.
  - Each carries a `-- SUNSET(leaving-supabase): …` comment.

- [ ] **Step 2: Write the failing scratch test** in `scripts/test-scratch.ts`. In the rolled-back transaction, after the existing installs:
  1. run 0006 without the chokepoints → expect the "run db:roles first" refusal;
  2. apply `chokepoints.sql` and the role setup from Task 4 (or, until Task 4 exists, a minimal `create role foundation_owner …`);
  3. run 0006 → expect success.

  Then the existing identity checks (`checkFoundationIdentity`) must pass unchanged. Also: `forget_sign_in_records` refuses for a current guest's id, and for a former guest's id paired with a current guest's email.

- [ ] **Step 3: Run, watch fail.** `npm run test:scratch 2>&1 | tail -20` → ❌ on the new lines (0006 doesn't exist yet).

- [ ] **Step 4: Write 0006.** Its comment header says why, and cites the design §5.7.

- [ ] **Step 5: Run, watch pass.** `npm run test:scratch 2>&1 | tail -20` → every line ✅. `npm test` → PASS (0006 passes `FOUNDATION_POLICY`).

- [ ] **Step 6: Commit** — `"0006: current_email and leaving go through the master-owned sign-in chokepoints; bridges for the app owners"`

---

### Task 4: `db:roles` — roles, chokepoints, ledgers, defaults, handover, undo

**Files:**
- Create: `src/db/roles.ts` (SQL builders, pure) and `src/db/roles-cli.ts` (the command)
- Create: `db/roles/ownership.ts` — **the ownership map**, data only: which owner gets which schemas and which named objects in `public`
- Modify: `package.json` (no script here; apps add `"db:roles": "tsx node_modules/tekkster-foundation/src/db/roles-cli.ts"`)
- Test: `test/roles.test.ts` (pure), `scripts/test-scratch.ts` (extend)

**Interfaces:**
- Consumes: `connectTo`, `envValue`, `liveTargetProblem`, `openScratch`.
- Produces:
  ```ts
  export const OWNERS = ['foundation', 'palimpath', 'vehiclecomparo'] as const;
  export type Owner = typeof OWNERS[number];
  export interface OwnershipMap { schemas: Record<Owner, string[]>; publicObjects: Record<Owner, string[]>; ledgers: Record<Owner, string> }
  export function setupSql(): string[];            // roles (if not exists), self-grants, chokepoint schema + functions, ledger schemas + columns, owners' default privileges, create-on-public bridges
  export function handoverSql(map: OwnershipMap): string[];   // alter … owner to <owner>_owner, for every object in the map (tables, views, sequences, functions by full signature, schemas)
  export function undoSql(map: OwnershipMap): string[];       // the same, back to postgres
  export function passwordSql(role: string, password: string): string;
  export function onSupabaseProblem(db: pg.Client): Promise<string | null>;  // Task 7 fills it in
  ```
  The command is `db:roles <setup|handover|undo|fingerprint|new-password ROLE> [--scratch]`. `--scratch` uses `openScratch()` inside a transaction that is always rolled back (for rehearsal). Without it, it uses `SUPABASE_DB_URL` behind `liveTargetProblem` and **asks for the typed word `go`** before writing.

- [ ] **Step 1: Write the failing pure tests** in `test/roles.test.ts`:
  - `setupSql()` contains, for each owner, `create role <o>_owner nologin noinherit nobypassrls` guarded by `if not exists`, and `<o>_deploy login …`; it grants `<o>_owner to <o>_deploy with inherit false, set true`, and to `postgres with set true, inherit false`.
  - It contains no `password`.
  - It contains `alter default privileges for role <o>_owner revoke execute on functions from public` for each owner.
  - It grants `create on schema public` to `foundation_owner` and `vehiclecomparo_owner` only.
  - `handoverSql(map)` names every entry of the map exactly once; `undoSql(map)` mirrors it.
  - Running `setupSql()` twice is idempotent by construction: every statement is `if not exists` or `create or replace`, asserted by pattern.

- [ ] **Step 2: Run, watch fail.**

- [ ] **Step 3: Write the ownership map** from the live catalog read of 9 Dec:
  - foundation: schema `foundation`; public `members` (view), `current_email`, `my_member`, `member_directory`, `hook_before_user_created`, `leave_guest_list`, plus `ADOPTED_PUBLIC`;
  - palimpath: `palimpath`, `palimpath_ops`;
  - vehiclecomparo: `ops`, its 12 tables, sequences and indexes in `public`, and `can_edit_values, can_set_cap, log_value_change, stamp_author, guard_human_edits, spend_this_month, month_resets_at, keepalive`.

  `handoverSql` resolves functions to full signatures **at run time** from `pg_proc`. It must fail if a mapped name matches no object, or more than one.

- [ ] **Step 4: Implement** `roles.ts` and `roles-cli.ts`. `new-password` generates 32 random bytes and prints the hex once, with the exact line to paste into `.env.local`.

- [ ] **Step 5: Scratch test** (extend `test-scratch.ts`): in the rolled-back transaction, after installing the foundation, run setup twice (the second changes nothing: compare `pg_roles` and the `pg_namespace` owner list) → handover → undo → handover. Then assert:
  - every object in the map has its expected owner;
  - nothing in `foundation`, `palimpath`, `palimpath_ops` or `ops` is owned by `postgres`, except `foundation_signin`;
  - after `set role palimpath_deploy; set role palimpath_owner`, `select count(*) from foundation.members` is refused, `create table palimpath.t(a int)` works, and a throwaway function made there can't be run by `anon` (the defaults hold).

- [ ] **Step 6: Run, watch pass.** `npm test`, `npm run test:scratch`.

- [ ] **Step 7: Commit** — `"db:roles: roles, sign-in chokepoints, ledgers, start-locked defaults, handover and undo; rehearsed on scratch"`

---

### Task 5: Checks — ownership, roles, bridges, defaults, hook grant

**Files:**
- Create: `src/checks/migration-safety.ts`
- Modify: `src/checks/index.ts`
- Test: `scripts/test-scratch.ts` (extend; includes sabotage)

**Interfaces:**
- Consumes: `OwnershipMap`, `OWNERS` (Task 4).
- Produces: `export async function checkMigrationSafety(db: pg.Client, map: OwnershipMap): Promise<CheckResult>`, read-only, positive counts. Its lines:
  - owners as mapped;
  - each `_owner`: no login, no bypassrls, no superuser, no createrole;
  - each `_deploy`: login, no rights of its own, member of exactly its owner;
  - bridges exactly as listed (any extra grant on a foundation object to an app owner → red);
  - the defaults hold;
  - the hook's grant to `supabase_auth_admin` is still there;
  - `foundation_signin` is owned by `postgres` and executable only by `foundation_owner`;
  - each ledger has `fingerprint` and `applied_by`.

- [ ] **Step 1: Write the scratch test first**: after setup + handover (rolled back), `checkMigrationSafety` → ok. Sabotage, one at a time inside savepoints: give `palimpath_owner` bypassrls · grant `select on foundation.members` to `vehiclecomparo_owner` · hand one VehicleComparo function back to `postgres` · `grant execute on foundation_signin.my_verified_email() to authenticated` → each turns exactly its line red.
- [ ] **Step 2: Run, watch fail** (the module doesn't exist).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, watch pass** (and every sabotage caught).
- [ ] **Step 5: Commit** — `"Check: migration safety (owners, roles, bridges, defaults, hook grant), every line sabotaged"`

---

### Task 6: The before-and-after behaviour snapshot

**Files:**
- Create: `src/checks/snapshot.ts`
- Modify: `src/checks/index.ts`
- Test: `scripts/test-scratch.ts` (extend)

**Interfaces:**
- Produces:
  ```ts
  export interface Probe { name: string; visitor: 'owner' | 'admin' | 'member' | 'stranger' | 'anon' | 'server'; sql: string | string[] } // run inside a savepoint, rolled back
  export const FOUNDATION_PROBES: Probe[];
  export async function snapshot(db: pg.Client, probes: Probe[], people: SnapshotPeople): Promise<Record<string, unknown>>;  // name → rows or { error: code }
  export function snapshotDiff(before: Record<string, unknown>, after: Record<string, unknown>): string[];   // [] when identical
  export interface SnapshotPeople { owner: string; admin: string; member: string; stranger: string }  // made-up emails, added with addMadeUpSignIn
  ```
  `FOUNDATION_PROBES` must cover:
  - **every** `security definer` function in `foundation` and the foundation's public names, each as each visitor;
  - the write effects, each rolled back: a guest added (the stamp), a member changing another (the guard), a second owner (exactly-one-owner), ownership handed over, someone leaving (their sign-in records and logins gone, and no one else's), the gamer name rules.

- [ ] **Step 1: Write the scratch test first**: snapshot before the handover → handover → snapshot after → `snapshotDiff` is `[]`. Also a coverage line: every definer function found in `pg_proc` for those schemas is named by at least one probe. Sabotage: make `foundation_owner` the owner of `current_email` *without* 0006 (the direct `auth.identities` read) → the diff is non-empty and names the probes that changed. This is the anti-goal, caught.
- [ ] **Step 2: Run, watch fail.**
- [ ] **Step 3: Implement.** Answers are compared as canonical JSON. Error answers are compared by SQLSTATE code, not message.
- [ ] **Step 4: Run, watch pass.**
- [ ] **Step 5: Commit** — `"Snapshot: identical answers and effects before and after the handover, every definer function covered"`

---

### Task 7: Never forgotten — the sunset register, its drift check, the Supabase-only guard

**Files:**
- Create: `docs/sunset-register.md`
- Create: `src/checks/sunset.ts`; modify `src/checks/index.ts`
- Modify: `src/db/roles.ts` (`onSupabaseProblem`), `src/db/cli.ts` and `src/db/roles-cli.ts` (call it first), and the tagged files
- Test: `test/sunset.test.ts`, `scripts/test-scratch.ts`

**Interfaces:**
- Produces:
  - `export function checkSunsetRegister(root: string, registerPath = 'docs/sunset-register.md'): CheckResult`. Every `SUNSET(<cond>)` tag found in `src/`, `db/` and `scripts/` has a register entry for `<cond>` naming that file. Every register entry names at least one file that still holds its tag. At least one tag exists (positive count).
  - `onSupabaseProblem(db)` returns `null` only when schema `auth`, table `auth.identities` and role `supabase_auth_admin` all exist. Otherwise it returns: *"This database isn't Supabase. Before going on, read docs/sunset-register.md, condition leaving-supabase: every entry there was built for Supabase and must be re-addressed."*

- [ ] **Step 1: Inventory first** (read-only, recorded in the register): grep the foundation and both apps for Supabase-specific pieces:
  - `auth.`, `authenticated`, `anon`, `service_role`;
  - `request.jwt.claims`, `supabase_auth_admin`, `hook_before_user_created`;
  - the pooler's `<role>.<project>` naming, and `supabase-ca.crt`.

  Tag each spot in the **foundation** with `SUNSET(leaving-supabase)`. Write one register entry per piece: why it exists, and the undo steps in order. App-side spots are listed by file in the entry, not tagged (the apps keep their own registers). The client factories are named once as the one door.
- [ ] **Step 2: Write the failing tests** (`test/sunset.test.ts`, on temp folders): a tag with no entry → red naming it; an entry whose files hold no tag → red; neither tags nor entries → red (positive count); the real repo → green. Scratch: `onSupabaseProblem(scratch)` → `null`. A stubbed client whose catalog query returns no `auth` → the message.
- [ ] **Step 3: Run, watch fail.**
- [ ] **Step 4: Implement**; call `onSupabaseProblem` first in `cli.ts` (`db:foundation`) and `roles-cli.ts`; add `checkSunsetRegister` to `release-check.ts`.
- [ ] **Step 5: Run, watch pass; sabotage** (remove one tag → red; restore).
- [ ] **Step 6: Commit** — `"Sunset register: everything that exists because we're on Supabase, a drift check, and installers that refuse anywhere else"`

---

### Task 8: Foundation release candidate 0.6.0 (not tagged or pushed in this plan)

**Files:**
- Modify: `package.json` (version 0.6.0), `CHANGELOG.md`, `README.md`, `docs/database.md` (the phrasebook), `src/db/cli.ts` (logs in as `foundation_deploy` from `FOUNDATION_MIGRATE_DATABASE_URL` once the ledger has fingerprints; master otherwise, for live steps L1–L2 only), `scripts/release-check.ts`, the secret scanner (S6) patterns for the two new variable names

- [ ] **Step 1:** CHANGELOG entry in the five-heading format (Identity · Access · Classification · Security · Compliance · Upgrading). Upgrading names the live steps L1–L4 and says 0.6.0 works with an app still on 0.5.1 until step L4.
- [ ] **Step 2:** `docs/database.md` gains the live phrasebook (design §8): each step's exact command, one line on what it does, what to look for, and its undo.
- [ ] **Step 3:** Run `npm test`, `npm run typecheck`, `npm run test:scratch`, `npm run release:check` → all green; paste the tails into the commit message.
- [ ] **Step 4: Commit** — `"0.6.0 release candidate: migration safety"`

---

### Task 9: VehicleComparo — `stamp_author` asks "who am I", the shared runner, the gate

**Repo:** `~/tetsuapps/VehicleComparo`, branch `migration-safety`. Installs the foundation from the local `migration-safety` branch for rehearsal only (`npm install ../tekkster-foundation`, never committed); `package.json` keeps the `#v0.5.1` pin until the live step.

**Files:**
- Create: `supabase/migrations/0019_stamp_author_asks_the_foundation.sql`
- Create: `scripts/migration-policy.ts` (`{ own: ['ops'], ownsPublic: true, reads: ['foundation'] }` plus `beforeTheGate` from the manifest)
- Create: `supabase/before-the-gate.json` (0001–0018 with sha256)
- Modify: `scripts/migrate.ts` (calls `appMigrateCli({ dir, policy, owner: 'vehiclecomparo', ledger: 'ops.applied_migrations' })`); delete `scripts/migrate-plan.ts` and its test (moved into the foundation, Task 2)
- Modify: `scripts/preflight.ts` (a gate check: `fence(DIR, policy)` with failures as lines; a `checkMigrationSafety` line; VehicleComparo's write probes added to the snapshot)
- Modify: `scripts/rehearse.ts` (the new live order, below)

- [ ] **Step 1: Write the failing check first.** In preflight's database checks (rolled back), as a signed-in member: insert a vehicle → its `created_by` is the member's ID. Then, with `stamp_author` owned by `vehiclecomparo_owner` (rehearsal only), the same insert stamps the same ID. Run `npm run rehearse` → ❌ on the second line (today's `stamp_author` reads the guest list and gets null).
- [ ] **Step 2: Write 0019.** `me uuid := (select m.id from foundation.my_member() m);`, the rest byte-identical. Comment: why (design §5.3).
- [ ] **Step 3:** The rehearsal's live order becomes the existing `LIVE_ORDER` plus, in this order:
  - `0019`;
  - `roles-setup` (Task 4 `setupSql`, plus `chokepoints.sql`);
  - `foundation-0006`;
  - `snapshot-before`;
  - `handover`;
  - `snapshot-after` (diff must be `[]`);
  - `checkMigrationSafety`;
  - then `dbChecks` and `runDbSabotage` as today.
- [ ] **Step 4: Run** `npm run rehearse` → every check ✅, every attack caught (expect the current 49 plus the new ones). Run `npm run preflight` against live (read-only + rolled back) → PASS; the gate line names 18 "before the gate" and 1 judged (0019).
- [ ] **Step 5: Sabotage:** put `select 1 from foundation.members` back into 0019's `stamp_author` → the rehearsal's snapshot diff goes red. Restore.
- [ ] **Step 6: Commit** — `"0019: stamp_author asks the foundation who you are; the foundation's runner and gate; the rehearsal covers the handover"`

---

### Task 10: Palimpath — the shared runner and gate

**Repo:** `~/tetsuapps/MapsInteractiveFun`, branch `migration-safety`, the local foundation install as in Task 9.

**Files:**
- Create: `scripts/migration-policy.ts` (`{ own: ['palimpath', 'palimpath_ops'], reads: ['foundation'] }` plus the manifest), `supabase/before-the-gate.json` (0001, 0002)
- Modify: `scripts/migrate.ts` (`appMigrateCli({ …, owner: 'palimpath', ledger: 'palimpath_ops.applied_migrations' })`)
- Modify: `scripts/db-checks.ts` (delete `schemaFence`), `scripts/preflight.ts:1705` (the foundation gate with Palimpath's policy; a `checkMigrationSafety` line)

- [ ] **Step 1: Write the failing check first:** a preflight line "the gate refuses the 9 Dec review's seven attacks for Palimpath's policy" (temp folder) → red with today's `schemaFence` (six of seven pass).
- [ ] **Step 2: Swap in the foundation's gate.** Run `npm run preflight` → the gate lines are green, and the line names 2 files "before the gate".
- [ ] **Step 3: Sabotage:** drop `reads: ['foundation']` from the policy → the gate refuses nothing new, but a test migration referencing `foundation.members` turns red. Restore.
- [ ] **Step 4: Commit** — `"The foundation's gate and runner replace Palimpath's own (the 9 Dec P1)"`

---

### Task 11: The full scratch rehearsal, the login proof, the phrasebook

**Files:**
- Create: `tekkster-foundation/scripts/login-proof.ts`. On **scratch only**: commit throwaway roles `proof_owner`/`proof_deploy` (random password, never stored), log in as `proof_deploy` through the pooler, run the attack list from the design §4 (master, run-time SQL, session authorization, other schemas, guest list, sign-in records, roles, schemas, extensions), then drop everything in `finally` and print "N proof roles left" (expect 0).
- Modify: `MapsInteractiveFun/docs/` → nothing. The phrasebook lives in the foundation's `docs/database.md` (Task 8).

- [ ] **Step 1:** `npm run test:scratch` (foundation) → all ✅. `npm run rehearse` (VehicleComparo) → all ✅. `npx tsx scripts/login-proof.ts` → every attack refused, "0 proof roles left".
- [ ] **Step 2:** Both apps' full `npm run preflight` against live (read-only + rolled back) → PASS, CPU cool for Palimpath's speed check.
- [ ] **Step 3: Final whole-branch review** across the three repos by a fresh reviewer on the most capable model. Brief: the design, this plan, the Review Focus list, and the ledger's rulings.
- [ ] **Step 4:** Stop. Report to the owner: what's ready, the rulings, the deferred minors, and the live phrasebook (L1–L4). **Every live step, push and tag waits for the owner's explicit "go".**
