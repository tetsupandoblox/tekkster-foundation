# The foundation's database half — a copy-paste phrasebook

**What it is:** the foundation keeps its own tables and functions in the database, in a schema (a named area) called `foundation`. Its changes live in `db/migrations/`. Each app runs them with one command.

**Golden rules:**
- The database is **shared** by every app on it. Running the command from one app is enough.
- Within one major version, a foundation change **only adds**. An app on an older 0.x keeps working on a newer database: its code does, and its preflight checks relax where a newer foundation may have added things, but may still ask for an upgrade.
- Commands that start with `!` are typed into the Claude Code chat box, `!` included. **Commands that ask you to type `go` or show a password are the exception:** they have no `!`, and you run them in your OWN terminal window. A `!` line can't answer them: the shell Claude Code runs commands in has no keyboard input, so the question would wait forever (tried 10 Dec 2026). So `db:roles` now refuses straight away on live when it isn't in a terminal you are typing in, and that includes `echo go |`, which would answer for you.

## Rehearse first, on the scratch database

The scratch database is a free test project holding only made-up data (see [`scratch-database.md`](scratch-database.md)). An app's rehearsal builds that app's whole database there, adds the foundation's changes, runs every check, and then **undoes everything**. Nothing is ever saved on the scratch database.

```
! cd ~/tetsuapps/<app> && npm run rehearse
```

*Expected:* `REHEARSAL PASS` and `rolled back: nothing was saved on the scratch database`.

*Needs:* the scratch database's address in the app's own `.env.local`, as `SCRATCH_DATABASE_URL`. Copy the value from the foundation's `.env.local` (never paste it into a chat or a file in git). Without it the rehearsal stops at once and names the missing variable.

## Apply to the live database

```
! cd ~/tetsuapps/<app> && npm run db:foundation
```

*Expected:* `✅ applied` for each new file, then `Database foundation version: 0.x.y`.

*What this does:* applies the foundation changes this installed version contains, each one completely or not at all. It refuses to start unless the app's two addresses (`SUPABASE_DB_URL` and `NEXT_PUBLIC_SUPABASE_URL`) name the same Supabase project. Running it twice is safe, because applied changes are skipped.

Then run the app's preflight. Its "foundation database version" line turns ✅.

**Applied migrations never change.** The runner checks each applied file's fingerprint, so even a comment inside one can't be corrected in place. Corrections to those comments live in [`frozen-migration-notes.md`](frozen-migration-notes.md).

## Former guests (0.3.0)

**What it is:** when someone leaves the guest list, their row stays under the same member ID, so every "who did this" stamp still points somewhere true. Their name becomes "Former guest", their email is removed, and their sign-in record is deleted. Someone re-invited later gets a **new** member ID.

**How an app makes someone leave:** `supabase.rpc('leave_guest_list', { member: <member ID> })`. It runs with the signed-in person's own rights, so the app's own rules (who may remove whom) still decide.

**What can't happen:** a former guest can't be changed or brought back. Invite them again instead.

**Before 0003 will run:** every app's guest-list guard must compare emails with `is distinct from`, never `<>` (leaving empties the email, and `<>` with an empty side lets every rule pass). 0003 names the function and refuses until then.

## A private guest list (0.4.0)

**What it is:** an email on the guest list is seen only by the person themselves and by the people who manage the list (today the owner and admins). Everyone else learns names from `public.member_directory()`, which never shows an email.

**Who invited whom:** `added_by_member`, a member ID. The old `added_by` email is gone; the view keeps an always-empty `added_by` column until 1.0, so no app's query breaks.

**Before upgrading:** an app must not read other people's rows from `public.members` (names come from the directory). Adding, changing and removing guests are still each app's own rules.

## Migration safety (0.6.0): the live steps

**What this is:** from 0.6.0, no migration runs as the database's master account. Each app, and the foundation, gets two roles. `<name>_owner` owns the objects and cannot log in. `<name>_deploy` can log in, holds no rights of its own, and may only step into its owner. One shared gate checks every migration file before anything runs.

**Words used below:**
- **Master:** the database's all-powerful account (`postgres`). Its address is `SUPABASE_DB_URL`.
- **Role:** a named set of database rights.
- **Handover:** giving the objects to the owner roles.
- **Fingerprint:** a short code computed from a migration file's bytes. It proves the file was not edited after it was applied.
- **Ledger:** the table that lists which migration files were applied.
- **Scratch:** the free test database. Nothing is ever saved there.
- **Preflight:** an app's read-only live checks (`npm run preflight`). Nothing is saved.
- **Pin:** the foundation version an app's `package.json` asks for, such as `#v0.6.0`.

**The order at a glance:**

| Step | What happens | Where |
|---|---|---|
| 0 | Rehearse everything on scratch | the foundation, and both apps |
| S | Ship VehicleComparo's migration 0019 the old way | VehicleComparo, on `main` |
| R | Release the foundation (tag `v0.6.0`), move both app branches to it | the foundation, then both apps |
| L1 | Create the roles, the passwords and the sign-in chokepoints | either app |
| L2 | The foundation switches to the sign-in chokepoints (0006) | either app |
| L3 | Hand over ownership (it checks itself first) | VehicleComparo, naming Palimpath's folder |
| L4 | Fingerprint the ledgers, then run each app's new migrate once | each owner's own folder |

**After every step:** run both apps' preflight, then look at both live sites yourself before the next step.

**Every `db:roles` live command** (setup, new-password, handover, undo, fingerprint) asks you to type `go` first. So each is shown without a `!`, and you run it in your own terminal window. Each runs as one transaction: it completes, or leaves nothing behind. **Nothing here prints an address or a password**, except the one password line in L1. Never paste an address, a password or a project reference into the chat.

**If a `db:roles` command says `lock timeout`:** nothing was written. Something else was busy with those tables for more than 5 seconds. Wait a minute, then run the same command again.

**Which steps may fail halfway:** none leave half a job. A refused command says `nothing written` or `nothing applied`.

### 0. First, rehearse on scratch

The foundation's own rehearsal:

```
! cd ~/tetsuapps/tekkster-foundation && npm run test:scratch
```

*What this does:* on the empty scratch database, in one transaction that is always undone, builds stand-ins for both apps, then runs setup, the handover (and its refusal before 0006), the handover's own before-and-after check, undo, the fingerprints, the stepped-in runner and the attack lists.
*What to look for:* every line starts with a green tick, then `rolled back: the scratch database is unchanged` and `SCRATCH TESTS PASS`. Any red cross means stop.

Each app's rehearsal. Each one builds that app's whole database on scratch, walks every live step in order (S, L1 to L4), runs every check and every attack on the owner roles, then undoes everything. VehicleComparo's takes about 70 minutes.

```
! cd ~/tetsuapps/VehicleComparo && npm run rehearse
! cd ~/tetsuapps/MapsInteractiveFun && npm run rehearse
```

*What to look for:* in each, the line `the handover's own before-and-after check passes, as L3 runs it`, then `rolled back: nothing was saved on the scratch database` and `REHEARSAL PASS`.
*Needs:* the scratch database's address in each app's own `.env.local`, as `SCRATCH_DATABASE_URL`. Copy the value from the foundation's `.env.local`.

The login proof: a real deploy login, through the pooler, trying the attack list.

```
! cd ~/tetsuapps/tekkster-foundation && npm run login-proof
```

