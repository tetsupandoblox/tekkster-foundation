# Sunset register

This file lists every piece of the foundation that exists only because the database lives on Supabase, or only because it lives there on the free plan. Each one is a workaround, a name, or a bridge that a different database would not need, or would need differently.

**Why it exists.** A workaround that nobody wrote down gets forgotten, and the day the database moves it quietly breaks something. So each piece is tagged in the code with a comment of the form `SUNSET(<condition>)`, and listed here with the steps to undo it. A check (`src/checks/sunset.ts`, run by `npm run release:check`) goes red if a tag has no entry here, or if an entry names a file that no longer holds its tag. The installers (`db:foundation`, `db:roles`) also refuse to run on a database that is not Supabase, and point here.

**How to read it.** Two conditions today: `leaving-supabase` and, at the end, `supabase-paid` (the free plan's one workaround). Each entry has what it is, why it exists, the undo steps in order, the foundation files that hold its tag, and where the apps keep their own copy of the same dependency. The apps keep their own registers: the app-side files listed here are for finding them, and nothing in an app is tagged by the foundation. Ostiarch is the exception, because it lives in this repository: tags in `ostiarch/app/` and `ostiarch/lib/` are read by the check too.

**Not in this file:** project addresses, project references, hostnames, emails and passwords. The pooler's login naming is written as `<role>.<project-ref>`, literally.

**When you add a workaround for Supabase:** put the tag beside it, add or extend an entry here, and run `npm run release:check`.

## Condition: leaving-supabase

Moving to a database we control fully (self-hosted Postgres, or another host). Read every entry before the move. The order below is the order to undo them in, with entry 8 last: it is the guard that stops the installers, and it should stop them until the others are done. Entry 9 was added later (10 Dec 2026): undo it before entry 8, like the others. Entry 10 was added the same way (11 Dec 2026), and is also undone before entry 8.

### 1. The Supabase client factories (the one door)

**What it is.** The app talks to Supabase's sign-in and API through the client factories in this package: `createServerSupabase` (as the signed-in person, through their cookie), `createBrowserSupabase` (in the web page), `proxySession` (one fresh client per request in the proxy) and `memberFor`, which reads the signed-in person from Supabase Auth's claims.

**Why it exists.** Sign-in, the session cookie and the API's row rules are all Supabase's. These four functions are the only places the foundation names Supabase's client library, so a replacement has one door to swap. Two small things stand beside the door: the install check that forbids an app from importing Supabase's library itself (`src/checks/install.ts`), and the shared cookie's name, which starts with Supabase's `sb-` prefix (`src/cookie.ts`).

**Undo, in order.**
1. Pick the replacement sign-in system and write the same four functions against it. Keep the return shapes (`MemberLookup`, a client with `.from()` and `.rpc()`-style calls, or an agreed wrapper).
2. Keep the shared cookie settings (`src/cookie.ts`: the domain, the lifetime, the flags), but rename the cookie: its `sb-` prefix is Supabase's, and the library finds the session by that name. Renaming signs everyone out once. Update the install check (`src/checks/install.ts`) to ban the new library's direct import instead of `@supabase/ssr`.
3. Replace `memberFor`'s claims read with the new system's "who is signed in, and what is their verified email".
4. Change each app's own calls (listed below) to go through the new factories.
5. Re-run the apps' sign-in checks (sign in, sign out, a stranger refused).

**Foundation files:** `src/supabase/server.ts`, `src/supabase/browser.ts`, `src/proxy.ts`, `src/member.ts`, `src/checks/install.ts`, `src/cookie.ts`

**App-side files (untagged; each app keeps its own register).**
- VehicleComparo: `lib/current-member.ts`, `lib/people.ts`, `lib/supabase/admin.ts`, `app/auth/actions.ts`, `app/auth/callback/route.ts`, `app/login/LoginButton.tsx`, `app/vehicles/page.tsx`, `app/vehicles/new/actions.ts`, `app/admin/actions.ts`, `app/admin/page.tsx`, `app/api/keepalive/route.ts`, `proxy.ts`; the admin client's callers: `app/api/fill/route.ts`, `lib/ai/spend.ts`, `lib/library/fill-jobs.ts`
- Palimpath: `lib/current-member.ts`, `app/auth/actions.ts`, `app/auth/callback/route.ts`, `app/auth/signout/route.ts`, `app/login/LoginButton.tsx`, `proxy.ts`
- Ostiarch (this repository's `ostiarch/` folder, not in the npm package): `lib/ostiarch.ts`, `app/login/LoginButton.tsx`, `app/auth/callback/route.ts`, `app/auth/signout/route.ts`, `app/account/actions.ts`, `app/not-invited/page.tsx`, `components/SiteHeader.tsx`, `proxy.ts`, `app/api/keepalive/route.ts` (or remove it: condition `supabase-paid`)

### 2. The pinned Supabase database certificate

**What it is.** Every database connection checks the server's certificate against `db/supabase-ca.crt`, Supabase's own root certificate (valid to 2031-04-26).

**Why it exists.** Supabase signs database certificates with its own root, not with a public one, so the connection can only be verified with this file.

**Undo, in order.**
1. Decide how the new database proves itself (a public certificate, or your own root).
2. Replace the file, or switch the connection to the system's trusted roots, in `connectTo`.
3. Delete `db/supabase-ca.crt` and the references to it, and the 2031 expiry note.
4. Change each app's own database script the same way (listed below).

**Foundation files:** `src/db/connect.ts`, `src/db/index.ts`

**Also (cannot carry a tag): the certificate file itself,** `db/supabase-ca.crt`.

**App-side files.** VehicleComparo: `scripts/db.ts`. Palimpath: `scripts/db.ts`.

### 3. The pooler's `<role>.<project-ref>` login naming, and the project ref

**What it is.** Supabase's connection pooler expects the login name as `<role>.<project-ref>` (for example a deploy login becomes its role name, a dot, then the project's reference). A direct connection uses the bare role. Three places depend on it: the runner refuses the master login in either spelling, `db:roles new-password` builds a deploy login's address by swapping the user and keeping the suffix, and the scratch guard reads the project reference out of Supabase's address spellings to be sure scratch is not live.

Two habits of the pooler come with it, both seen on scratch (10 Dec 2026) and handled in the login proof (`scripts/login-proof.ts`):
- **It refuses the first login after a password change**, then refreshes its copy of the password: a second try about 15 seconds later succeeds. The same is expected after `db:roles new-password` on live.
- **It keeps a login's server connections open after the client leaves**, and hands them to the next client with the same user name, even after that role was dropped and made again. The proof ends its own login's connections before dropping its throwaway roles.

**Why it exists.** One pooler serves many projects, so it needs the project in the login name. A database we control has plain role names.

**Undo, in order.**
1. In `deployAddressProblem`, drop the dotted-suffix handling: the user is the role.
2. In `deployAddress` (`src/db/roles.ts`: db:roles new-password and the login proof), stop copying a suffix.
3. Replace `projectRefOf` with whatever tells two databases apart on the new host, or remove the same-project checks in `liveTargetProblem` and `scratchProjectProblem` if only one database exists.
4. Update the tests that use dotted logins.
5. In the login proof, drop the login retry and the ending of pooled connections if the new host has no such pooler.

**Foundation files:** `src/db/run.ts`, `src/db/roles.ts`, `src/db/scratch.ts`, `scripts/login-proof.ts`

**App-side files.** VehicleComparo: `scripts/migrate.ts`. Palimpath: `scripts/migrate.ts`. Their environment files name the pooler addresses; those are private and never listed here.

### 4. Supabase's master role is named `postgres`

**What it is.** The master login that runs `db:roles` and owns the sign-in chokepoints is the role called `postgres`. The name is hard-coded in:
- the sign-in chokepoints file (the check that `foundation_signin` is owned by `postgres`);
- the handover and undo (`grant <owner>_owner to postgres`, and "back to `postgres`");
- the bridge list (`postgres` may read the guest list, for the chokepoints);
- the migration-safety check (which grants to `postgres` it expects);
- the fence's list of master-owned schemas (`foundation_signin`), and its reserved schemas no app may own or read, which name Supabase's own schemas (`auth`, `storage`, `realtime`, `vault`, … ; final review M5);
- the migration-safety check's "nothing in public outside the map is master's" line;
- the runner's refusal of a master login.

**Why it exists.** On Supabase the master is not a true superuser and is always called `postgres`. On another host the owner of the database may have another name, and may be a real superuser, which changes what it can do without a bridge.

**Undo, in order.**
1. Introduce one named constant for the master role, and replace the hard-coded name in each place above.
2. Decide whether the new master is a superuser. If so, the bridges for master can go. (The chokepoint re-check that depends on this is entry 5, which comes next in the order.)
3. Re-run the migration-safety check and the scratch rehearsal (`npm run test:scratch`) against a copy of the new database.
4. Re-take the before-and-after snapshot (src/checks/snapshot.ts) to prove identical answers.

**Foundation files:** `src/db/bridges.ts`, `src/db/roles.ts`, `src/db/fence.ts`, `src/db/run.ts`, `src/checks/migration-safety.ts`, `db/signin/chokepoints.sql`

### 5. The two sign-in chokepoints, and everything they stand on

**What it is.** Supabase's sign-in tables (`auth.users`, `auth.identities`) have row rules switched on, and master may delete from them but may not pass that right on. So the two things the foundation does with them stay with master, in a master-owned schema `foundation_signin`: reading your own verified address (`my_verified_email`), and forgetting a leaver's sign-in records (`forget_sign_in_records`). Several things hang off that:
- **Master's bypass of row rules.** `forget_sign_in_records` re-checks the guest list itself, and relies on master skipping the guest list's row rules (Supabase gives `postgres` the `bypassrls` power). Tagged beside the handover's bridge in `src/db/roles.ts` and in the chokepoints file.
- **The explicit bridge, not `pg_read_all_data`.** On Supabase, master is a member of `pg_read_all_data`, which would let it read everything. The foundation deliberately does not rely on it: after the handover, `foundation_owner` grants master exactly `usage` on schema `foundation` and `select` on the guest list, by name. Reason: on another host that membership is absent, and a hidden dependency on it would break the day we move. For the same reason, db:roles finds the migration ledgers through the catalog instead of naming them as master.
- **The "who is asking" check.** `checkAuthStaysInFoundation` (`src/checks/auth-boundary.ts`) and the gate's rule 17 (`src/db/fence.ts`) refuse any app file that names the `auth` schema or reads `request.jwt.claims`. On another sign-in system, the names they look for change with it (entry 6 holds the claims).
- **Setup's comparison.** `db:roles setup` compares the two live functions with the chokepoints file before it writes (`src/db/sign-in-functions.ts`, rehearsed in `scripts/scratch-sign-in.ts`), and stops if one differs.
- **Made-up sign-ins for tests.** The snapshot (`scripts/scratch-snapshot.ts`) and the scratch tests (`scripts/test-scratch.ts`) insert made-up rows into `auth.users` and `auth.identities`, and read and delete them to prove leaving works. The isolation check (`scripts/scratch-isolation.ts`) commits one made-up row into `auth.users` from a second connection, standing in for a visitor, and deletes it again.
- **The migrations' own use of those tables.** Applied foundation migrations 0001, 0003 and 0005 read or delete from them; 0006 creates the chokepoints' callers. Their bytes are fingerprinted and cannot be edited, so they carry no tag (0006 already did, before it was applied).

**Why it exists.** Supabase's design: managed sign-in tables that master can touch only through its own limited rights.

**Undo, in order.**
1. Confirm what the new database's sign-in tables look like. If sign-in moves to another system, this whole entry becomes "where do verified emails and sign-in records live", and the two functions are rewritten against that.
2. If the owner role can now read and delete the sign-in records directly, fold the two chokepoint functions back into ordinary `foundation` functions owned by `foundation_owner`. Do that in a new migration; never edit an applied one.
3. Remove the schema `foundation_signin`, its two functions, and their grants (`db:roles undo` removes the bridge; the schema is dropped by hand, as master). Remove `src/db/sign-in-functions.ts` and setup's comparison with it.
4. Remove the master bridge on the guest list (`grant usage / select ... to postgres`) and the matching expectations in the bridge list and the migration-safety check.
5. Update the test helper that makes made-up sign-ins (`addMadeUpSignIn`) to the new tables.
6. Re-run the snapshot before and after, and the scratch tests.

**Foundation files:** `db/signin/chokepoints.sql`, `db/migrations/0006_signin_chokepoints_and_bridges.sql`, `src/db/roles.ts`, `src/db/sign-in-functions.ts`, `scripts/scratch-sign-in.ts`, `scripts/scratch-phase1.ts`, `src/db/scratch.ts`, `scripts/scratch-snapshot.ts`, `scripts/test-scratch.ts`, `scripts/scratch-isolation.ts`, `src/checks/auth-boundary.ts`

**The tag inside migration 0006 can never be removed.** Migration 0006 is applied, and its bytes are fingerprinted, so editing it (even a comment) would be refused. Its tag stays for good, and so does its place in the line above. When you undo this entry, leave 0006 and its tag alone: add a new migration that replaces what 0006 made, and leave the register check to keep seeing the old tag (see entry 8, step 3).

**Untagged applied migrations that use the sign-in tables (do not edit):** `db/migrations/0001_identity.sql`, `db/migrations/0003_former_guests.sql`, `db/migrations/0005_member_id_fixed_precise_leaving.sql`.

**App-side files.** VehicleComparo: `supabase/migrations/0006_hardening.sql`, `0007_review2.sql`, `0014_identity_google_or_microsoft.sql`, `scripts/preflight.ts`. Palimpath: `supabase/migrations/0001_palimpath_members.sql`, `scripts/db-checks.ts`.

### 6. Supabase's API roles (`anon`, `authenticated`, `service_role`) and the claims

**What it is.** Supabase's API runs each request as one of three database roles: signed-out visitors (`anon`), signed-in people (`authenticated`) and the server's secret key (`service_role`). It tells the database who is signed in by setting `request.jwt.claims`. The foundation's grants, revokes, row rules and tests are written in terms of those roles and that setting. The foundation's own ledger revokes name `anon` and `authenticated`, and the checks and the snapshot pretend to be each role by setting the claims. A made-up signed-in visitor's claims are built in one place (`src/db/claims.ts`), with `amr`, Supabase's list of how the session began. `my_verified_email` (entry 5) reads that list through `auth.jwt()`: only a session that began with a provider sign-in is recognised.

**Why it exists.** It is how Supabase's API (PostgREST) identifies callers to Postgres.

**Undo, in order.**
1. Decide what the new API layer's roles and "who am I" mechanism are (it may be the same three names, or one app role plus a session setting).
2. Replace `current_email()` and any function reading the claims with the new mechanism, in a new migration. The new sign-in system must also say how a session began, or `my_verified_email` needs another way to know.
3. Replace the role names in the grants and revokes, also in new migrations (applied ones are not edited).
4. Update `claimsFor` in `src/db/claims.ts`, the visitors in `src/checks/database.ts` and `src/checks/snapshot.ts`, the roles in the migration-safety check, and the three rehearsal scripts (`scripts/scratch-roles.ts`, `scripts/scratch-snapshot.ts`, `scripts/test-scratch.ts`), which name the roles and set the claims.
5. Re-run the snapshot and scratch tests.

**Foundation files:** `src/db/migrate.ts`, `src/db/claims.ts`, `db/signin/chokepoints.sql`, `scripts/scratch-sign-in.ts`, `db/migrations/0007_apps_roles_capabilities.sql`, `db/migrations/0008_change_path_and_log.sql`, `db/migrations/0009_ostiarch_reads.sql`, `db/migrations/0010_app_addresses.sql`, `db/migrations/0011_leave_and_requests.sql`, `db/migrations/0012_close_the_doors.sql`, `db/migrations/0014_new_accounts_from_google.sql`, `src/checks/migration-safety.ts`, `src/checks/snapshot.ts`, `src/checks/database.ts`, `scripts/scratch-roles.ts`, `scripts/scratch-snapshot.ts`, `scripts/test-scratch.ts`, `scripts/scratch-change0008.ts`, `scripts/scratch-reads0009.ts`, `scripts/scratch-addresses0010.ts`, `scripts/scratch-requests0011.ts`, `scripts/scratch-security0012.ts`, `scripts/scratch-closing.ts`, `scripts/scratch-guestlist11b.ts`, `scripts/scratch-phase1.ts`, `scripts/scratch-defaults.ts`, `src/checks/auth-boundary.ts`

**Untagged applied migrations that name these roles (do not edit):** `db/migrations/0001_identity.sql` to `0005_member_id_fixed_precise_leaving.sql`.

**App-side files.** VehicleComparo: `supabase/migrations/0002_access.sql` to `0018_drop_email_stamps.sql` (most of them), `scripts/migrate.ts`, `scripts/preflight.ts`. Palimpath: `supabase/migrations/0001_palimpath_members.sql`, `scripts/db-checks.ts`, `scripts/migrate.ts`, `scripts/preflight.ts`.

### 7. The sign-up hook and `supabase_auth_admin`

**What it is.** Supabase's sign-in service runs as the role `supabase_auth_admin`, and calls the foundation's `hook_before_user_created` before it creates a new sign-in, so a stranger can be refused. Since 0014 it lets in only a listed address that comes with a provider that counts, read from the event's `app_metadata.provider`. The foundation grants that role what it needs (the schema, the guest list's read, the function's execute). Two checks read those grants. A third piece is a workaround: the snapshot cannot become `supabase_auth_admin` (master may not impersonate it on Supabase), so it runs the hook **as the guest list's owner role** instead. That tests the function's behaviour and the grant (read from the catalog), but not a real call by the service.

**Why it exists.** It is Supabase's "hook" mechanism, and its service-account name.

**Undo, in order.**
1. Find the new system's equivalent: a pre-sign-up check, a database trigger on its user table, or an application-side check.
2. Rewrite `hook_before_user_created` as that check, in a new migration, and remove the grants to `supabase_auth_admin`.
3. Remove the hook probes in the migration-safety check, the identity check, the snapshot, and the two rehearsal scripts' sabotages that revoke the hook's grant (`scripts/scratch-roles.ts`, `scripts/scratch-snapshot.ts`).
4. If the new system lets master impersonate the caller, make the snapshot run the hook as that caller, so a real call is tested.
5. Remove `public.hook_before_user_created`, the compatibility wrapper, once no app points at it.

**Foundation files:** `db/migrations/0014_new_accounts_from_google.sql`, `src/checks/migration-safety.ts`, `src/checks/snapshot.ts`, `src/checks/database.ts`, `scripts/scratch-roles.ts`, `scripts/scratch-snapshot.ts`, `scripts/scratch-sign-in.ts`, `scripts/scratch-phase1.ts`

**Untagged applied migrations (do not edit):** `db/migrations/0001_identity.sql` (the hook and its grants).

**App-side files.** VehicleComparo: `supabase/migrations/0003_signup_hook.sql`, `scripts/preflight.ts`. Palimpath: `scripts/db-checks.ts`.

### 8. The guard: installers refuse any database that isn't Supabase

**What it is.** `db:foundation` and `db:roles` first ask the database one read-only question: do the `auth` schema, `auth.identities` and the role `supabase_auth_admin` all exist? If not, they stop and point here.

**Why it exists.** It is the "never forgotten" backstop. A move to another database cannot go through the installers without somebody first reading this register.

**Undo, in order (last).**
1. Work through entries 1 to 7, 9 and 10 for the new database.
2. Replace `onSupabaseProblem` with the check for the new platform (or remove it), and its tests.
3. Take the tags off the pieces you have re-addressed, except the one inside migration 0006, which can never be removed (see entry 5). The register check will then tell you which entries are finished; entry 5 will keep naming 0006 on purpose.
4. When only the 0006 tag remains, delete the condition's other entries from the register, keep a one-line entry for 0006 so the check stays green, and note there that it is a permanent record.

**Foundation files:** `src/db/roles.ts`, `src/db/cli.ts`

### 9. The extensions line: Supabase let any login change its privileged extensions (10 Dec 2026)

**What it is.** The migration-safety check's first line: the database's extensions (name, schema, owner, version) are the recorded ones. For the live database the record is `db/extensions.json`, refreshed by `npm run db:extensions` after a deliberate change. For scratch it is what that database had when the run opened it (`openScratch` remembers it). The login proof leans on the same line: on 10 December 2026 seven of its extension attacks were caught by it, because the database did not refuse them. Each must still be refused, or caught.

**Why it exists.** On 10 December 2026 the login proof found, on scratch, that Supabase's `supautils` add-on carried out `create`, `alter` and `drop extension` for its "privileged" extensions as its own superuser, for any login. So a stolen deploy password could add, move or drop one, and the database did not refuse. No database-side lever existed on hosted Supabase: an event trigger on those statements never fires (`supautils` skips it), and its settings can't be changed by a customer. The gate refuses it in migrations (rules 7 and 14–16 of `src/db/fence.ts`); this line catches it made any other way, on the next preflight. **Since then Supabase has changed this, on scratch at least** (login proof, 22 Dec 2026): `supautils` now has a `privileged_role`, no deploy login is in it, and all eight extension attacks are refused by the database. A login can still add an add-on that needs no superuser (`pgtap`, `pgjwt`, `pg_partman`) to its own schema, not to `public`. Live's setting hasn't been read, so the line stays.

**Undo, in order.**
1. On the new database, confirm a deploy login can't create, alter or drop an extension: run the login proof there. Its seven extension attacks should then be refused by the database.
2. Remove `caughtBy` from those seven attacks in `scripts/login-proof.ts`, so a refusal is required again.
3. Decide whether the extensions line stays, as a cheap tripwire, or goes. If it stays, refresh `db/extensions.json` from the new database (`npm run db:extensions`) and take the tag off. If it goes, remove it from `src/checks/migration-safety.ts`, delete `src/checks/extensions.ts`, `db/extensions.json`, `scripts/record-extensions.ts` and the `db:extensions` script, and the remembering in `openScratch`.
4. Keep the gate's rules 14–16 either way: they are not Supabase-specific.

**Foundation files:** `src/checks/extensions.ts`

**App-side files.** None: both apps get the line through the foundation's `checkMigrationSafety`.

### 10. The `declare` check reads `session_user` (a judgment, not yet proven on live)

**What it is.** `foundation.apply_declare` (migration 0008, the function behind `declare()`) lets only an app's own database owner declare that app's roles and capabilities. It asks Postgres whether the login the connection was made with (`session_user`) is a member of `<app>_owner`.

**Why it exists.** Who may declare is decided by the database login, not by anything an app sends. Judged on 11 Dec 2026: probably not a Supabase workaround. `session_user` is the login name a connection was made with, and every database has one. The doubt: Supabase's pooler takes a `<role>.<project-ref>` login name (entry 3), and we have not yet proven on the live pooler what `session_user` reads as, so this entry stays until that is checked. If `declare` refuses an app's own owner on a new host, or on live, look here first.

**Undo, in order.**
1. Run a deploy login's `declare` on the new database, through its connection, and confirm the app's own owner is allowed.
2. If the new host reports `session_user` in a form other than the bare role name, compare with the bare role name instead, in `foundation.apply_declare` (a new migration; never edit an applied one).
3. Remove the tag and this entry together once step 1 has been seen to pass.

**Foundation files:** `db/migrations/0008_change_path_and_log.sql`

**App-side files.** None: apps reach `declare()` through the shared runner.

## Condition: supabase-paid

The shared Supabase project moves to a paid plan. A free project pauses after about a week without use; a paid one doesn't. If the database leaves Supabase first, this goes then too.

### 1. The daily keep-awake job

**What it is.** Once a day, in the hour from 15:00 UTC, Vercel calls Ostiarch's `/api/keepalive`. The route checks the password `CRON_SECRET`, then calls the database function `public.keepalive()` signed out, with the public key. The door lets that one exact address through without a sign-in, because the route guards itself.

**Why it exists.** Nobody may use the apps for a week, and the free project would then pause, for every app at once. VehicleComparo ran this job until 0.8.2; Ostiarch runs it from then on, so the shared database doesn't depend on one app for it.

**Who owns the database half.** `public.keepalive()` and its receipt table `ops.keepalive_receipt` belong to VehicleComparo: its migrations `0005_keepalive.sql`, `0015_keepalive_receipt.sql` and `0019_stamp_author_asks_the_foundation.sql` made them. The foundation has no migration for them and only calls the function. VehicleComparo's own register describes them, under this same condition name.

**While it stays.** Vercel's docs call cron jobs a legacy feature (from the plan review, 22 Dec 2026; not checked here). If Vercel withdraws them, something else must call the address daily until the project is paid for.

**Undo, in order.**
1. Confirm the upgrade first: the Supabase dashboard shows a paid plan for the project.
2. Delete `ostiarch/vercel.json` (it holds only this schedule). From the next deployment nothing calls the job.
3. Delete `ostiarch/app/api/keepalive/route.ts`, `ostiarch/lib/keepalive.ts` and `ostiarch/lib/keepalive.test.ts`.
4. Take `/api/keepalive` out of `EXACT_PUBLIC_PATHS` in `ostiarch/lib/door.ts`. The list is then empty: remove it, its line in the header comment, its use in `ostiarch/scripts/gate-check.ts`, and its tests.
5. Make the wording true again: the password paragraph on the privacy page, `CRON_SECRET` in `ostiarch/settings.example.txt` ("only these three" becomes two) and in the comment above `checkNoKeys` in `ostiarch/scripts/gate-check.ts`, README.md, `docs/ostiarch-design.md` §6.4 and `docs/database.md` step P5.
6. Remove `CRON_SECRET` from Ostiarch's settings in Vercel.
7. Retire the function and its receipt table in a new VehicleComparo migration; never edit an applied one. Its register has the steps.
8. Remove this entry and its condition. Three places name them, and go with them:
   - the intro of this file: "Two conditions today" becomes one;
   - `leaving-supabase`, entry 1: `app/api/keepalive/route.ts` leaves Ostiarch's list of files;
   - `test/sunset.test.ts`: the test on the real repository expects the `supabase-paid` entry, and `npm test` is red until that line goes.
9. Run `npm test`, then `npm run release:check`.

**Foundation files:** `ostiarch/app/api/keepalive/route.ts`, `ostiarch/lib/keepalive.ts`, `ostiarch/lib/door.ts`, `ostiarch/app/privacy/page.tsx`

**Also (cannot carry a tag, or not read for tags):** `ostiarch/vercel.json`, `ostiarch/settings.example.txt`, `ostiarch/scripts/gate-check.ts`.

**App-side files.** VehicleComparo: `app/api/keepalive/route.ts`, `proxy.ts`, `scripts/preflight.ts`, and the three migrations above. Its `vercel.json` held only the schedule, and went when VehicleComparo was put to rest (0.8.2).