*What this does:* on scratch only, makes a throwaway pair of roles (`proof_owner` and `proof_deploy`) with setup's own statements, logs in as `proof_deploy` with a random password that is never shown, and tries each attack: becoming master, SQL built at run time, other schemas, the guest list, the sign-in records, roles, schemas, extensions, other roles' defaults. It also runs the real runner as that login. Then it drops everything it made. Unlike the rehearsals, it has to save the roles for a moment (a second login can't see unsaved ones). So a run that is stopped half-way leaves them behind; the next run drops them first and says so.
*What to look for:* every attack refused with its code, or (seven extension attacks) caught by the extensions line, then `✅ 0 proof roles left` and `✅ LOGIN PROOF PASS`. Why seven are only caught: on Supabase, any login can create, move and drop Supabase's own list of extensions (its `supautils` add-on does it as its superuser), and the database does not refuse it. The gate refuses it in migrations, in every spelling. A stolen deploy password typing it by hand is what the extensions line is for (next section).
*Undo for all of section 0:* none needed. Nothing was saved.

### The extensions line, and refreshing its list

**What it is:** the first line of the migration-safety check, in both apps' preflight: `the database's extensions are the recorded ones`. It compares every extension's name, schema, owner and version with a list the foundation keeps, `db/extensions.json`. It is green on live from day one; it does not wait for the live steps.

*If it goes red:* it names each extension that was added, is missing, moved, re-owned or re-versioned, and then says one of two things:
- `only new version numbers, most likely a Supabase platform update: …` → nothing was added, dropped, moved or re-owned. If nobody changed an extension, record the new list (below) and release the foundation. The line stays red until then.
- `if nobody changed an extension on purpose, stop and tell Boswell` → **stop and tell Boswell**: on Supabase a stolen deploy password can do this, and the database does not refuse it (design §5.9).

*After a deliberate extension change* (done by hand, as master), record the new list:

```
! cd ~/tetsuapps/tekkster-foundation && npm run db:extensions -- ../VehicleComparo/.env.local
```

*What this does:* reads the live database's extensions (read-only, nothing saved), using the live address in that app's `.env.local`, and writes them into the foundation's `db/extensions.json`. It prints names only, never an address.
*What to look for:* `✅ recorded <n> extensions in db/extensions.json: <what changed>`, or `✅ no change`.
*Then:* commit `db/extensions.json` and release the foundation. Each app's line turns green when it installs that release. Until then, that app's line stays red, naming the change you made.
*Undo:* `git checkout db/extensions.json` in the foundation.

On scratch the line compares with what scratch had when the run started, so rehearsals need no list.

**A note on the single commands.** `npm run db:roles -- setup --scratch` can be run alone on scratch: it only needs an empty database. The others cannot be run alone on an empty scratch database, because each scratch run is undone when it ends:
- `handover --scratch` and `undo --scratch` need the six roles, the sign-in chokepoints and every object in the ownership map to exist first (the foundation's tables, both apps' tables). Setup makes the roles and chokepoints. The foundation's migrations make the foundation's objects. The apps' own tables only exist after their migrations.
- `fingerprint <owner> --scratch` needs that owner's ledger, which setup makes, and its migration files applied.
- `new-password <role> --scratch` needs the role, which setup makes.

So these single commands are not a sequence you type. The rehearsals above do them, in order, inside one transaction they undo at the end.

### S. Ship VehicleComparo's migration 0019, the old way

**Why first:** three VehicleComparo functions read the guest list directly: `stamp_author` (fills in "created by" and "edited by"), `can_set_cap` (lets the owner set the AI spending cap) and `keepalive` (the daily job that keeps the database awake). After the handover, each is owned by `vehiclecomparo_owner`, which has no right to read the guest list. So the first would quietly stamp nothing, and the other two would stop with "permission denied". Migration 0019 changes all three to ask the foundation instead (`foundation.my_member()` and `foundation.directory()`). Each answers exactly as before (measured on scratch by the rehearsal). It ships as an ordinary release, applied by the runner `main` has today, which logs in as master.

**It is one commit** on VehicleComparo's migration-safety branch, with the message *"0019: stamp_author, can_set_cap and keepalive ask the foundation who you are"*. It changes two files: it adds the migration, and it adds one line to `scripts/rehearse.ts` (the rehearsal's own list of live steps learns that 0019 is applied the old way). No app code changes.

First, check it:

```
cd ~/tetsuapps/VehicleComparo && git checkout migration-safety && npm run step-s
```

*What this does:* asks git (nothing else) whether that commit is exactly as described: found by its message, sitting directly on top of `main`, changing exactly those two files, and holding the same 0019 as the branch's tip.
*What to look for:* four green ticks, then `STEP S IS WHAT'S EXPECTED`, and the next command with the commit's ID filled in. Anything else says `do not merge`: stop and tell Boswell.

Then run the command it printed, plus the install and the migrate. It looks like this, with its own ID in place of `<ID>`:

```
cd ~/tetsuapps/VehicleComparo && git checkout main && git merge --ff-only <ID> && npm install && npm run db:migrate
```

*What this does:* moves `main` forward by exactly that commit (it refuses if `main` has moved on), installs what `main` pins (foundation 0.5.1), then applies the one waiting migration with today's runner, as master.
*What to look for:* `✅ applied          0019_stamp_author_asks_the_foundation.sql`.

```
cd ~/tetsuapps/VehicleComparo && npm run preflight
```

*What to look for:* every line passes, and the "member stamps" lines show the owner's ID still stamped.

Then put `main` on GitHub, **with your go** (this is the one push in step S):

```
cd ~/tetsuapps/VehicleComparo && git push origin main
```

*What this does:* sends the one commit to GitHub. If Vercel builds VehicleComparo from `main` (it usually does), this starts a new deployment of the same app code: the site does not change, because the commit holds no app code. The daily keep-awake job (7 am Pacific) is the first real visitor of the new `keepalive`.
*Undo for step S:* none needed in the short term, because 0019's functions answer exactly as before. To go back, apply the previous definitions of the three functions (`stamp_author` in migration 0018, `can_set_cap` in 0008, `keepalive` in 0015).

Last, go back to the branch:

```
cd ~/tetsuapps/VehicleComparo && git checkout migration-safety && npm install
```

### R. Release the foundation, and move both app branches to it

**Why here:** L1 to L4 use commands that only foundation 0.6.0 has (`db:roles`, migration 0006). So 0.6.0 must exist as a release, and both apps' migration-safety branches must pin it, before L1.

R1. Check the release:

```
! cd ~/tetsuapps/tekkster-foundation && git checkout migration-safety && npm run release:check
```

*What to look for:* `RELEASE CHECK PASS — ready to tag v0.6.0`. (It was already green on 10 Dec 2026, including the history check: the made-up addresses in Task 2's tests use reserved test hosts, which the check knows are not personal. So no history rewrite is needed.)

R2. Merge, tag and push, **with your go**:

```
cd ~/tetsuapps/tekkster-foundation && git checkout main && git merge --ff-only migration-safety && git tag v0.6.0 && git push origin main v0.6.0
```

*What this does:* moves the foundation's `main` to the branch (it refuses if `main` has moved on), names that point `v0.6.0`, and sends both to GitHub. The foundation repository is public.
*What to look for:* the push lists `main` and `v0.6.0`.
*Undo:* a tag that was pushed is never moved. If 0.6.0 turns out wrong, the fix is 0.6.1.

R3. Move each app's branch to the release (run each line; each ends with a commit on that app's branch, not pushed):

```
cd ~/tetsuapps/VehicleComparo && git checkout migration-safety && npm install github:tetsupandoblox/tekkster-foundation#v0.6.0 && git commit -m "Foundation 0.6.0" package.json package-lock.json
cd ~/tetsuapps/MapsInteractiveFun && git checkout migration-safety && npm install github:tetsupandoblox/tekkster-foundation#v0.6.0 && git commit -m "Foundation 0.6.0" package.json package-lock.json
```

*What this does:* changes the pin to `#v0.6.0`, installs that release (replacing any development copy), and records the pin and the lockfile.
*What to look for:* `npm install` ends without an error, and git reports `2 files changed`. npm may also print warnings and a count of "vulnerabilities": those are the app's other packages, not this step (rehearsed 10 Dec 2026 in throwaway copies: VehicleComparo's two are in `cross-spawn` and `minimatch`; Palimpath's count is 0).

Then each app's preflight:

```
cd ~/tetsuapps/VehicleComparo && npm run preflight
cd ~/tetsuapps/MapsInteractiveFun && npm run preflight
```

*What to look for:* exactly ONE red line in each, the version line, and it is **supposed to be** red until L2:

`the database's foundation (0.5.1) is at least this app's (0.6.0): run npm run db:foundation`

The "foundation installed" lines are green (the pin, the installed copy and the lockfile all say 0.6.0). The migration-safety check says `not set up yet: db:roles setup has not run on this database (live step L1), so there is nothing to judge`. Any other red line means stop.

**What visitors run:** the live sites are built from each app's `main`, which still pins 0.5.1. They stay on it until each branch is merged after L4. That is fine: 0.6.0's database changes only add.

### L1. Create the roles, the passwords and the sign-in chokepoints

```
cd ~/tetsuapps/VehicleComparo && npm run db:roles -- setup
```

*What this does:* creates the six roles, the two sign-in chokepoints, the ledgers' new fingerprint columns, and each owner's "new functions start locked" defaults. Nothing changes hands yet, and nothing uses the chokepoints yet. Running it twice changes nothing.
*What to look for:* type `go` when asked, then `✅ setup: <n> statement(s), committed.`
*Undo:* nothing depends on these yet, so leaving them in place is harmless. There is no one-line undo; ask Boswell to write and rehearse a drop script if you ever need one.

Now one password per deploy login. **Run this in your OWN terminal window, not through Claude and not with a `!` in front.** The password is shown once on screen, and it must never enter a chat transcript. Passwords live on the laptop only: never on Vercel, never on GitHub.

```
cd ~/tetsuapps/VehicleComparo && npm run db:roles -- new-password vehiclecomparo_deploy
cd ~/tetsuapps/VehicleComparo && npm run db:roles -- new-password palimpath_deploy
cd ~/tetsuapps/VehicleComparo && npm run db:roles -- new-password foundation_deploy
```

*What this does:* sets a new random password on that one login, and prints one line to paste into an `.env.local`.
*What to look for:* `✅ new-password: 1 statement(s), committed.` and one line starting with the variable's name.
*Paste it:*
- `vehiclecomparo_deploy` → VehicleComparo's `.env.local`, as `MIGRATE_DATABASE_URL`.
- `palimpath_deploy` → Palimpath's `.env.local` (in `~/tetsuapps/MapsInteractiveFun`), as `MIGRATE_DATABASE_URL`.
- `foundation_deploy` → **both** apps' `.env.local`, as `FOUNDATION_MIGRATE_DATABASE_URL` (the same value in both).

*If the first command that uses a new line says `password authentication failed`:* wait 15 seconds and run it again. Supabase's connection pooler refuses the first login after a password change, then refreshes its copy of the password (seen on the scratch database, 10 Dec 2026; sunset register entry 3).
*Undo:* run it again for that role. The old password stops working at once for new connections (checked through the pooler on scratch, 10 Dec 2026), so paste the new line over the old one. A connection already open keeps working until it closes.

**Then run both preflights.** *What to look for:* still exactly ONE red line in each, the version line from R3. The migration-safety check now says `ownership is not handed over yet (live step L3): all <n> objects of the <m> map entries are still master's`, and its bridges line says `for now (setup's, 0006's not applied yet; the handover adds the rest)`. Every other line is green. Any other red line means stop.

### L2. The foundation switches over to the sign-in chokepoints

```
! cd ~/tetsuapps/VehicleComparo && npm run db:foundation
```

*What this does:* applies foundation migration 0006, still as master (the ledger has no fingerprints yet). Behaviour is identical for everyone: only the route changes. It also grants the apps' owner roles the few rights they need on the foundation.
*What to look for:* `✅ applied          0006_signin_chokepoints_and_bridges.sql`, then `Database foundation version: 0.6.0.`
*Undo:* a new migration that points back. There is no one-line undo.

**Then run both preflights.** *What to look for:* **every line green**, the version line included. The migration-safety check still says `ownership is not handed over yet (live step L3)`, and its bridges line now says `for now (setup's and 0006's; the handover adds the rest)`.

### L3. Hand over ownership (it checks itself first)

**Pick a quiet hour.** The check takes about a minute and a half. Three times during it, for about 25 to 30 seconds each, the tables it moves are locked: the guest list and every table of both apps. Signed-in visitors of both sites wait during those moments, and a sign-in can fail too (the sign-up check reads the guest list). A request that waits longer than 8 seconds fails and needs a reload.
- *Between the three moments the locks are only brief, not absent.* Each question the check asks takes the guest list's strongest lock for about one round trip (tens of milliseconds, 159 times in the foundation's part). The real owner's own guest-list row is held for the whole check, so an edit of that one row waits. A visitor may notice a small delay, no more.
- *The measured numbers below are a little low for live.* Each rehearsal handed over the foundation and one app. On live every trial moves both apps' tables, so each window will be longer by an estimated 1 to 3 seconds.
- *Measured on scratch, 10 Dec 2026, from this laptop through the same pooler:* the foundation's check about 21 s, then the tables held about 23 s; VehicleComparo's about 10 s, then 12 s; Palimpath's about 7 s, then 7 s. Then the real handover, a few seconds, until it commits.
- *Why it can't be shorter:* the "after" answers must be asked while the trial handover is in place, and the trial holds those tables until it is undone. (Before this was measured, the guest list stayed locked through the whole foundation part, over two minutes in one stretch. That was cut to the three moments above.)

Run it from VehicleComparo's folder, naming Palimpath's folder too (the handover reads each app's checks from its own folder):

```
cd ~/tetsuapps/VehicleComparo && npm run db:roles -- handover . ../MapsInteractiveFun
```

*What this does:* first refuses, with nothing written, if L2 has not run (the sign-in functions must already ask the chokepoints; otherwise every guest would be locked out). Then, inside the one transaction, for the foundation and each app: builds made-up visitors, asks every one of that app's checks, tries the handover, asks them again, and undoes all of that. Only if every answer is identical does it hand every table, view, function and type of the foundation, Palimpath and VehicleComparo to its owner role, grant the bridges between them, and commit.
*What to look for:* type `go`, then `Checking first: …`, then three green lines, one per owner, each `<owner>: <n> probes, identical before and after (… the tables it moves were held <n> s)`, then `✅ handover: <n> statement(s), committed.`
*If it says `handover refused, nothing written: …`:* nothing changed, and running it again is always safe. Stop and tell Boswell, copying the line (it names the checks that differed, never a guest's data).
*What a refusal means:* one of the check's questions got a different answer after the trial handover, or could not be asked. The check sees the database as it was when the command started, so a visitor using a site meanwhile does not cause one. Two rare exceptions refuse safely, and the line names the cause in brackets after the check's name, for example `(database error 40001)`: `40001` means a visitor changed the very row a question writes to (for example the owner's own row), and `55P03` means a lock wait ran out (a visitor's request held the guest list for over 5 seconds). So if the line names `40001` or `55P03`, run it again once, at a quieter moment; nothing was written. If it names the same check twice, names a check with no code, or names any other code, stop and tell Boswell.

**Then run both preflights.** *What to look for:* **every line green**. The migration-safety check now says `every map entry is owned by its owner role (<m> entries, <n> objects)` and `nothing in public outside the map is master's (<n> objects in public seen)`.

*Undo:*

```
cd ~/tetsuapps/VehicleComparo && npm run db:roles -- undo
```

*What the undo does:* hands everything back to master. It was rehearsed on scratch.

**What changes for you after L3.** Master no longer owns the guest list or VehicleComparo's tables.
- **Adding or editing rows** (`npm run seed:admin`, or the Supabase dashboard's table editor) is expected to keep working. Read from live on 10 Dec 2026: master does not hold Supabase's "write everything" role (`pg_write_all_data`), but it inherits the server role (`service_role`), which may add, change and delete rows in the guest list and in all 12 VehicleComparo tables, and master skips row rules. Tried on scratch after a handover (VehicleComparo's rehearsal, 10 Dec 2026): `seed:admin`'s own statement confirmed the owner, and a guest row was added, changed and removed, all as master.
  - That rehearsal also found that `npm run seed:admin` had been failing since the guest list moved to the foundation (it asked for a column a view doesn't have), whatever L3 does. The fix is on VehicleComparo's migration-safety branch, so it reaches `main` when that branch is merged after L4. Until then, add or change guests in the dashboard's table editor.
- **Changing a table's or function's shape by hand** (adding a column, replacing a function) as master is refused: only the owner may. Do it as a migration. In an emergency, in the dashboard's SQL editor, step into the owner first, make the change, and step back out:

```
set role foundation_owner;
-- the change, for the guest list and the foundation's functions
reset role;
```

  Use `vehiclecomparo_owner` for VehicleComparo's tables and functions, and `palimpath_owner` for Palimpath's.
- **Every new table, view or sequence an app makes from now on must grant its rights explicitly** (to `anon`, `authenticated`, `service_role` as needed). Supabase's automatic grants apply only to objects master makes. Without them the app, even the server, gets "permission denied". VehicleComparo already grants explicitly (its migrations 0004 and 0009).

**The window between L3 and L4.** Do L4 in the same sitting. Between the two, a 0.5.1 foundation run as master is refused: a probe on scratch ran version 0.5.1's own runner code (read from git, unchanged) as master right after a handover, against one new migration file. It stopped with `permission denied for schema foundation` (SQLSTATE 42501), and left nothing behind. That is a refusal, not damage. Do not run any app's migrations between L3 and L4.

### L4. Fingerprint the ledgers, then run each app's new migrate once

Each fingerprint runs from its owner's own folder: it reads that owner's migration files from the folder it is run in. (The foundation's come with the installed package, so it runs from either app.)

```
cd ~/tetsuapps/VehicleComparo && npm run db:roles -- fingerprint foundation
cd ~/tetsuapps/VehicleComparo && npm run db:roles -- fingerprint vehiclecomparo
cd ~/tetsuapps/MapsInteractiveFun && npm run db:roles -- fingerprint palimpath
```

*What this does:* fills in each applied migration's fingerprint from the file on disk. It refuses, with nothing written, if it is run from the wrong app's folder (it names the right one), if the app's migration files differ from what git holds (edited, staged or new and uncommitted: commit or undo first), if an applied file is missing, or if one no longer matches its fingerprint.
*What to look for:* `✅ fingerprint: <n> statement(s), committed.` for each.
*Undo:* none needed. A fingerprint only describes a file that was already applied.

Then each app's migrate, once. The pins already moved at R3.

```
! cd ~/tetsuapps/VehicleComparo && npm run db:migrate
! cd ~/tetsuapps/MapsInteractiveFun && npm run db:migrate
```

*What this does:* logs in as the app's own deploy login, checks that the objects are handed over and that every applied file still matches its fingerprint, and applies nothing.
*What to look for:* `Done: 0 applied now, <n> already there`.

From now on `npm run db:foundation` also uses the foundation's own login when it finds fingerprints in the ledger:
- *What to look for:* `Ran as the foundation's own login`.
- If `FOUNDATION_MIGRATE_DATABASE_URL` is missing it refuses, and never falls back to master.
- It also refuses if that variable holds a master address or another app's login.

**Then run both preflights.** *What to look for:* **every line green**, with the same migration-safety lines as after L3.

**First, mark each app's `main` as it is now.** After the merge below, `main` pins 0.6.0, so it can no longer be the way back. A tag keeps the way back (it is a name for today's `main`, nothing else changes):

```
cd ~/tetsuapps/VehicleComparo && git fetch origin && git tag before-migration-safety origin/main
cd ~/tetsuapps/MapsInteractiveFun && git fetch origin && git tag before-migration-safety origin/main
```

*What this does:* fetches each app's `main` as GitHub has it (what Vercel is serving, which pins foundation 0.5.1 and its master-run runner) and names it `before-migration-safety`, on this computer only. Tagging GitHub's copy means an out-of-date `main` on this computer can't make the tag stale. It writes nothing to the database and sends nothing to GitHub.
*What to look for:* `git fetch` may print the branches it updated; the tag itself prints nothing. `git tag -l before-migration-safety` in each folder prints the name.
*Undo:* `git tag -d before-migration-safety`. Do not delete it while the handover stands.

**Then, with your go, merge each app's branch to `main` and push.** That is an ordinary release of each app, and Vercel builds it. Boswell prepares it as its own step.

**Undo after L4.** Run L3's undo (above). Until the handover is redone, every migration runs the old way, from the tag made just before the merge (`before-migration-safety`), which pins 0.5.1 and its master-run runner. `main` is not the way back: it pins 0.6.0 now.
- **Each app's migrations.** The new `db:migrate` refuses, with nothing applied: `… belongs to postgres, not <owner>_owner: the objects are not handed over …`, and names the same way back. Run `git checkout before-migration-safety && npm install && npm run db:migrate` in that app's folder. Git says you are in a "detached HEAD" state: that is expected, it means the folder is on the tag rather than a branch. A new migration file is written on that checkout, as the next number; copy it to the app's `main` afterwards so the files stay in step.
- **The foundation's migrations.** The new `db:foundation` refuses the same way (`… foundation.applied_migrations belongs to postgres, not foundation_owner …`). It never falls back to master by itself. **No new foundation migration can be applied until the handover is redone**: a newer foundation migration ships only inside a newer package, and the old runner only has 0.5.1's own files. If you need the old runner anyway, `git checkout before-migration-safety && npm install && npm run db:foundation` in either app's folder re-applies only what 0.5.1 had, and so changes nothing new.

The fingerprints stay in the ledgers; the old runners ignore them. Then `git checkout migration-safety && npm install` (or `main` once merged) takes each app back to 0.6.0.

### If something says no

- `nothing applied: … the master account` → the variable holds the master address. Paste the deploy line from `new-password` instead.
- `nothing applied: … another owner's deploy login` → the wrong app's address is in `.env.local`.
- `nothing applied: can't tell which Supabase project the addresses belong to`, from `npm run db:foundation` after L4 → the app pins 0.6.0, whose reader didn't know a deploy login's address. Move the pin to 0.6.1 or later (`npm install github:tetsupandoblox/tekkster-foundation#v0.6.1`). On a later version it means an address isn't a Supabase address at all: check `.env.local`.
- `… has changed since it was applied` → an applied file was edited. Put it back; make the change in a new file.
- `… is new but was inserted before an applied migration` → rename the new file so it sorts after the last applied one.
- `… not fingerprinted yet: run: npm run db:roles -- fingerprint <owner> (…)` → L4's fingerprint step has not run for that owner. Run exactly that command (it names the owner), from that owner's folder.
- `nothing fingerprinted: fingerprint <owner> reads <owner>'s migration files, so it runs from its own folder: cd …` → run it from the folder it names.
- `nothing fingerprinted: the migration files differ from git (…)` → commit or undo the change it names, then run it again.
- `handover refused, nothing written: … Run L2 first` → L2 (`npm run db:foundation`) has not run. Run it, check the preflights, then L3 again.
- `handover refused, nothing written: … were not given` → run the handover exactly as L3 shows, naming Palimpath's folder.
- `the gate refused …` → a migration file reaches outside its own area. Nothing was applied.
- `policy: own lists …` or `policy: reads lists …` → an app's `scripts/migration-policy.ts` names a schema no app may own or read. Nothing was applied. That's a mistake in the app; tell Boswell.

## Ostiarch phase 1 (0.7.0): the live steps

**What this is:** foundation 0.7.0 gives every person a role in each app, instead of one guest list that opens every app. It adds Ostiarch, the admin site where you see and change who may use which app. These are the steps that put it live, in order. They ran on live on 13 Dec 2026.

**Words used below:**
- **Worktree:** a second folder holding one branch of the same app. `VehicleComparo-ostiarch` and `MapsInteractiveFun-ostiarch` hold each app's `ostiarch-phase-1` branch. The live steps run from them, because that branch is where 0.7.0 lives. Your usual folders stay on their own branches and are not touched.
- **Square:** one person's role in one app (a square in Ostiarch's grid).
- **Declaration:** an app telling the foundation the names of its own powers (VehicleComparo: "edit values", "set the AI cap"). It lives in the app's `access.ts`.
- **Deploy login, master, preflight, pin, ledger:** as in the migration-safety section above.

**The order at a glance:**

| Step | What happens | Where |
|---|---|---|
| 0 | Rehearse on scratch | the foundation, and both apps |
| P1 | Release the foundation (tag `v0.7.0`), pin both app branches to it | the foundation, then both worktrees |
| P2 | The foundation's 0007, 0008 and 0009, as its own login | VehicleComparo's worktree |
| P3 | Each app's migrate: VehicleComparo's 0020 and both declarations | both worktrees |
| P4 | Both preflights, all green | both worktrees |
| P5 | Create Ostiarch on Vercel, and tell Supabase its address | Vercel and Supabase dashboards |
| P6 | Your first sign-in to Ostiarch, and one harmless change | the browser |
| P7 | `ostiarch.com` points at Ostiarch | Vercel |
| P8 | Merge both apps and push (VehicleComparo's `/admin` goes away) | both worktrees |

**Keep P2 to P8 short, one sitting if you can.** From P2 on, the guest list changes only through Ostiarch's one logged path. So live VehicleComparo's old `/admin` page can no longer add guests or change roles, and its "hand over ownership" button is refused. Ostiarch takes over at P5 and P6. The gap is safe, only inconvenient.

**After every step:** look at both live sites yourself before the next step.

### 0. First, rehearse on scratch

```
! cd ~/tetsuapps/tekkster-foundation && npm run test:scratch
! cd ~/tetsuapps/VehicleComparo-ostiarch && npm run rehearse
! cd ~/tetsuapps/MapsInteractiveFun-ostiarch && npm run rehearse
```

*What this does:* each builds a whole database on scratch, plays the live steps in order, runs every check, then undoes everything. The foundation's run includes `phase1Rehearsal`: phase 1 end to end, with stand-ins for both apps, printing how long each step took. VehicleComparo's uses its real migrations and takes about 90 minutes. Palimpath's takes about 8 minutes.
*What to look for:* `SCRATCH TESTS PASS`, then `REHEARSAL PASS` twice. Any red cross outside a line that says `sabotage` means stop.
*Needs:* `SCRATCH_DATABASE_URL` in each worktree's `.env.local` (Palimpath's needed it added by hand on 12 Dec 2026).
*Undo:* none needed. Nothing was saved.

### P1. Release the foundation, then pin both apps to it

First, check the release:

```
! cd ~/tetsuapps/tekkster-foundation && npm run release:check
```

Then merge, tag and push, **with your go**:

```
cd ~/tetsuapps/tekkster-foundation && git checkout main && git merge --ff-only ostiarch-phase-1 && git tag v0.7.0 && git push origin main v0.7.0
```

Then pin each app's branch to the release. Each line also deletes that worktree's `.npmrc`, a development-only file that made npm copy the foundation from the folder next door:

```
! cd ~/tetsuapps/VehicleComparo-ostiarch && rm .npmrc && npm install github:tetsupandoblox/tekkster-foundation#v0.7.0 && git commit -m "Foundation 0.7.0" package.json package-lock.json .npmrc
! cd ~/tetsuapps/MapsInteractiveFun-ostiarch && rm .npmrc && npm install github:tetsupandoblox/tekkster-foundation#v0.7.0 && git commit -m "Foundation 0.7.0" package.json package-lock.json .npmrc
```

*What this does:* the check confirms the foundation is ready to publish. The merge moves the foundation's `main` to the branch (it refuses if `main` has moved on), names that point `v0.7.0`, and sends both to GitHub. The foundation repository is public. Each pin line changes that app's `package.json` from the folder copy to the published `#v0.7.0`, installs it, and commits the change on the app's branch (not pushed).
*What to look for:* `RELEASE CHECK PASS — ready to tag v0.7.0`; the push lists `main` and `v0.7.0`; each `npm install` ends without an error; each commit reports `3 files changed`.
*Undo:* a pushed tag is never moved: a fix would be 0.7.1. The pin commits can be undone with `git reset --hard HEAD~1` in that worktree (nothing was pushed).

**What visitors run:** both live sites are built from each app's `main`, which still pins 0.6.1. They stay on it until P8. That is fine: 0.7.0's database changes keep every answer the apps ask for today.

### P2. The foundation's 0007, 0008 and 0009, as its own login

*First, check there are no old-style Admins.* In Supabase's dashboard, SQL Editor, run `select role, count(*) from foundation.members where left_at is null group by role;`. This only reads. *Look for:* `owner 1` and a `member` count only. If any row says `admin`, stop and tell Boswell before P2. That person would get Admin squares in VehicleComparo and Palimpath but none in the foundation, and P4's access-integrity line would be red for them.

Then:

```
! cd ~/tetsuapps/VehicleComparo-ostiarch && npm run db:foundation -- --until 0009_ostiarch_reads.sql
```

*Why `--until`:* the runner applies one live step at a time. With three files waiting it refuses (`nothing applied: 3 migrations are waiting`) unless the command names the last one to apply. Naming 0009 makes these three files one step. Each file still runs in its own transaction, so if 0008 failed, 0007 would stay applied and the run would stop there; then tell Boswell.

*What this does:* applies the three new foundation migrations, logged in as `foundation_deploy` (the foundation's own login, from `FOUNDATION_MIGRATE_DATABASE_URL`). 0007 adds the apps, roles, powers and squares, and gives everyone their day-one squares: you become App owner of every app, and every current guest becomes a Member of VehicleComparo and Palimpath. 0008 adds the one change path and its log. It takes back every direct write to the guest list, and drops VehicleComparo's old guard from it. 0009 adds Ostiarch's read doorways and keeps a leaver's name for history.
*What to look for:* `✅ applied` for `0007_apps_roles_capabilities.sql`, `0008_change_path_and_log.sql` and `0009_ostiarch_reads.sql`. Then the last line: `Done: 3 applied now, … already there. Ran as the foundation's own login; database foundation version: 0.7.0 or newer.`
*What changes for you right away (Ruling J):* live VehicleComparo's `/admin` page still exists until P8, but its role changes, its "add a guest" and the old `transfer_ownership` hand-over are now refused (`42501`, "permission denied"). That is expected. Keep this gap short.
*Before any `db:roles handover` re-run:* don't run one; phase 1 doesn't need it. Once 0007 is applied, a re-run stops itself (`handover refused, nothing written: … permission denied for table role_assignments`), so it is safe but cannot run until a small foundation fix. Ask Boswell first.
*Undo:* none in one line. P2's tables and functions only add, and every app answer stays as it was (rehearsed: every made-up person's access is identical before and after). If something must go back, stop and tell Boswell; a new migration would be written and rehearsed.

### P3. Each app's migrate: VehicleComparo's 0020, and both declarations

```
! cd ~/tetsuapps/VehicleComparo-ostiarch && npm run db:migrate
! cd ~/tetsuapps/MapsInteractiveFun-ostiarch && npm run db:migrate
```

*What this does:* for VehicleComparo, applies its migration 0020 and sends its `access.ts`, in **one** transaction: either both land, or neither does. 0020 moves VehicleComparo's 12 read rules from "on the guest list" to "has a square in VehicleComparo". It also makes "edit values" and "set the AI cap" ask the foundation, and lets only the server read this month's AI spend. For Palimpath, there is no migration: it sends its `access.ts` alone (Palimpath adds no names of its own).
*What to look for:* VehicleComparo: `✅ applied          0020_access_per_app.sql`, then `✅ declared         2 new for vehiclecomparo (2 capabilities, 0 roles in access.ts), in the same transaction as the files`. Palimpath: `✅ declared         nothing new for palimpath (0 capabilities, 0 roles in access.ts), in the same transaction as the files`. Then `Done: …` for each.
*A first on live:* this is the first time `declare()` runs for real. It checks the login the connection was made with (`session_user`): it must be the app's own deploy login. If it says `Not allowed: only vehiclecomparo_owner declares names for vehiclecomparo.`, then nothing was applied, not even 0020. Check that `MIGRATE_DATABASE_URL` in that worktree's `.env.local` is that app's own deploy line, then run it again. (Rehearsed: the rule itself is asked by name, and a refused declaration leaves nothing behind.)
*Undo:* for VehicleComparo's 0020, a ready undo exists: `supabase/undo/0020_undo.sql` in VehicleComparo's repository. It puts back the rules exactly as they were before 0020. To use it, copy it into `supabase/migrations` as the next number, commit, and migrate:

```
! cd ~/tetsuapps/VehicleComparo-ostiarch && cp supabase/undo/0020_undo.sql supabase/migrations/0021_undo_0020.sql && git add supabase/migrations/0021_undo_0020.sql && git commit -m "0021: undo 0020" && npm run db:migrate
```

It was rehearsed (the gate accepts it as 0021, and the old answers come back). The declarations need no undo: a declared name is only a row, and nothing asks it once 0020 is undone.

### P4. Both preflights, all green

```
! cd ~/tetsuapps/VehicleComparo-ostiarch && npm run preflight
! cd ~/tetsuapps/MapsInteractiveFun-ostiarch && npm run preflight
```

*What this does:* each app's read-only live checks. Nothing is saved.
*What to look for:* every line green in both, including the foundation version line (`0.7.0`), the declaration line, the access-integrity line and the migration-safety line. In VehicleComparo's database rules, the rewritten lines say "refused 42501, permission denied (was: …)": that is the new path working, not a failure. Any red line means stop and tell Boswell, copying the line. (Not verified on live yet: the rehearsals show these lines green on scratch, and live has never run a 0.7.0 preflight.)
*Undo:* none needed. Nothing was saved.

### P5. Create Ostiarch on Vercel, and tell Supabase its address

In Vercel's dashboard, add a new project from the foundation's GitHub repository:
1. **Project name:** `tekkster-foundation`. (It was created under this name on 13 Dec 2026. The name says which repository it builds from; the Root Directory below makes it Ostiarch.)
2. **Root Directory:** `ostiarch` (the folder inside the foundation repository).
3. **Include source files outside of the Root Directory in the Build Step:** must be **on**. Ostiarch is built from its folder but installs the foundation from the folder above it.
4. **Environment variables:** exactly two, the same values the apps use: `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. **No service key**, and no database address. Ostiarch acts only as the signed-in person.
5. **Domain:** add `ostiarch.tekkster.works`.

Then in Supabase's dashboard, Authentication, URL Configuration, add this to **Redirect URLs**:

```
https://ostiarch.tekkster.works/**
```

*What this does:* builds and serves Ostiarch at its own address. The Redirect URL lets Google sign-in send people back to Ostiarch. (On the laptop, Ostiarch runs on port 3200: `npm run dev` in `ostiarch/`.)
*What to look for:* Vercel's build ends "Ready". Visiting `https://ostiarch.tekkster.works` shows Ostiarch's sign-in page.
*If the build fails:* stop and tell Boswell; nothing else is affected. (Not verified yet: Vercel building Ostiarch with the foundation installed from the folder above has never been tried.)
*Undo:* delete the Vercel project and remove the Redirect URL. Nothing in the database depends on them.

### P6. Your first sign-in to Ostiarch, and one harmless change

1. Open `https://ostiarch.tekkster.works` and sign in with Google.
2. The grid shows you as **App owner** in every column: Foundation, VehicleComparo and Palimpath. Every current guest shows as Member in VehicleComparo and Palimpath.
3. Whitelist a spare test account of yours into `palimpath` as **Member**.
4. Open the **Log** tab: one new line says you whitelisted that person into Palimpath.
5. Remove that square again: click it, then **Remove**. The Log gains a second line.

*What this does:* the first real use of the change path, the log and the grid, with a change that affects nobody.
*What to look for:* the grid as described, and one Log line per change, each naming you.
*Undo:* step 5 is the undo of step 3. The test account stays on the guest list with no square, so it can use no app. To take it off the list entirely, sign in to Ostiarch as that account and use **Leave the guest list** on My account.

### P7. `ostiarch.com` points at Ostiarch

In Vercel, on the `tekkster-foundation` project (Ostiarch), add the domain `ostiarch.com` and choose **Redirect to** `ostiarch.tekkster.works`.

*What this does:* anyone typing `ostiarch.com` lands on Ostiarch's real address. Sign-in stays on one address, the one Supabase knows.
*What to look for:* visiting `https://ostiarch.com` ends on `https://ostiarch.tekkster.works`.
*Undo:* remove the domain from the project.

### P8. Merge both apps and push

First bring each branch up to date with its `main`, in case `main` moved since (Palimpath's often does):

```
! cd ~/tetsuapps/VehicleComparo-ostiarch && git fetch origin && git merge origin/main
! cd ~/tetsuapps/MapsInteractiveFun-ostiarch && git fetch origin && git merge origin/main
```

If either merge reports a conflict, stop and tell Boswell. If either brought anything new, run that app's rehearsal again before going on.

Then, **with your go**, send each branch to GitHub as the new `main`:

```
cd ~/tetsuapps/VehicleComparo-ostiarch && git push origin ostiarch-phase-1:main
cd ~/tetsuapps/MapsInteractiveFun-ostiarch && git push origin ostiarch-phase-1:main
```

*What this does:* each push moves GitHub's `main` to the branch, and Vercel builds it. It refuses if `main` has commits the branch lacks (that is what the merge above prevents). Your usual folders are not touched; run `git pull` in them when convenient. After the deploy, VehicleComparo's `/admin` page is gone (Ostiarch does its job), each app lets in only people with a square in it, and both apps' "⌂ Your apps" button opens Ostiarch's My account. Palimpath's `/apps` page now sends people there too.
*What to look for:* both Vercel builds "Ready". Sign in to each site: it works as before. `/admin` on VehicleComparo shows "not found".
*Undo:* push the previous `main` back (Boswell prepares it: the commit ID is in GitHub's history). **This is a force-push: it rewrites GitHub's `main`. Risky: Boswell asks before doing it, every time.** The database stays on 0.7.0, which the old code also works with.

### After going live

**Bake-in checks, over the first few days:**
- Sign out of Ostiarch. A signed-out "sign out" request answers 303 and lands on the sign-in page. Sign in, sign out, and (with a test account) "Leave the guest list" all work end to end.
- In the grid, scroll sideways: the Person column and the corner stay crisp on top. The filter pop-up sits under its column. A square's panel takes the keyboard focus, closes with Escape, and gives the focus back.
- VehicleComparo's AI spend display still shows this month's spend (only the server reads it now).
- From either app, "⌂ Your apps" when signed out of Ostiarch: after signing in, does the page still scroll to "Your apps" (`#your-apps`)? If not, tell Boswell; it is cosmetic.

**Your open choice:** `tekkster.works` itself (the bare address) goes through Palimpath's old `/apps` page, which redirects to Ostiarch's `/account#your-apps`. Until 0.8.0 that ended on My account. **Since 0.8.0 it ends on Apps**, the launch pad, because Ostiarch now sends `/account#your-apps` to `/`. Keep that, or point `tekkster.works` somewhere else in Vercel. Your call; nothing depends on it.

**The two worktrees' `.env.local` copies stay until the cleanup is run.** It was step E of the 0.7.1 steps below; it is now step F of the 0.8.1 steps, because those use the files too. One cleanup for 0.7.0, 0.7.1 and 0.8.1.

### A note on what the scratch rehearsal assumes about new functions

Supabase gives every new function in `public` a run right for signed-out visitors, signed-in people and the server, unless the creating role's defaults say otherwise. Live's defaults for master in `public` are **already narrowed** (read 11 Dec 2026). The foundation's scratch suite nevertheless puts the **stock** Supabase defaults back before 0007 (`scripts/scratch-defaults.ts`). So scratch models the **worst case**, not live: every "take back the run right" line in 0007 to 0009 is proved to matter even on a project with Supabase's original defaults. That is deliberate, and it is why the rehearsal is stricter than live, never looser.

## Foundation 0.7.1: the live steps

**What this is:** foundation 0.7.1 lets Ostiarch launch your apps. Migration 0010 gives each app its address, renames the foundation app to Ostiarch, and adds one new kind of change: setting an app's address. Ostiarch's My account then shows each app as an "Open … ↗" button. 0010 applied live on 13 Dec 2026 (steps 0, A–D); step E, the worktree cleanup, is still to do. It now runs after 0.8.1's database step, as that section's step F.

**First, check the two worktrees still have their live settings.** Steps B and C need them:

```
! ls ~/tetsuapps/VehicleComparo-ostiarch/.env.local ~/tetsuapps/MapsInteractiveFun-ostiarch/.env.local
```

*What this does:* lists the two files by name only. It never shows what is inside.
*What to look for:* both paths printed back. If either says "No such file or directory", stop and tell Boswell. That means the 0.7.0 cleanup already ran, and these steps need another folder.

**The order at a glance:**

| Step | What happens | Where |
|---|---|---|
| 0 | Rehearse on scratch | the foundation |
| A | Check the release, then publish its tag only | the foundation |
| B | Apply 0010, as the foundation's own login | VehicleComparo's worktree |
| C | Both preflights, all green | both worktrees |
| D | Push `main`: Ostiarch redeploys; you check it | the foundation, then the browser |
| E | Delete the worktrees' live settings (the cleanup for 0.7.0 and 0.7.1) | both worktrees |

**Why the database goes first (B before D):** the new Ostiarch expects 0010's change kind and the role key in My account. Applying 0010 before pushing `main` means the new Ostiarch never runs against the old database. The old Ostiarch works fine on the new database in between: it just shows the new names and addresses, without the buttons.

### 0. Rehearse

```
! cd ~/tetsuapps/tekkster-foundation && npm run test:scratch
```

*What this does:* builds a whole database on scratch, plays phase 1 and then 0010 in live's order, runs every check, then undoes everything.
*What to look for:* `SCRATCH TESTS PASS`. A red cross outside a line that says `sabotage` means stop.
*Undo:* none needed. Nothing was saved.

### A. Check the release, then publish its tag only

```
! cd ~/tetsuapps/tekkster-foundation && npm run release:check
```

Then, **with your go**:

```
cd ~/tetsuapps/tekkster-foundation && git tag v0.7.1 ostiarch-0.7.1 && git push origin v0.7.1
```

*What this does:* checks the release, names the branch's last commit `v0.7.1`, and sends only that name to GitHub (a public repository). `main` does not move yet, so Vercel builds nothing: Ostiarch stays as it is until step D.
*What to look for:* `RELEASE CHECK PASS — ready to tag v0.7.1`; the push lists `v0.7.1` only.
*Undo:* a pushed tag is never moved: a fix would be 0.7.2.

### B. Apply 0010, as the foundation's own login

This changes the live database. **With your go:**

```
! cd ~/tetsuapps/VehicleComparo-ostiarch && npm install --no-save github:tetsupandoblox/tekkster-foundation#v0.7.1 && npm run db:foundation -- --until 0010_app_addresses.sql
```

*What this does:* puts 0.7.1 into VehicleComparo's worktree for this one command, without changing its `package.json` (`--no-save`). Then it applies 0010, logged in as `foundation_deploy` (from `FOUNDATION_MIGRATE_DATABASE_URL`), and records 0.7.1 as the database's foundation version. Only one file waits, so `--until` is not strictly needed; naming it keeps the step exact.
*What to look for:* `✅ applied` for `0010_app_addresses.sql`, then `Done: 1 applied now, …`.
*Then put the worktree back on its own pin:*

```
! cd ~/tetsuapps/VehicleComparo-ostiarch && npm install
```

The app stays pinned to `#v0.7.0`. That is fine: an app works with a newer foundation database.
*Undo:* none in one line. 0010 only adds a kind of change and fills empty addresses. If something must go back, stop and tell Boswell; a new migration would be written and rehearsed.

### C. Both preflights, all green

```
! cd ~/tetsuapps/VehicleComparo-ostiarch && npm run preflight
! cd ~/tetsuapps/MapsInteractiveFun-ostiarch && npm run preflight
```

*What this does:* each app's read-only live checks. Nothing is saved.
*What to look for:* every line green. The foundation version line says the database (`0.7.1`) is at least the app's (`0.7.0`). (Not verified on live yet: scratch shows it green.)
*Undo:* none needed.

### D. Push `main`: Ostiarch redeploys, and you check it

**With your go:**

```
cd ~/tetsuapps/tekkster-foundation && git checkout main && git merge --ff-only ostiarch-0.7.1 && git push origin main
```

*What this does:* moves the foundation's `main` to the release and sends it to GitHub. Ostiarch's Vercel project, `tekkster-foundation` (Root Directory `ostiarch`), builds from `main`, so this push starts its new build.
*What to look for:* the push lists `main`; the Vercel build says "Ready". Then open Ostiarch:
- the tabs end with **Your apps** and **My account**; Your apps lists each app with an "Open … ↗" button, and each one opens that app;
- the grid's first app column reads **Ostiarch**;
- someone who is an Admin or App owner of another app, with no role in Ostiarch, shows a grey "Member · via Palimpath Admin" (or "… App owner") there;
- on the App settings tab, each app shows its address, with an address box and Save (you are the platform owner).
*Undo:* in Vercel, "Promote" the previous deployment. The database keeps 0010, which the old Ostiarch also works with.

### E. Delete the worktrees' live settings

**Don't run this here: it is now 0.8.1's step F.**

Only once B to D are done and both live sites look right (this was the 0.7.0 section's last step, moved here so the 0.7.1 steps could use the files):

```
! rm ~/tetsuapps/VehicleComparo-ostiarch/.env.local
! rm ~/tetsuapps/MapsInteractiveFun-ostiarch/.env.local
```

*What this does:* removes the second copy of each app's live database addresses and deploy logins. Nothing is lost: the originals stay in `~/tetsuapps/VehicleComparo` and `~/tetsuapps/MapsInteractiveFun`. **This cannot be undone,** except by copying the file again from those folders.

## Ostiarch 0.8.0 (with 0.7.2): going live

**Live on 13 Dec 2026** (tags `v0.7.2` and `v0.8.0`).

**What this is:** 0.8.0 gives Ostiarch its new tabs: Apps (a launch pad of cards), People & Roles, App settings, Log and My account. My account gains "Your place in each app", with Step down for an Admin.

**No database step.** Neither 0.7.2 nor 0.8.0 has a migration. There is nothing to rehearse on scratch and nothing to apply.

**0.7.2 goes first, or together.** 0.8.0 is built on top of 0.7.2 (the Log's "address changed" wording and the brought-up-to-date notes). Tagging both and pushing `main` once ships both. Tagging 0.8.0 alone would skip a published 0.7.2.

**The apps need nothing.** They may stay on their pins. Their "⌂ Your apps" links keep working.

**The order at a glance:**

| Step | What happens | Where |
|---|---|---|
| A | Check both releases | the foundation's two folders |
| B | Publish both tags | the foundation |
| C | Push `main`: Ostiarch redeploys | the foundation |
| D | Check by hand | the browser |

### A. Check both releases

```
! cd ~/tetsuapps/tekkster-foundation && git checkout stale-notes-0.7.2 && npm run release:check
```

```
! cd ~/tetsuapps/tekkster-foundation-0.8.0 && npm run release:check
```

*What this does:* runs every test and the release checks, once on 0.7.2's branch and once on 0.8.0's folder. Nothing is changed or sent.
*What to look for:* `RELEASE CHECK PASS — ready to tag v0.7.2`, then `RELEASE CHECK PASS — ready to tag v0.8.0`.
*Undo:* none needed.

### B. Publish both tags

**With your go:**

```
cd ~/tetsuapps/tekkster-foundation && git tag v0.7.2 stale-notes-0.7.2 && git tag v0.8.0 ostiarch-0.8.0 && git push origin v0.7.2 v0.8.0
```

*What this does:* names each branch's last commit with its version, and sends only those two names to GitHub (a public repository). `main` does not move yet, so Vercel builds nothing.
*What to look for:* the push lists `v0.7.2` and `v0.8.0`.
*Undo:* a pushed tag is never moved: a fix would be 0.8.1.

### C. Push `main`: Ostiarch redeploys

**With your go:**

```
cd ~/tetsuapps/tekkster-foundation && git checkout main && git merge --ff-only ostiarch-0.8.0 && git push origin main
```

*What this does:* moves the foundation's `main` to 0.8.0 (which carries 0.7.2 inside it) and sends it to GitHub. Ostiarch's Vercel project builds from `main`, so this push starts its new build.
*What to look for:* the push lists `main`; the Vercel build says "Ready".
*Undo:* in Vercel, "Promote" the previous deployment. The database is untouched, so nothing else goes back.

### D. Check by hand after 0.8.0 goes live

No test or gate could run these: they need a real browser, a real sign-in and the live database. A test Admin is any made-up guest you give Admin in one app for the purpose.

- **The tabs, as a plain member:** only **Apps** and **My account**.
- **The tabs, as a manager:** **Apps**, **People & Roles**, **App settings**, **Log**, **My account**, in that order.
- **The Apps cards:**
  - each app has its shape: VehicleComparo a triangle, Palimpath a circle, Ostiarch a square;
  - each has its tagline, word for word;
  - the **Ostiarch card** shows, first, only for someone who manages an app. A plain member never sees it;
  - an app with no address shows a **greyed card** saying "No address yet", and it is not a link. (To see one, clear a test app's address on App settings, then set it back.)
  - at phone width the cards sit in one column.
- **The old App settings address:** open `/apps?app=palimpath`. It lands on **App settings**, showing Palimpath.
- **The old "Your apps" address:** from each app, click **⌂ Your apps**. It lands on Ostiarch's **Apps**, not My account. Try it once signed out of Ostiarch too: after signing in you should still end on Apps.
- **Step down, as a test Admin:** on My account, "Step down to Member", then confirm.
  - The row now says **Member**, and the button is gone.
  - The grid shows them as Member in that app.
  - The **Log** has one line for the change.
- **An App owner on My account** reads: "To step down, the app has to be handed over to someone else first. For now, the platform owner does that for you." There is no link.
- **A plain member opening `/people`** directly lands on **Apps**.
- **0.7.2's fix:** change a test app's address, then open the Log. The line says "address set to … (was …)" in words, not `set_app_address`.

If anything looks wrong, tell Boswell. Rolling back is step C's undo.

## Ostiarch 0.8.1: going live

**Live on 14 Dec 2026** (tag `v0.8.1`, main `febe778`). Steps 0 and A–E have run. Step F, the worktree cleanup, is still to do. On the way, both apps had to move to `#v0.8.1` first: their checks on v0.7.0 didn't know 0011's new public read.

**What this is:** 0.8.1 lets a guest do three new things.
- **Leave this app:** remove your own role in one app, from My account. An App owner hands the app over first.
- **Request Admin rights:** ask to be an app's Admin, with an optional short note. The people who could give that role directly see it at the top of People & Roles, and the tab shows a count. Each one may Approve, Decline or Abstain. The platform owner is the final stop.
- **Hand over:** the App owner, or the platform owner, hands an app to someone already in it, from App settings. Ostiarch itself is never handed over or requested.

It changes the database: migration 0011 adds the locked requests record, five new kinds of change and one new read.

**Decided with the owner on 13 Dec 2026** (the checks in step E follow them):
- **The database alone judges a note's characters** (option A). Ostiarch checks only the length, and shows the database's own words when it refuses a note.
- **Every time is shown in the viewer's own time zone,** the Log included. For the owner that is Pacific. A refusal from the database names its time in UTC, to the minute, because the database can't know the reader's zone.
- **The waiting request's button reads "Cancel request",** so it can't be mixed up with a form's Cancel.
- **Abstain** is the word for stepping out of a decision.
- **The platform owner is the final stop:** they never abstain, so someone can always decide.
- **Ostiarch itself is never handed over or requested.**
- **The note is kept with the request,** readable only by the requester, the deciders and the platform owner. The Log line carries only its SHA-256 fingerprint, never the words.

**It needs 0.7.2 and 0.8.0 live first** (the spec, §6b). Both went live on 13 Dec 2026 (tags `v0.7.2` and `v0.8.0`), so nothing waits on them.

**0.7.1's step E is still pending.** It deletes the two worktrees' live settings. It now comes after this release's database step, as one cleanup for 0.7.0, 0.7.1 and 0.8.1: step F below.

**First, check the worktree still has its live settings.** Steps B and C need them:

```
! ls ~/tetsuapps/VehicleComparo-ostiarch/.env.local ~/tetsuapps/MapsInteractiveFun-ostiarch/.env.local
```

*What this does:* lists the two files by name only. It never shows what is inside.
*What to look for:* both paths printed back. Boswell checked on 13 Dec 2026, and both were there. If either says "No such file or directory", stop and tell Boswell: step E has run, and step B needs the folder that still holds `FOUNDATION_MIGRATE_DATABASE_URL` (most likely `~/tetsuapps/VehicleComparo`). Name the folder you find; don't guess.

**The order at a glance:**

| Step | What happens | Where |
|---|---|---|
| 0 | Rehearse on scratch | the foundation |
| A | Check the release, then publish its tag only | the foundation |
| B | Apply 0011, as the foundation's own login | VehicleComparo's worktree |
| C | Both preflights, all green | both worktrees |
| D | Push `main`: Ostiarch redeploys | the foundation |
| E | Check by hand | the browser |
| F | Delete the worktrees' live settings (0.7.1's step E: the cleanup for 0.7.0, 0.7.1 and 0.8.1) | both worktrees |

**Why the database goes first (B before D):** the new Ostiarch calls 0011's new kinds of change and its new read (`ostiarch_requests`), and reads My account's new request keys. Applying 0011 before pushing `main` means the new Ostiarch never runs against the old database. The old Ostiarch (0.8.0) works fine on the new database in between: it calls none of the new kinds, and it ignores the new keys.

### 0. Rehearse

```
! cd ~/tetsuapps/tekkster-foundation && git checkout --detach ostiarch-0.8.1 && npm run test:scratch
```

*What this does:* puts the foundation's main folder (where the scratch address lives) on 0.8.1's last commit, without a branch. Then it builds a whole database on scratch, plays every migration up to 0011 in live's order, runs every check, and undoes everything.
*What to look for:* `SCRATCH TESTS PASS`. A red cross outside a line that says `sabotage` means stop.
*Undo:* none needed. Nothing was saved. The folder stays on that commit until step D moves it to `main`.
*The way back, if you stop here:*

```
! cd ~/tetsuapps/tekkster-foundation && git checkout stale-notes-0.7.2
```

### A. Check the release, then publish its tag only

```
! cd ~/tetsuapps/tekkster-foundation-0.8.0 && npm run release:check
```

Then, **with your go**:

```
cd ~/tetsuapps/tekkster-foundation && git tag v0.8.1 ostiarch-0.8.1 && git push origin v0.8.1
```

*What this does:* checks the release, names the branch's last commit `v0.8.1`, and sends only that name to GitHub (a public repository). `main` does not move yet, so Vercel builds nothing: Ostiarch stays as it is until step D.
*What to look for:* `RELEASE CHECK PASS — ready to tag v0.8.1`; the push lists `v0.8.1` only.
*Undo:* a pushed tag is never moved: a fix would be 0.8.2.

### B. Apply 0011, as the foundation's own login

This changes the live database. **With your go:**

```
! cd ~/tetsuapps/VehicleComparo-ostiarch && npm install --no-save github:tetsupandoblox/tekkster-foundation#v0.8.1 && npm run db:foundation -- --until 0011_leave_and_requests.sql
```

*What this does:* puts 0.8.1 into VehicleComparo's worktree for this one command, without changing its `package.json` (`--no-save`). Then it applies 0011, logged in as `foundation_deploy` (from `FOUNDATION_MIGRATE_DATABASE_URL`), and records 0.8.1 as the database's foundation version. Only one file waits, so `--until` is not strictly needed; naming it keeps the step exact.
*What to look for:* `✅ applied` for `0011_leave_and_requests.sql`, then `Done: 1 applied now, …`.
*Then put the worktree back on its own pin:*

```
! cd ~/tetsuapps/VehicleComparo-ostiarch && npm install
```

The app stays pinned to `#v0.7.0`. That is fine: an app works with a newer foundation database.
*Undo:* none in one line. 0011 adds two new locked tables, new rules, five new kinds and one new read. It also re-creates `request_change` and `my_account`, keeping everything they did before: every existing kind works exactly as before, and my_account only gains keys. If something must go back, stop and tell Boswell; a new migration would be written and rehearsed.

### C. Both preflights, all green

```
! cd ~/tetsuapps/VehicleComparo-ostiarch && npm run preflight
! cd ~/tetsuapps/MapsInteractiveFun-ostiarch && npm run preflight
```

*What this does:* each app's read-only live checks. Nothing is saved.
*What to look for:* every line green. The foundation version line says the database (`0.8.1`) is at least the app's (`0.7.0`). (Not verified on live yet: scratch shows it green.)
*Undo:* none needed.

### D. Push `main`: Ostiarch redeploys

**With your go:**

```
cd ~/tetsuapps/tekkster-foundation && git checkout main && git merge --ff-only ostiarch-0.8.1 && git push origin main
```

*What this does:* puts the foundation's main folder back on `main`, moves `main` to the release, and sends it to GitHub. Ostiarch's Vercel project, `tekkster-foundation` (Root Directory `ostiarch`), builds from `main`, so this push starts its new build.
*What to look for:* the push lists `main`; the Vercel build says "Ready".
*Undo:* in Vercel, "Promote" the previous deployment. The database keeps 0011, which the old Ostiarch also works with.

### E. Check by hand after 0.8.1 goes live

*What this does:* plays the spec's §9 story on live, by hand, with made-up test accounts. Each click marked **with your go** is a real, logged change on the live database, as any guest's would be. The hand-over check is look, don't click: it ends with Cancel.
*What to look for:* each bullet below, as written.
*Undo:* the last bullet, "Clean up", removes the one role the checks leave behind. The Log keeps every line, as it does for every change.

No test or gate could run these: they need a real browser, real sign-ins and the live database. The requester is **a made-up test account** (the spec calls it Ted). A test Admin is another made-up guest.

- **First, look for other deciders (look only, nothing changes):** on People & Roles, find anyone else who is **Admin** or **App owner** of Palimpath, or holds a role there that can manage people (manage_people).
  - Every one of them can decide the test request. So they will see it, with its note, and a "(1)" on their tab, while these checks run.
  - So the note must be harmless. Write, for example, "Test request, please ignore".
  - If there are any, don't ask them to abstain: Abstain is a real, permanent Log line under their name. Skip the "It's on you" bullet below, and simply **Approve**, with your go. The "… abstained" line, naming the test Admin, is still checked.
  - If there are none, run every bullet as written.
- **Set up, with your go:** these checks assume both made-up accounts are already on the guest list, and hold no role in any app.
  - If either already holds a role anywhere, stop and tell Boswell: the checks below would read differently.
  - On People & Roles, give the test account **Member** in Palimpath, and the test Admin **Admin** in Palimpath.
  - If either isn't on the guest list yet, use **+ Whitelist** instead: its email, app **Palimpath**, and the role just named. That one change adds it to the guest list and gives the role.
- **Ask, with a note, with your go:** as the test account, on My account, click **Request Admin rights** for Palimpath, write a harmless note ("Test request, please ignore"), and send it. The row now says "Admin requested on …: waiting", with **Cancel request**.
- **The owner sees it:** as yourself, the tab reads **People & Roles (1)**, and the request is at the top of People & Roles, with the note, as plain text. You have no Abstain button: you are the final stop.
- **Abstain, with your go:** as the test Admin, click **Abstain**. Their row then says "You abstained".
- **It's on you, then approve, with your go:** as yourself, the row now says "… abstained", naming the test Admin. The test Admin was the only other person who could decide, so you are the last one left: you see **It's on you**, with only **Approve** and **Decline**. Click **Approve**. (If the first bullet found other deciders, you won't see "It's on you", and that is correct: skip it and just click **Approve**.)
- **The requester sees the answer:** the test account's My account says "Admin request approved on …", and their role in Palimpath is Admin.
- **The Log tells the story,** one line each: asked (", with a note"), abstained, approved. The note's words are never in the Log.
- **The Log shows Pacific time:** the "When" column is in your own (the viewer's) time zone, Pacific for you. A line written just now shows your own clock time, with your zone's short name, not UTC.
- **Hand over: look, don't click.** Nothing is handed over on live, and nothing changes.
  - Open **App settings** for **Palimpath**. The **Hand over** box lists only people in Palimpath.
  - Pick the test account (it is still in Palimpath at this point), or anyone listed, and press Hand over. The confirm reads, word for word: "Hand Palimpath over to {name}? You'll become its Admin. Only they, or the platform owner, can hand it back."
  - Press **Cancel**. Palimpath's App owner is still you.
  - Open App settings for **Ostiarch**: it shows **no Hand over box**.
- **An App owner on My account** reads "To step down, hand the app over first (App settings)", and "App settings" opens that app's settings.
- **Leave this app, with your go:** as the test account, on My account, click **Leave this app** for Palimpath, then confirm. Palimpath leaves their list; the Log says "left Palimpath". This also removes the Admin role they were just approved for, so no Step down is needed. They come back only when someone who manages people there adds them again.
- **Clean up, with your go:** the test account now has no role in Palimpath. The test Admin is still **Admin of Palimpath**. On People & Roles, click the test Admin's Palimpath square and press **Remove**. Both made-up accounts stay on the guest list with no roles, ready for the next check. (To take them off the guest list too, each can use **Leave the guest list** on their own My account.)

If anything looks wrong, tell Boswell. Rolling back Ostiarch is step D's undo.

### F. Delete the worktrees' live settings

This is 0.7.1's step E, still pending, moved here so 0.8.1's steps B and C could use the files. It is the one cleanup for 0.7.0, 0.7.1 and 0.8.1. Only once B to E are done and both live sites look right, and **with your go:**

```
! rm ~/tetsuapps/VehicleComparo-ostiarch/.env.local
! rm ~/tetsuapps/MapsInteractiveFun-ostiarch/.env.local
```

*What this does:* removes the second copy of each app's live database addresses and deploy logins. Nothing is lost: the originals stay in `~/tetsuapps/VehicleComparo` and `~/tetsuapps/MapsInteractiveFun`.
*What to look for:* no output. A later `ls` of either path says "No such file or directory".
*Undo:* **this cannot be undone,** except by copying the file again from those folders.

## If every change in Ostiarch is refused (0.8.2)

**The symptom.** Every change in Ostiarch fails: inviting someone, setting a role, leaving, asking for Admin, deciding a request. Each one says:

> Not allowed: a change must be asked for directly, not from inside another statement.

Reading still works. Nothing was changed or lost: a refused change writes nothing, and the change log doesn't move.

**What it means.** Since 0.8.2 (migration 0012), the change path accepts a change only when the statement that reached the database is itself the call. It checks three things:

- No trigger is running.
- The statement's own text starts the way a direct call does. For Supabase's API, that is the API's exact wording, up to the call.
- The call stack is exactly a direct call's: nothing in between.

So if that wording changes, every change is refused. Three things can cause it:

- **Supabase upgrades its API** (PostgREST), and the new version words its calls differently.
- **A major Postgres upgrade** changes how the call stack is worded.
- **The database's message language changes.** Postgres translates the call stack's words too.

**How to see the new wording.** `pg_stat_statements` can't show it. It counts only statements that finish, and a refused one doesn't.

1. **Live's Postgres log.** Supabase dashboard → your project → Logs → Postgres. Search for `asked for directly`. Live logs every failing statement (`log_min_error_statement = error`), so the refused statement is right next to the refusal. Its values are left out (`log_parameter_max_length_on_error = 0`). That's fine: only the wording matters.
2. **Or capture it on scratch again.** Create the throwaway scratch function, call it once through the scratch API, read what it saw, and drop it. That is how the wording was captured on 20 Dec 2026 (it is kept as `test/fixtures/api-request-change.sql`).
3. **If it's the call stack, not the text** (after a major Postgres upgrade, or another message language): run `npm run test:scratch` on a scratch database at the same Postgres version. Block security0012, section 2, says which test refused a direct call.

**The repair: forward, never undone.** Undoing 0012 would take away what it makes true. Instead a small migration, 0013, replaces only `foundation.direct_change_text`, with the new wording:

1. Put the new wording into 0013, and into the fixture.
2. Run `npm test` (its quick check is `test/direct-change-text.test.ts`) and the gate.
3. 0013 ships as foundation 0.8.3. `db:foundation` reads migrations from the installed package, so a loose file never reaches live: install 0.8.3 into the app that runs the database step first.
4. Apply it with `db:foundation`, with your go.
5. Try the change again in Ostiarch.

If the call stack changed instead, 0013 replaces `foundation.require_direct_change` the same way, with the stack the scratch run printed. It starts from 0012's version, so its fourth test (below) stays.

**A different sentence: another function named request_change.** If every change says this instead:

> Not allowed: no change is taken while public holds a function named request_change other than the foundation's own. Once it is removed, changes work again.

then schema `public` holds a second function named `request_change`, beside the foundation's own doorway (`public.request_change(text, text, jsonb)`). This is the change path's fourth test, and it refuses on purpose. Nothing needs repairing in the foundation:

1. See every function of that name, whoever owns it. In the SQL editor: `select oidvectortypes(proargtypes) as args, prokind, pg_get_userbyid(proowner) as owner from pg_proc where pronamespace = 'public'::regnamespace and proname = 'request_change';`. There should be exactly one row: `text, text, jsonb`, kind `f`, owned by the foundation's owner. Any other row is the one to remove. (An app's preflight line "every public function with a doorway's name belongs to the foundation" also names it, unless it belongs to the foundation's own owner.)
2. Its owner removes it (`drop function public.request_change(<its argument types>)`), with your go.
3. Try the change again in Ostiarch.

**Before release day:** check that you can find live's Postgres log in the dashboard. The diagnosis depends on it.

## If something says no

- `nothing applied: … different projects` → one of the two addresses in `.env.local` was pasted from another project. Fix it, and never share the file.
- `foundation fence: …` → a foundation change tried to touch something outside `foundation`. That's a bug in the foundation; nothing was applied.
- `A former guest can't be changed or brought back` → invite them again; they get a new member ID.
- `… failed and was rolled back` → that change was undone in full. Changes applied earlier in the same run stay, and the installed version is not updated; fix the problem and run the command again.
