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
*What to look for:* every attack refused with its code, or (for seven extension attacks) refused or caught by the extensions line, then `✅ 0 proof roles left` and `✅ LOGIN PROOF PASS`. Why seven may be only caught: on 10 December 2026, on Supabase, any login could create, move and drop Supabase's own list of extensions (its `supautils` add-on did it as its superuser), and the database did not refuse it. On 22 December, on scratch, the database refused all seven. The gate refuses it in migrations, in every spelling. A stolen deploy password typing it by hand, where the database lets it, is what the extensions line is for (next section).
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
cd ~/tetsuapps/MapsInteractiveFun && npm run db:roles -- setup
```

**Which folder, and when:** only Palimpath's, `~/tetsuapps/MapsInteractiveFun`, once it is on `#v0.9.0` (step L8 of "Foundation 0.9.0: going live"). Never from `MapsInteractiveFun-list`, `MapsInteractiveFun-converter`, `VehicleComparo` or `VehicleComparo-r2`. They hold older versions, without the stop described below. Until Palimpath's folder is on `#v0.9.0`, don't run setup, and ask Boswell. (In December 2026 it ran from VehicleComparo's folder.)

*What this does:* creates the six roles, the two sign-in chokepoints, the ledgers' new fingerprint columns, and each owner's "new functions start locked" defaults. Nothing changes hands yet, and nothing uses the chokepoints yet. Running it twice changes nothing.
*Since 0.9.0:* run setup only from a folder on `#v0.9.0` or newer.
- **It compares first.** If a live sign-in function differs from this folder's, setup stops with `setup stopped, nothing written: …`, and names the function. Then stop too, and tell Boswell. `--change-sign-in-rule` is only for a day when changing the sign-in rule is the step.
- **Nobody else changes the two sign-in functions while setup runs.** It compares them once, at the start.
- **It gives the two functions' rights back without stopping.** So if a right on one of them was taken away in an emergency, setup brings it back. Tell Boswell before you run it.
- **An older copy has no stop.** It puts its own sign-in functions on live without a word. One older than 0.8.2 also gives VehicleComparo's owner role its right in `public` back. If you did run an older one, tell Boswell at once: the sign-in rule goes back on (step L1 of "Foundation 0.9.0: going live"), and after one older than 0.8.2, step C2 of "Foundation 0.8.2: going live" is done again.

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
cd ~/tetsuapps/MapsInteractiveFun && npm run db:roles -- undo
```

**Which folder, and when:** only Palimpath's, `~/tetsuapps/MapsInteractiveFun`, once it is on `#v0.9.0` (step L8 of "Foundation 0.9.0: going live"). Never from `MapsInteractiveFun-list`, `MapsInteractiveFun-converter`, `VehicleComparo` or `VehicleComparo-r2`. They hold older versions. One that doesn't know the newer tables and functions would hand back only a part. Until Palimpath's folder is on `#v0.9.0`, stop and ask Boswell.

*What the undo does:* hands everything back to master. It was rehearsed on scratch.
*Since 0.8.2:* before a second handover, run L1's setup command again, from Palimpath's folder. Then ask Boswell for the handover command: the one above starts in an older folder. A handover needs VehicleComparo's owner role to hold its right in `public`, and step C2 of "Foundation 0.8.2: going live" took it back. Setup gives it back only while that role owns nothing there. After the handover, do C2 again. Run setup only from a folder on `#v0.9.0` or newer, as L1 says.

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
*Undo:* for VehicleComparo's 0020, a ready undo exists: `supabase/undo/0020_undo.sql` in VehicleComparo's repository. It puts back the rules exactly as they were before 0020. **The newest migration is undone first.** Since 0.8.2's step H, that is 0021. So there are two undos, in this order, one at a time. (Before step H has run, the numbers differ: ask Boswell.)

First 0021's undo, as the next number. (Skip this one if step H's undo already did it.) **With your go:**

```
! cd ~/tetsuapps/VehicleComparo-r2 && cp supabase/undo/0021_undo.sql supabase/migrations/0022_undo_0021.sql && git add supabase/migrations/0022_undo_0021.sql && git commit -m "0022: undo 0021" && npm run db:migrate
```

Then 0020's undo, as the number after it. It writes two functions in `public` again. Since 0.8.2's step C2, VehicleComparo's owner role may not do that. So give it that one right back first, in the Supabase SQL editor, **with your go:**

```sql
grant create on schema public to vehiclecomparo_owner;
```

Then the undo itself. **With your go:**

```
! cd ~/tetsuapps/VehicleComparo-r2 && cp supabase/undo/0020_undo.sql supabase/migrations/0023_undo_0020.sql && git add supabase/migrations/0023_undo_0020.sql && git commit -m "0023: undo 0020" && npm run db:migrate
```

And take the right back again, in the SQL editor, **with your go.** Do this also if the undo stopped with an error. Until then the preflight's line `no app role or visitor may create in public (the foundation may)` is red:

```sql
revoke create on schema public from vehiclecomparo_owner;
```

Each command copies the ready file into `supabase/migrations`, commits it, and applies it to the live database. Both were rehearsed: the old answers come back. They need that folder's settings file, which 0.8.2's step L4 deletes, so ask Boswell first. The declarations need no undo: a declared name is only a row, and nothing asks it once its migration is undone.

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
4. **Environment variables:** exactly two, the same values the apps use: `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. **No service key**, and no database address. Ostiarch acts only as the signed-in person. (From 0.8.2 there is a third, `CRON_SECRET`, for the daily job that keeps the database awake: `ostiarch/settings.example.txt` says what it is.)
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

**The two worktrees' `.env.local` copies were deleted on 15 Dec 2026.** That was step F of the 0.8.1 steps (once step E of the 0.7.1 steps below): one cleanup for 0.7.0, 0.7.1 and 0.8.1.

### A note on what the scratch rehearsal assumes about new functions

Supabase gives every new function in `public` a run right for signed-out visitors, signed-in people and the server, unless the creating role's defaults say otherwise. Live's defaults for master in `public` are **already narrowed** (read 11 Dec 2026). The foundation's scratch suite nevertheless puts the **stock** Supabase defaults back before 0007 (`scripts/scratch-defaults.ts`). So scratch models the **worst case**, not live: every "take back the run right" line in 0007 to 0009 is proved to matter even on a project with Supabase's original defaults. That is deliberate, and it is why the rehearsal is stricter than live, never looser.

## Foundation 0.7.1: the live steps

**What this is:** foundation 0.7.1 lets Ostiarch launch your apps. Migration 0010 gives each app its address, renames the foundation app to Ostiarch, and adds one new kind of change: setting an app's address. Ostiarch's My account then shows each app as an "Open … ↗" button. 0010 applied live on 13 Dec 2026 (steps 0, A–D). Step E, the worktree cleanup, ran on 15 Dec 2026, as 0.8.1's step F.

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

**Done on 15 Dec 2026, as 0.8.1's step F. Don't run it again.**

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
  - each app has its mark (since 25 December 2026): Ostiarch arches within arches, Palimpath a path with older paths behind it, Palingaea a globe of rock layers; VehicleComparo keeps its triangle;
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

**Live on 14 Dec 2026** (tag `v0.8.1`, main `febe778`). Steps 0 and A–F have run: F, the worktree cleanup, on 15 Dec 2026. On the way, both apps had to move to `#v0.8.1` first: their checks on v0.7.0 didn't know 0011's new public read.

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

**0.7.1's step E ran here, as step F below,** on 15 Dec 2026. It deleted the two worktrees' live settings: one cleanup for 0.7.0, 0.7.1 and 0.8.1.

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

**Done on 15 Dec 2026.** This was 0.7.1's step E, moved here so 0.8.1's steps B and C could use the files. It is the one cleanup for 0.7.0, 0.7.1 and 0.8.1. Only once B to E are done and both live sites look right, and **with your go:**

```
! rm ~/tetsuapps/VehicleComparo-ostiarch/.env.local
! rm ~/tetsuapps/MapsInteractiveFun-ostiarch/.env.local
```

*What this does:* removes the second copy of each app's live database addresses and deploy logins. Nothing is lost: the originals stay in `~/tetsuapps/VehicleComparo` and `~/tetsuapps/MapsInteractiveFun`.
*What to look for:* no output. A later `ls` of either path says "No such file or directory".
*Undo:* **this cannot be undone,** except by copying the file again from those folders.

## Foundation 0.8.2: going live

**Live since 24 December 2026.** Step L4 is left, for a calm day. Each step marked **with your go** waits for it. Release day is a sitting: Boswell narrates each step before you run it.

**What this is:** a security release of the shared database layer and of Ostiarch. Migration 0012 makes five things true:
1. **The server holds no right on the guest list.** The server's key (`service_role`) reads and changes guests only through the foundation's own functions.
2. **The change path takes a change only when it is asked for directly.** Nothing may sit in between: no trigger, no other function, no rule.
3. **The change path's lock is the Log's own.** Every change locks `foundation.change_log` until it ends.
4. **In Ostiarch itself, only the platform owner gives power.** Only they give someone a role with powers, or tick a power on for a role.
5. **Someone with no role in an app gets one answer about it,** whether the app exists or not.

Just before 0012, step C2 takes two rights back. Nothing uses either one any more:
- **VehicleComparo's owner role can no longer make things in the schema `public`.** Only the foundation and the master account can.
- **Not everyone can make temporary objects any more.** Postgres gives everyone that right in every new database. Now only the master account and Supabase's own dashboard role have it.

Five more things change outside the database:
- **The gate** refuses three more things in an app's migration.
- **Each app's preflight** gains six lines (step G lists them).
- **The handover check looks first.** Before it writes as master, it looks for app code that would run with master's rights, and refuses if it finds any.
- **The daily job moves to Ostiarch.** Once a day it wakes the shared free database, so it doesn't pause. VehicleComparo ran it until now.
- **VehicleComparo rests.** Its site shows one page, and its two private keys stop working. Its code and its data stay.

**Done on live before this release:** the legacy API keys are switched off (19 Dec 2026).

**VehicleComparo goes to rest the same night.** First Ostiarch takes over the daily job, and shows that it works (I and I2). Only then does VehicleComparo's site stop (L3), and only after a backup do its keys go (L1, L4). Its own database change, 0021, goes on at step H. What is switched off, what is kept and how to bring it back: `docs/shelved.md` in VehicleComparo's repository.

**Only Palimpath's preflight runs that night.** VehicleComparo's doesn't run on live while it rests. Step H says what proves 0021 instead.

**Both apps move their pin to `#v0.8.2` that night.** On v0.8.1, an app's check expects the server's old rights on the guest list. It also expects VehicleComparo's owner role to hold the right that step C2 takes back. So from C2 on, a v0.8.1 preflight goes red on its bridges line, and once 0012 is on, on the server's line too. Palimpath needs the pin, its rehearsal's new steps, and a preflight. Its rehearsal lists every foundation migration in live's order, and 0012 is new there, with C2's closing right before it. So the pin and those steps land together, or its own tests go red. Its own session prepares them beforehand, on a local branch.

**0012 is repaired forward, never undone.** An undo would give the server its rights on the guest list back. It would also let changes in from inside other statements again. If something goes wrong after 0012, a new migration fixes it on top. The one repair prepared ahead is 0013, on the local branch `security-0.8.3`: see "If every change in Ostiarch is refused (0.8.2)", below.

**Why 0012 goes on before the tag is published (D before E):** the foundation's repository is public. Step D installs 0.8.2 from this laptop's own copy of the branch, not from GitHub. So the database is already closed when the code that closes it becomes public. Step D prints the commit it applies, and step E's tag names that very commit.

**VehicleComparo has two folders on this laptop, and each step names the right one:**

| Folder | What it is | Steps |
|---|---|---|
| `~/tetsuapps/VehicleComparo` | The usual folder. It holds the login for the foundation's database steps. Its code is older than the live site's, and that is fine: D brings its own copy of the foundation | D, and the repair if it is needed |
| `~/tetsuapps/VehicleComparo-r2` | The release folder, on the branch `security-r2` | F, H, L3, L1 and L4 |

**First, check that both folders still have their live settings.** This lists the two files by name only. It never shows what is inside:

```
! ls ~/tetsuapps/VehicleComparo/.env.local ~/tetsuapps/VehicleComparo-r2/.env.local
```

*What to look for:* both paths printed back. The first must be the folder that holds `FOUNDATION_MIGRATE_DATABASE_URL`. (0.8.1 ran from the `-ostiarch` worktrees. Their copies were deleted on 15 Dec 2026.) If either says "No such file or directory", stop and tell Boswell. Name the folder you find; don't guess.

**Then check that four settings are filled in.** This counts the lines that have each name and a value after it. It prints only the name and the count, never the value:

```
! for n in FOUNDATION_MIGRATE_DATABASE_URL NEXT_PUBLIC_SUPABASE_URL; do echo "VehicleComparo $n: $(grep -cE "^$n=[\"']?[^\"'[:space:]#]" ~/tetsuapps/VehicleComparo/.env.local)"; done; for n in MIGRATE_DATABASE_URL SUPABASE_DB_URL; do echo "VehicleComparo-r2 $n: $(grep -cE "^$n=[\"']?[^\"'[:space:]#]" ~/tetsuapps/VehicleComparo-r2/.env.local)"; done
```

*What to look for:* four lines, and each ends in `1`:
- `VehicleComparo FOUNDATION_MIGRATE_DATABASE_URL: 1` (step D uses it)
- `VehicleComparo NEXT_PUBLIC_SUPABASE_URL: 1` (step D uses it, to check that it has the right database)
- `VehicleComparo-r2 MIGRATE_DATABASE_URL: 1` (step H uses it)
- `VehicleComparo-r2 SUPABASE_DB_URL: 1` (the backup, L1, uses it)

A `0` means the setting is missing or empty. Any answer but `1`: stop and tell Boswell the line. Don't open the file in the chat.

**The order at a glance:**

| Step | What happens | Where |
|---|---|---|
| 0 | Rehearse on scratch | the foundation's 0.8.2 worktree |
| A | Bring in `main`, then check the release | the foundation's 0.8.2 worktree |
| B | Find live's Postgres log (your own check) | the Supabase dashboard |
| C | The grantor read, a look at `public`, and Supabase's add-on setting (look only) | the Supabase SQL editor |
| C2 | Two rights are taken back, then one fresh sign-in | the Supabase SQL editor, then the browser |
| D | Apply 0012, as the foundation's own login | `~/tetsuapps/VehicleComparo` |
| K1 | One real change in the Ostiarch that is live now, and its Log line. **Never stop between D and K1** | the browser |
| D2 | VehicleComparo's older deployments are closed to visitors | Vercel, the browser |
| E | Publish the tag `v0.8.2` only | the foundation's 0.8.2 worktree |
| F | Both apps move their pin to `#v0.8.2`; Palimpath's own tests, green | `~/tetsuapps/VehicleComparo-r2`, and Palimpath's folder |
| G | A second look at `public`, then Palimpath's preflight, all green | the Supabase SQL editor, `~/tetsuapps/MapsInteractiveFun` |
| H | VehicleComparo's 0021 | `~/tetsuapps/VehicleComparo-r2`, then the browser |
| I | Set the daily job's password, **then** push `main`: Ostiarch redeploys, and you look | Vercel, the foundation, the browser |
| I2 | Run the daily job once, and see that it worked | Vercel, the Supabase SQL editor |
| K | The same change again, on the new Ostiarch | the browser |
| L2 | Sign-in stops leaning on VehicleComparo's addresses | Supabase, Google, the browser |
| L3 | VehicleComparo's resting page goes live. If D2 left the older deployments open, they are closed right after | `~/tetsuapps/VehicleComparo-r2`, then the browser |
| L1 | Back up VehicleComparo's data, and read it back | `~/tetsuapps/VehicleComparo-r2` |
| L4 | ⚠️ Its two keys stop working. **Can't be undone** | Vercel, Supabase, Anthropic |
| J | The outsider probe | Boswell, with your go |
| Next day | The daily job's first run by itself | the Supabase SQL editor |

**Follow the table from top to bottom.** The letters are names, not the order: K1 comes right after D, K comes before the L steps, and L1 comes after L3. (The "L1" to "L4" of "Migration safety (0.6.0)", far above, are other steps.)

**Why K1 comes right after D, and what it proves:** K1 is the first true test, through the live API, of point 2 above (the change path). Everything before it was proven on scratch. The Ostiarch that is live now already uses that path once D is done. So if live words its calls differently, every invite, role change and "leave" fails from D on, and nothing else would say so. K1 says so within minutes, while nothing is public yet. K asks the same again on the new Ostiarch.

**If K1 is refused,** go to "If every change in Ostiarch is refused (0.8.2)". The repair for that is ready, and it comes before D2 and E: nothing is published first. Then VehicleComparo is shelved another night, so that one night never carries both.

**Where you may stop:**
- **After C2, before D,** you can stop for the night, once C2's sign-in worked. Both sites work as before, and nothing is half done. Only don't run Palimpath's preflight until F: it would be red on its bridges line. Next time, start with step C again. Its `create_on_public` then no longer names `vehiclecomparo_owner`, and its `temporary_objects` has no `PUBLIC` line. Then go on to D.
- ⛔ **Never between D and K1.** They are one step in two parts.
- **After K1, or any step after it up to K,** you can stop for the night. VehicleComparo is still up, and its job still runs.
- **After L2,** VehicleComparo is up, but new sign-ins there don't work. Go on to L3, or put back the Supabase values you wrote down in L2.
- **After L3,** first close the older deployments, if D2 left them open. Then finish L1 if you can. L4 can wait for another day.
- **Once L3 is done, do the next-day look, even if L4 waits.** Ostiarch's job is then the only one.

### 0. Rehearse

```
! cd ~/tetsuapps/tekkster-foundation-0.8.2 && npm run test:scratch
```

*What this does:* builds a whole database on scratch, plays every migration up to 0012 in live's order, runs every check, and undoes everything. It takes about 25 minutes.
*What to look for:* `SCRATCH TESTS PASS`. A red cross outside a line that says `sabotage` means stop.
*Undo:* none needed. Nothing was saved.

### A. Bring in `main`, then check the release

**First, the private-words list.** The release check reads `.private-words`, a list kept out of git. Only the foundation's main folder has it; the 0.8.2 worktree doesn't. Check both by name:

```
! ls ~/tetsuapps/tekkster-foundation/.private-words ~/tetsuapps/tekkster-foundation-0.8.2/.private-words
```

*What this does:* lists the two paths by name only. It never shows what is inside.
*What to look for:* the main folder's path printed back, and "No such file or directory" for the worktree's. If the main folder's is missing too, stop and tell Boswell.

Then, **with your go**, copy it into the worktree:

```
! cp ~/tetsuapps/tekkster-foundation/.private-words ~/tetsuapps/tekkster-foundation-0.8.2/.private-words
```

*What this does:* puts a copy of the list in the worktree, still kept out of git there. Nothing is shown and nothing leaves the laptop.
*What to look for:* no output.
*Undo:* `rm ~/tetsuapps/tekkster-foundation-0.8.2/.private-words` removes the copy. The main folder's stays.

Then look at `main`. This changes nothing:

```
! cd ~/tetsuapps/tekkster-foundation-0.8.2 && git log --oneline -1 main
```

*What to look for:* `85c4da2 Design: a visual redesign of Ostiarch joins the later phase (look only)`. If it names another commit, `main` has moved since: stop and tell Boswell, so the newer `main` gets a look first.

Then bring in that commit, by its name, and check the release. **With your go:**

```
! cd ~/tetsuapps/tekkster-foundation-0.8.2 && git merge --no-edit 85c4da2 && npm run release:check
```

*What this does:* merges `main`'s last commit (85c4da2, docs only: one line in `docs/ostiarch-design.md` §7, "a visual redesign of Ostiarch joins the later phase") into `security-0.8.2`. So `main` can later move to the release in one step. Then it checks the release. Nothing leaves the laptop.
*What to look for:* `RELEASE CHECK PASS — ready to tag v0.8.2`.
*If it says* `RELEASE CHECK FAIL`: stop. Read Boswell the name of every item marked ❌, and the line under it. Don't go on to step D.
*Undo:* `git reset --hard ORIG_HEAD` puts the branch back to where it was just before the merge. Run it once, straight after the merge, and before step D only. Boswell says so before running it, because it throws work away.

### B. Find live's Postgres log (your own check)

In the Supabase dashboard: your project → **Logs** → **Postgres**. Find any line from the last hour, then try the search box with a word such as `error`.

*What this does:* nothing changes. It only makes sure you can reach the log before you need it.
*Why:* if step K1 is refused, the diagnosis reads the refused statement in this log. The repair page depends on it.
*What to look for:* you can see log lines, and the search works. If you can't find it, tell Boswell before step D.

### C. The grantor read (look only)

Two queries, one after the other. Both only read. Paste the first into the Supabase SQL editor and run it:

```sql
-- Foundation 0.8.2, the grantor read. Look-only: it reads the catalog and writes nothing.
set local search_path = '';
select jsonb_pretty(jsonb_build_object(
  'rights_on_guest_list_and_log', (select jsonb_agg(concat_ws(' | ', n.nspname || '.' || c.relname, x.privilege_type,
         case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end, 'given by ' || pg_get_userbyid(x.grantor))
         order by n.nspname, c.relname, 3, x.privilege_type)
     from pg_class c join pg_namespace n on n.oid = c.relnamespace, aclexplode(c.relacl) x
     where n.nspname || '.' || c.relname in ('foundation.members', 'public.members', 'foundation.change_log')
       and x.grantee <> c.relowner),
  'maintain_on_guest_list_and_log', (select coalesce(jsonb_agg(concat_ws(' | ', n.nspname || '.' || c.relname,
         case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end, 'given by ' || pg_get_userbyid(x.grantor))), '[]'::jsonb)
     from pg_class c join pg_namespace n on n.oid = c.relnamespace, aclexplode(c.relacl) x
     where n.nspname || '.' || c.relname in ('foundation.members', 'public.members', 'foundation.change_log')
       and x.privilege_type = 'MAINTAIN' and x.grantee <> c.relowner),
  'request_change_in_public', (select jsonb_agg(concat_ws(' | ', oidvectortypes(p.proargtypes), 'kind ' || p.prokind::text, 'owned by ' || pg_get_userbyid(p.proowner),
         case when p.proowner = (select nspowner from pg_namespace where nspname = 'foundation') then 'the owner of schema foundation' else 'NOT the owner of schema foundation' end))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'request_change'),
  'create_on_public', (select jsonb_agg(distinct w) from (
       select pg_get_userbyid(nspowner) || ' (owner)' as w from pg_namespace where nspname = 'public'
       union all
       select case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end
         from pg_namespace n, aclexplode(n.nspacl) x where n.nspname = 'public' and x.privilege_type = 'CREATE') h),
  'create_on_public_for_api_roles', (select jsonb_object_agg(r, has_schema_privilege(r, 'public', 'CREATE'))
     from unnest(array['anon', 'authenticated', 'service_role']) r),
  'master_may_step_into', (select jsonb_object_agg(r.rolname, pg_has_role(current_user, r.oid, 'SET'))
     from pg_roles r
     where r.rolname = 'vehiclecomparo_owner'
        or r.oid = (select c.relowner from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'foundation' and c.relname = 'members')),
  'names_shared_with_postgres', (select coalesce(jsonb_agg(s.line order by s.line), '[]'::jsonb) from (
       select concat_ws(' | ', 'function ' || p.proname || '(' || oidvectortypes(p.proargtypes) || ')', 'owned by ' || pg_get_userbyid(p.proowner)) as line
         from pg_proc p where p.pronamespace = 'public'::regnamespace
          and exists (select 1 from pg_proc b where b.pronamespace = 'pg_catalog'::regnamespace and b.proname = p.proname)
       union all
       select concat_ws(' | ', 'operator ' || o.oprname || '(' || format_type(o.oprleft, null) || ', ' || format_type(o.oprright, null) || ')', 'owned by ' || pg_get_userbyid(o.oprowner))
         from pg_operator o where o.oprnamespace = 'public'::regnamespace
          and exists (select 1 from pg_operator b where b.oprnamespace = 'pg_catalog'::regnamespace and b.oprname = o.oprname)) s),
  'create_on_extensions', (select jsonb_agg(distinct w) from (
       select pg_get_userbyid(nspowner) || ' (owner)' as w from pg_namespace where nspname = 'extensions'
       union all
       select case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end
         from pg_namespace n, aclexplode(n.nspacl) x where n.nspname = 'extensions' and x.privilege_type = 'CREATE') h),
  'names_shared_in_extensions', (select coalesce(jsonb_agg(s.line order by s.line), '[]'::jsonb) from (
       select concat_ws(' | ', 'function ' || p.proname || '(' || oidvectortypes(p.proargtypes) || ')', 'owned by ' || pg_get_userbyid(p.proowner)) as line
         from pg_proc p where p.pronamespace = to_regnamespace('extensions')
          and exists (select 1 from pg_proc b where b.pronamespace = 'pg_catalog'::regnamespace and b.proname = p.proname)
          and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
       union all
       select concat_ws(' | ', 'operator ' || o.oprname || '(' || format_type(o.oprleft, null) || ', ' || format_type(o.oprright, null) || ')', 'owned by ' || pg_get_userbyid(o.oprowner))
         from pg_operator o where o.oprnamespace = to_regnamespace('extensions')
          and exists (select 1 from pg_operator b where b.oprnamespace = 'pg_catalog'::regnamespace and b.oprname = o.oprname)
          and not exists (select 1 from pg_depend d where d.classid = 'pg_operator'::regclass and d.objid = o.oid and d.deptype = 'e')) s),
  'temporary_objects', (select jsonb_agg(concat_ws(' | ', case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end, 'given by ' || pg_get_userbyid(x.grantor)) order by x.grantee)
     from pg_database d, aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) x
     where d.datname = current_database() and x.privilege_type = 'TEMPORARY')
)) as look;
```

*What this does:* reads who holds which right on the guest list and on the Log, and who gave it. It also reads the functions named `request_change` in `public`, and who may create objects in `public`. Then it asks whether the master account may step into two owner roles. Then it looks for functions and operators in `public` that share a name with one of Postgres's own. It asks the same two things about `extensions`, the schema where Supabase keeps the database's add-ons. Last, it reads who may make temporary objects. The first line makes the query use Postgres's own functions only. It writes nothing.
*What to look for,* key by key:
- **`rights_on_guest_list_and_log`:** every line ends `given by foundation_owner`. The server's four rights on each guest-list object should be there (SELECT, INSERT, UPDATE, DELETE: read on 20 Dec 2026); 0012 takes them away. Other holders may be listed too, such as signed-in people's SELECT (`authenticated`) or `vehiclecomparo_owner`'s REFERENCES: what matters is the giver. **If any line names another giver, stop and tell Boswell.** 0012 would stop too, with nothing applied, naming that right. Whoever gave it takes it back first, as a step of its own.
- **`maintain_on_guest_list_and_log`:** `[]` (empty), or only lines ending `given by foundation_owner`. MAINTAIN is the right Postgres 17 added; 0012 takes it away from visitors, signed-in people and the server. If a line names another giver, stop and tell Boswell, as above.
- **`request_change_in_public`:** exactly one line: `text, text, jsonb | kind f | owned by foundation_owner | the owner of schema foundation`. Any other line means a second function by that name. Stop and tell Boswell: once 0012 is on, it would pause every change (the repair page's "A different sentence" says why).
- **`create_on_public`:** only `foundation_owner`, `vehiclecomparo_owner` and the master account, in any order. The master account may show as `postgres`, or as `pg_database_owner` (Postgres's name for whoever owns the database), once as a holder and once with `(owner)`. Scratch shows `foundation_owner`, `pg_database_owner`, `pg_database_owner (owner)` and `vehiclecomparo_owner`. **Any other name: stop before step D, and tell Boswell.**
- **`create_on_public_for_api_roles`:** `false` for all three: `anon`, `authenticated` and `service_role`. If any says `true`, stop and talk it through with Boswell before step D.
- **`master_may_step_into`:** `foundation_owner` and `vehiclecomparo_owner`, both `true`. The first owns the guest list: once 0012 is on, the identity check in step G works by stepping into it. The second owns VehicleComparo's tables: I2 and the backup (L1) read through it. **If either says `false` or is missing, or another name is there, stop before step D and tell Boswell.**
- **`names_shared_with_postgres`:** `[]` (empty). Any line at all: stop, and tell Boswell the line. It names the function or operator and its owner. Nothing after this step runs until you both know whose it is.
- **`create_on_extensions`:** only the master account and Supabase's own roles. Scratch shows `dashboard_user`, `postgres` and `postgres (owner)`. A name starting with `supabase_` is Supabase's too. **`PUBLIC`, `anon`, `authenticated`, `service_role`, or any name ending in `_owner` or `_deploy`: stop before step D, and tell Boswell.**
- **`names_shared_in_extensions`:** `[]` (empty). What belongs to an installed add-on isn't listed. Any line at all: stop, and tell Boswell the line.
- **`temporary_objects`:** before C2, one line starts with `PUBLIC`, and every line ends `given by postgres`. Scratch shows `PUBLIC`, `postgres` and `dashboard_user`. **If the `PUBLIC` line names another giver, stop before C2 and tell Boswell:** C2 couldn't take that right back.

**Then the second query.** It asks whether one of our apps' logins is in the group that Supabase lets install its privileged add-ons:

```sql
-- Foundation 0.8.2, step C's second query: who is in the group for Supabase's privileged add-ons. Read only.
set local search_path = '';
select current_setting('supautils.privileged_role', true) as the_group,
       (select bool_or(pg_catalog.pg_has_role(r.oid, to_regrole(nullif(current_setting('supautils.privileged_role', true), '')), 'MEMBER'))
          from pg_catalog.pg_roles r where r.rolname ~ '_(owner|deploy)$' and r.rolname !~ '^pg_') as our_logins_are_in_it;
```

*What to look for:* one row. `the_group` is `supabase_privileged_role`, and `our_logins_are_in_it` is `false`. Scratch gives the same answer, and there no login of ours got an add-on into `public`.
*Any other answer, or an empty one or `NULL`:* stop, and tell Boswell.
*Undo:* none needed. Nothing changes.

### C2. Take two rights back

This changes the live database: who may make things in it. No data is touched, and no site stops. Paste this into the Supabase SQL editor and run it, **with your go:**

```sql
-- Foundation 0.8.2, step C2: two rights are taken back. This changes the database.
begin;
revoke temporary on database postgres from public;
revoke create on schema public from vehiclecomparo_owner;
commit;
-- The read-back. It only reads.
select pg_catalog.has_schema_privilege('vehiclecomparo_owner', 'public', 'CREATE') as vehiclecomparo_makes_things_in_public,
       pg_catalog.has_database_privilege('public', 'postgres', 'TEMPORARY') as everyone_makes_temporary_objects,
       pg_catalog.has_database_privilege('vehiclecomparo_owner', 'postgres', 'TEMPORARY') as vehiclecomparo_makes_temporary_objects;
```

*What this does:* both rights go in one transaction: both, or neither. Then the last part asks the database whether they are really gone.
- **The first right:** everyone's right to make temporary objects (tables, types and functions that last for one connection). No site, migration, backup or daily job makes any.
- **The second right:** VehicleComparo's owner role's right to make things in the schema `public`. It needed that to move in. Its tables stay its own, and it reads and changes them as before. Its next migration, 0021 (step H), and 0021's undo only change rules on tables that are there already.
- **Who still can, and why that is right:** in `public`, the foundation (its doorways live there) and the master account. Temporary objects: the master account, and Supabase's own `dashboard_user`, which nobody logs in as.
- **Add-ons are Supabase's to allow.** On scratch, none of the 71 add-ons we tried went into `public` (with a real app's login, 22 December 2026). On 10 December Supabase still let an app's login install its privileged ones. Step C's second query reads live's setting. The same setting is a good sign, not a proof. Either way, the preflight's extensions line goes red and names any add-on that was added.

*What to look for:* one row, and all three columns say `false`.
*If a column says `true`:* the right is still there, because someone else gave it. **Stop before step D, and tell Boswell which column.**
*If it stops with an error:* nothing was changed. Copy the words to Boswell.

**Then look once more.** C2 stops new things from being made. It doesn't remove what is there already. A connection that was open before C2 keeps its temporary objects until it ends. This only reads:

```sql
-- Foundation 0.8.2, step C2's second look: temporary objects that are there already. Read only.
select count(*) as temporary_types from pg_catalog.pg_type t
  join pg_catalog.pg_namespace n on n.oid = t.typnamespace where n.nspname like 'pg\_temp\_%';
```

*What to look for:* `0`. (Every temporary table and view has a type of its own, so this counts them too.)
**And run step C's first query once more.** `names_shared_with_postgres` and `names_shared_in_extensions` are still `[]`.
*If one of the three is different:* stop before step D, and tell Boswell.

**Then sign in fresh, once.** Close every private window. Open a new one, go to `https://palimpath.tekkster.works` and sign in with Google.
*Why:* Supabase's own services, sign-in among them, lose the right to make temporary objects too.
*What to look for:* you are signed in, and Palimpath opens as usual.
*If it doesn't work:* run C2's undo, just below, and tell Boswell. Don't go on to D.

*Why now, before D:* from 0012 on, the preflight's checks expect both rights to be gone. And nothing is public yet.
*Undo,* **with your go.** The exact two rights, given back:

```sql
-- Foundation 0.8.2, step C2's undo: the two rights are given back. This changes the database.
begin;
grant temporary on database postgres to public;
grant create on schema public to vehiclecomparo_owner;
commit;
```

With 0012 on, a preflight on `#v0.8.2` is red after this undo, until C2 is done again.

### D. Apply 0012, as the foundation's own login

Only once C2's read-back said `false` three times, its second look was clean, and the fresh sign-in worked. First see which commit is about to be applied. This only reads:

```
! git -C ~/tetsuapps/tekkster-foundation-0.8.2 log --oneline -1 security-0.8.2
```

*What to look for:* one line that starts with a short code of letters and numbers. **Write that code down:** step E publishes exactly this commit. From here on, nothing more is committed on that branch.

Now apply it. This changes the live database. **With your go:**

```
! cd ~/tetsuapps/VehicleComparo && npm install --no-save "git+file://$HOME/tetsuapps/tekkster-foundation#security-0.8.2" && npm run db:foundation
```

*What this does:* puts 0.8.2 into VehicleComparo's folder for this one command, from this laptop's own copy of the branch (only what is committed on it). It doesn't change the folder's `package.json` (`--no-save`). Then it applies 0012, logged in as `foundation_deploy` (from `FOUNDATION_MIGRATE_DATABASE_URL`), and records 0.8.2 as the database's foundation version. 0012 is the last file, so no `--until` is needed.
*What to look for:* `✅ applied` for `0012_close_the_doors.sql`, then `Done: 1 applied now, …`, ending `database foundation version: 0.8.2 or newer.`
*If npm complains during the install:* stop, and copy its words to Boswell. Nothing was applied: the second half only runs once the install is done.
*If it stops with* `foundation 0012: the server must hold no right on the guest list, … (given by someone other than the table owner): …`: nothing was applied. Tell Boswell. The right it names is taken back by whoever gave it, then this step runs again. The same goes for the Log's message, `foundation 0012: nobody but its owner may lock the change log against writers, …`.
*Then put the folder back on its own pin:*

```
! cd ~/tetsuapps/VehicleComparo && npm install
```

*What to look for:* npm finishes without an error. This folder's own pin is an old one, `#v0.6.1`, so seeing that number again is right. The database keeps 0012.
*Undo:* none. **0012 is repaired forward, never undone** (see above).

⛔ **Don't stop here.** Go straight on to K1.

### K1. One real change in Ostiarch, straight after D

This runs on the Ostiarch that is live now, the old one (0.8.1). It already uses the changed path. **With your go,** as yourself, on People & Roles:
1. Give the made-up test account **Member** in Palimpath. It is on the guest list already, with no role.
2. Open the **Log**. The top line is that change, under your name, in your own time zone.
3. Click the same square again and press **Remove**. The Log gains a second line.

*What this does:* two real, logged changes through the live API: one given, one taken back. They leave nothing behind but the two Log lines, as every change does.
*What to look for:* both changes go through, and both lines are in the Log.
*If a change is refused:* nothing was changed, and reading keeps working. Two things follow:
- **Go to "If every change in Ostiarch is refused (0.8.2)",** just below these steps. The words there are `Not allowed: a change must be asked for directly, not from inside another statement.`, or one of the two other sentences on that page. **Don't start D2 or E:** the repair comes before anything is published.
- **C2 stays as it is.** It has no part in this, and the repair doesn't need either right.
- **VehicleComparo is shelved another night.** Don't start L2, L3, L1 or L4. The repair needs your attention whole. Keep both VehicleComparo folders and their settings files.

*Undo:* step 3 is the undo of step 1.

### D2. VehicleComparo's older deployments are closed to visitors

A deployment is one built copy of a site. Vercel keeps the older ones, and each has its own address. VehicleComparo's older ones still run the old site, and L3's resting page doesn't reach them. This step closes those addresses to visitors. It comes before E, so that they are closed before the release is public. If VehicleComparo's daily job can't get in with the setting on, the setting waits until right after L3: point 5 says how.

**1. Look at the setting.** In Vercel, open VehicleComparo's project → **Settings** → **Deployment Protection**. Write down what it says now. The exact labels may differ.

**2. If it is off, turn it on, with your go.** Choose the one that covers the deployments' own addresses and leaves the site's real address open. Vercel may call it "Standard Protection". Change it in this one project only, never for the whole account. If it is already on that way, change nothing.

**3. Try an older one.** Close every private window first: they share a sign-in while any of them is open. In **Deployments**, pick one from before tonight and copy its own address. Open it in a new private window.
*What to look for:* Vercel's own sign-in page. If you see VehicleComparo instead, go to "If 3 or 4 goes wrong", below.

**4. See that the real sites still answer.** In the same private window, open these three addresses:
- `https://vehiclecomparo.tekkster.works`
- `https://ostiarch.tekkster.works`
- `https://palimpath.tekkster.works`

*What to look for:* each shows its own sign-in page with the Google button, not Vercel's. Ostiarch and Palimpath are separate Vercel projects, so this setting shouldn't reach them.

**5. Only if you changed the setting: see that VehicleComparo's daily job still gets in.** It still keeps the database awake until L3. In VehicleComparo's project → **Observability** → **Cron Jobs**, open the **⋯** menu of `/api/keepalive` and choose **Run**, **with your go.** Then open ⋯ → **Log** straight away.
*What to look for:* **Status 200.** (Not tried yet: whether this setting lets the job through.)
*If it isn't 200:* the setting keeps the job out, and the job matters more tonight. This is the fallback:
- Put the setting back to what you wrote down, **with your go.**
- Run the job once more. It says **200** again. If it doesn't, stop before E and tell Boswell.
- Then go on to E. Write down: **"older deployments still open, close them right after L3"**. L3 has the step.

*What this does:* a visitor to an older deployment's own address meets Vercel's sign-in first. The database isn't touched.
*If 3 or 4 goes wrong:* if you changed the setting, do the undo at once. Then stop before E, and tell Boswell.
*Undo:* put the setting back to what you wrote down.

### E. Publish the tag `v0.8.2` only

Only once K1 went through. If K1 needed the repair, don't publish `v0.8.2` at all: publish `v0.8.3` only, as the repair page says.

Put the code you wrote down in step D in place of `THE-CODE-FROM-D`. **With your go:**

```
! cd ~/tetsuapps/tekkster-foundation-0.8.2 && git tag v0.8.2 THE-CODE-FROM-D && git push origin v0.8.2
```

*What this does:* gives the very commit step D applied the name `v0.8.2`, and sends only that name to GitHub (a public repository). `main` does not move yet, so Vercel builds nothing.
*What to look for:* the push lists `v0.8.2` only. If git says it can't resolve the name, nothing was tagged or sent: check the code and try again.
*Undo:* a pushed tag is never moved: a fix would be 0.8.3.

### F. Both apps move their pin to `#v0.8.2`

A pin is the line in an app's `package.json` that names the foundation version it uses. The lockfile (`package-lock.json`) records the exact copy that was installed.

**VehicleComparo, in `~/tetsuapps/VehicleComparo-r2`.** Its `package.json` already names `#v0.8.2`. Until now the folder borrowed the foundation from the folder next door. This installs the published release in its place, then shows which copy is there:

```
! cd ~/tetsuapps/VehicleComparo-r2 && npm install github:tetsupandoblox/tekkster-foundation#v0.8.2 && npm ls tekkster-foundation
```

*What to look for:* a line with `tekkster-foundation@0.8.2` and a `github.com` address. It has no `->` and no `invalid`. Those two mean the borrowed copy is still there: stop and tell Boswell.

Then check the app's types (whether its code fits together). This changes nothing outside the folder:

```
! cd ~/tetsuapps/VehicleComparo-r2 && npx next typegen && npx tsc --noEmit
```

*What to look for:* `✓ Types generated successfully`, and no line with `error` after it. The errors seen before tonight came from the borrowed copy, so they should be gone. If any are left, copy them to Boswell. Steps G to K don't depend on them, but L3 does: the site would not build.

Then, **with your go**, commit the lockfile. This saves the installed version on the branch, on this laptop only:

```
! cd ~/tetsuapps/VehicleComparo-r2 && git commit -m "Foundation 0.8.2" package.json package-lock.json
```

*What to look for:* git names the new commit and says at least `1 file changed`. L3 needs this commit: the site is built from the lockfile.

**Palimpath, in `~/tetsuapps/MapsInteractiveFun`:** the pin and its rehearsal's new steps, together. Palimpath's own session does it, **with your go**. In `package.json`, the ending `#v0.8.1` becomes `#v0.8.2`, then `npm install`. In the same commit go two steps in its rehearsal, C2's closing and then 0012, prepared beforehand on a local branch. (That session says which branch, and that its rehearsal passed on scratch.)

Then Palimpath's own tests, before its preflight. They run on this laptop only and reach no database:

```
! cd ~/tetsuapps/MapsInteractiveFun && npm test
```

*What to look for:* the last lines say `fail 0`. If a test about `LIVE_ORDER` is red, the pin landed without the rehearsal's new steps: stop, and tell Boswell. The preflight wouldn't show this.

*What this does:* each app's checks become 0.8.2's, which know the server's new rights. Neither app's site changes.
*Undo:* nothing was pushed. Boswell takes the pin commit back. On `#v0.8.1`, an app's preflight is then red on the server's rights line, as expected.

### G. Palimpath's preflight, all green

**First, look at `public` once more.** The preflight runs as the master account. So paste step C's first query into the SQL editor again, just before it. It only reads.
*What to look for:*
- **`names_shared_with_postgres` and `names_shared_in_extensions`** are both `[]`. Anything else: stop, don't run the preflight, and tell Boswell the line.
- **Three keys are shorter than in step C, and that is right.** `rights_on_guest_list_and_log`: 0012 took the server's rights away. `create_on_public`: `vehiclecomparo_owner` is gone. `temporary_objects`: the `PUBLIC` line is gone. If one of the last two still has that name, C2 wasn't done: do it now, then look again.

This runs Palimpath's live checks. They save nothing. Palimpath's own session runs it:

```
! cd ~/tetsuapps/MapsInteractiveFun && npm run preflight
```

**VehicleComparo's preflight doesn't run tonight, on purpose.** Step H says what proves its part instead.

*What to look for:* every line green. Any red line means stop and tell Boswell. The foundation version line says the database (`0.8.2`) is at least the app's (`0.8.2`). The identity check holds four lines new in 0.8.2:
- `the server (service_role) holds no right on the guest list, table or view` (it replaces the old "may read and change the guest list through public.members (4/4)")
- `no app code names a doorway that writes`
- `no app function runs SQL from a string`
- `every public function with a doorway's name belongs to the foundation`

The migration-safety check holds two more. They show that step C2 is in place:
- `no app role or visitor may create in public (the foundation may)`
- `no app role or visitor may make temporary objects`

If one of those two is red, it names who still may, and what to do: step C2. If it names anyone but `vehiclecomparo_owner` (first line) or everyone (second line), C2 won't change it: stop, and tell Boswell.

**How Palimpath shows them:** its preflight prints the identity check as one line with a count, `✅ db: identity (member IDs, directory, who am I): N checked, 0 failures`. A line's own words appear only if it goes red. So a green identity line with 0 failures means none of the four found anything wrong. Two of them, and part of the fourth, judge an app only once its objects were handed over to its own database owner. Before that they are green too, and say "not judged yet", which the count doesn't show. Live was handed over in December 2026, so tonight they do judge. It runs the identity check only when your `OWNER_EMAIL` has a Google sign-in record on live; otherwise that line is red and says `OWNER_EMAIL has no Google sign-in record`. (Not verified on live yet: read from Palimpath's code, and green on scratch.)

**A line about the keep-awake job** may be there too, if Palimpath's preflight has gained one by tonight. Then it is green as well. If there is no such line, nothing is wrong: I2 and the next-day look cover the job.
*Undo:* none needed.

### H. VehicleComparo's 0021

This changes the live database. It applies VehicleComparo's migration 0021, logged in as `vehiclecomparo_deploy`, the app's own login. It also sends the app's list of capability names, in the same transaction: both land, or neither does. **With your go:**

```
! cd ~/tetsuapps/VehicleComparo-r2 && npm run db:migrate
```

*What this does:* five rules about VehicleComparo's library now ask for its own capability, "Manage the library". Before, they asked for a person's role in Ostiarch itself.
*What to look for:* these three lines, after the list of files already applied:
- `✅ applied          0021_close_the_doors.sql`
- `✅ declared         1 new for vehiclecomparo (3 capabilities, 0 roles in access.ts), in the same transaction as the files`
- `Done: 1 applied now, 20 already there (18 from before the gate).`

**What proves it, without VehicleComparo's preflight.** That preflight stays off live while VehicleComparo rests: it waits for work that isn't built yet. Four other things prove 0021:
1. **The rehearsal.** 0021's behaviour was tested on the scratch database, and the rehearsal goes red if 0021 is missing.
2. **The output above.** It says 0021 was applied, and by which app's login.
3. **The live rules.** Paste this into the Supabase SQL editor. It only reads:

   ```sql
   -- Foundation 0.8.2, step H: VehicleComparo's five library rules. Look-only.
   set local search_path = '';
   select policyname,
          concat(qual, with_check) like '%manage_library%' as asks_vehiclecomparo,
          concat(qual, with_check) like '%can_administer%' as still_asks_ostiarch
   from pg_policies
   where schemaname = 'public'
     and policyname in ('settings_insert', 'settings_update', 'settings_delete', 'fields_update', 'vehicles_archive')
   order by policyname;
   ```

   *What to look for:* five rows. Each says `true`, then `false`.
4. **Ostiarch.** Open **App settings → VehicleComparo**. The table has "Manage the library", ticked for Admin. Don't tick or untick anything.

*If it is refused:* nothing was applied. Tell Boswell. The rest of the night doesn't depend on it. Until 0021 is on, make nobody an Admin of Ostiarch itself.
*Undo:* a ready undo exists. It goes in as the next number, 0022, and puts the five rules back as they were. This changes the live database, so **with your go:**

```
! cd ~/tetsuapps/VehicleComparo-r2 && cp supabase/undo/0021_undo.sql supabase/migrations/0022_undo_0021.sql && git add supabase/migrations/0022_undo_0021.sql && git commit -m "0022: undo 0021" && npm run db:migrate
```

It needs that folder's settings file, which L4 deletes. After L4, ask Boswell first.

### I. Set the job's password, then push `main`: Ostiarch redeploys, and you look

**The order matters: the password first, then the push.** A site keeps the settings it was built with. Pushed without the password, the new daily job would be refused every day, quietly.

**1. Make the password.** This prints 64 random letters and numbers on your screen. It saves them nowhere: not in a file, and not in the terminal's history. Run it in your **own terminal window**, not in the Claude Code chat, because the chat keeps what it shows:

```
openssl rand -hex 32
```

**2. Paste it into Vercel, and nowhere else, with your go.** Open the project `tekkster-foundation` (that is Ostiarch) → **Settings** → **Environments** → **Production** → **Environment Variables** → **Add Environment Variable**. The exact labels may differ.
- **Name:** `CRON_SECRET`
- **Value:** the 64 characters, with no space before or after.
- **Type:** Secret.
- **Use this new value,** not the one VehicleComparo has. Never paste it into a chat, a file or `.env.local`.

*What to look for:* the project now lists three names: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `CRON_SECRET`. If `CRON_SECRET` isn't listed, don't push.

Then type `clear` in your terminal, and close that window. You don't need the value again: if it is ever lost, make a new one the same way.

**3. Push.** This moves the foundation's `main` to the release and sends it to GitHub, a public repository. **With your go:**

```
! cd ~/tetsuapps/tekkster-foundation && git checkout main && git merge --ff-only security-0.8.2 && git push origin main
```

*What this does:* Ostiarch's Vercel project, `tekkster-foundation` (Root Directory `ostiarch`), builds from `main`, so this push starts its new build. The new build brings the daily job with it.
*What to look for:* the push lists `main`; the Vercel build says "Ready". Then open Ostiarch and look, without changing anything:
- **People & Roles:** the grid loads, with a column per app. Click a square in Palimpath: its panel opens, lists the roles, and closes with Escape.
- **+ Whitelist:** the form opens. Pick the app **Ostiarch**: every role but App owner is offered, because you are the platform owner. Close it with Cancel.
- **App settings → Ostiarch:** the capabilities table's caption reads "Tick a box to give that role the capability. …", and every role's row but the App owner's has tick boxes. Don't tick anything.
- **The privacy page** (`https://ostiarch.tekkster.works/privacy`): under Keys, it says Ostiarch holds one password, used once a day to wake the database.
- Nobody else sees the tick-on there, nor a role with powers in Ostiarch's lists. That half can't be seen from your account. It is proven on scratch and in the unit tests.

*If the build fails:* the old Ostiarch keeps serving, and VehicleComparo's job keeps the database awake. Stop and tell Boswell.
*Undo:* in Vercel, "Promote" the previous deployment. The database keeps 0012, which the old Ostiarch also works with.
⚠️ **After L3, this undo also removes the only keep-awake job.** The previous Ostiarch has no job, and by then VehicleComparo's is gone too. So after L3, fix forward instead. If you must promote the old one, put a job back the same day. A free database pauses after about a week without use, and every app stops with it.

### I2. Run the daily job once, and see that it worked

**What this step decides:** whether Ostiarch can take the daily job over. VehicleComparo may only rest after this passes.

**1. Look at the receipt.** Each run of the job writes its time in the database: that is the receipt. This reads it, and writes nothing. Paste it into the Supabase SQL editor, and note both answers:

```sql
-- Foundation 0.8.2: when the keep-awake job last ran. Look-only.
set local search_path = '';
set local role vehiclecomparo_owner;
select to_char(last_ping at time zone 'America/Los_Angeles', 'Dy DD Mon YYYY HH24:MI:SS') as last_run_pacific, pings as runs_so_far
from ops.keepalive_receipt;
```

(The third line borrows the role that owns the receipt, for this one look. The master account can't read it directly. If it says `permission denied`, stop and tell Boswell: step C's `master_may_step_into` is about this.)

**2. Run the job, with your go.** In Vercel, open the project `tekkster-foundation` → **Observability** → **Cron Jobs**. ("Cron" is the name for a job run by a clock.) `/api/keepalive` is listed there. In its row, open the **⋯** menu and choose **Run**. Nothing visible happens. The exact labels may differ.

**3. Look at its log straight away.** Same **⋯** menu → **Log**. Vercel keeps these lines for about an hour.

**4. Look at the receipt again,** with the same query as in 1.

*What to look for:* **both** of these. One alone isn't enough.
- The log line for `/api/keepalive` says **Status 200**.
- The receipt's time has moved to just now, and `runs_so_far` is one higher.

*If either is missing:* stop, and tell Boswell the status you saw. **Don't go on to L2 or L3: VehicleComparo stays up,** and its own job keeps the database awake.
- **Look at one setting first, whatever the status:** Vercel → `tekkster-foundation` → **Settings** → **Deployment Protection**. If it covers the site's real address, it can keep the job out. Tell Boswell what it says before you change it.
- **401:** the password isn't in Vercel, or it was added after the build. Set it, redeploy (Vercel → **Deployments** → the newest one's **⋯** menu → **Redeploy**), and run this step again.
- **502:** the job was let in, but the database didn't answer as expected.
- **A status starting with 3:** the request was sent somewhere else, so the job didn't run.

K may still run tonight: it doesn't depend on the job.
*Undo:* none needed. One extra run is harmless. So is the overlap: both sites have a daily job until L3.

### K. The same change again, on the new Ostiarch

K1 showed that the live API's calls are accepted. This shows that the new Ostiarch sends them the same way. **With your go,** do K1's three steps once more: give the test account **Member** in Palimpath, look at the **Log**, then press **Remove**.

*What to look for:* both changes go through, and the Log has two more lines.
*If a change is refused:* nothing was changed, and reading keeps working. Do as K1 says: go to "If every change in Ostiarch is refused (0.8.2)", and shelve VehicleComparo another night. `v0.8.2` is public by now, so the repair page's step 6 publishes `v0.8.3` after it.
*Undo:* **Remove** is the undo of **Member**.

### L2. Sign-in stops leaning on VehicleComparo's addresses

**Why this comes before L3:** Google needs a public homepage and a public privacy page for the sign-in that **every** app uses. Those may still be VehicleComparo's About and Privacy pages. They go dark at L3. So Google must point somewhere else first.

**1. See that the two new pages are public.** Close every private window first. Then open a new one, and open both addresses in it, signed out:
- `https://tekkster.works/about`
- `https://tekkster.works/privacy`

*What to look for:* "About Palimpath" at the first, and "Privacy, in plain English" at the second. If either asks for a sign-in or shows an error, stop there: change nothing here, and don't go on to L3.

**2. Look, and write the old values down.** Change nothing yet. Write them in a private note outside every project folder. The exact labels may differ.
- **Supabase** → the shared project → **Authentication** → **URL Configuration:** the **Site URL**, and every line under **Redirect URLs**.
- **Google Cloud** (`console.cloud.google.com`) → the project made for VehicleComparo → **Google Auth Platform** → **Branding:** the homepage link and the privacy policy link.

*What to look for:* Redirect URLs holds these three. The other apps need them:
- `https://ostiarch.tekkster.works/**`
- `https://palimpath.tekkster.works/**`
- `https://tekkster.works/**`

If one is missing, or a line uses `*` in place of an app's name, tell Boswell before you change anything.

**3. Change them, one at a time, with your go.** Change a value only if it is VehicleComparo's. If it already names something else, leave it and tell Boswell.

| Where | What | New value |
|---|---|---|
| Supabase | Site URL (where sign-in sends people when no other address fits) | `https://tekkster.works` |
| Supabase | Redirect URLs: each line with `vehiclecomparo` in it | remove the line |
| Google, Branding | Homepage link | `https://tekkster.works/about` |
| Google, Branding | Privacy policy link | `https://tekkster.works/privacy` |

- **Why `/about` for the homepage:** `https://tekkster.works` by itself leads to a sign-in page. Google needs one that anyone can open.
- **Leave every `localhost` line.** Those wait for another day.
- ⛔ **Don't touch anything else in Google.** The project, its sign-in client and the client's redirect address serve every app.
- Google may say the change needs a review. Sign-in keeps working meanwhile. If Google **refuses** an address, put the old one back, and stop before L3.

**4. Sign in fresh, twice.** Private windows share a sign-in while any of them is open, so close them all each time.
- Close every private window first. Open a new one, go to `https://ostiarch.tekkster.works` and sign in with Google.
- Close every private window again. Open a new one, go to `https://palimpath.tekkster.works` and sign in with Google.

*What to look for:* both sign-ins end inside the app you asked for: Ostiarch's Apps page, then Palimpath's map.
*Undo:* put back the old values you wrote down, then sign in fresh again, as in 4. If a sign-in fails, do this at once, and stop before L3.

### L3. VehicleComparo's resting page goes live

**Only if I2, K and L2 all passed.** This sends VehicleComparo's branch to GitHub as its new `main`, and Vercel builds it. From then on every page answers "VehicleComparo is resting". **With your go:**

```
! cd ~/tetsuapps/VehicleComparo-r2 && git push origin security-r2:main
```

*What this does:* the site stops serving its pages, forms and background jobs. Its own daily job stops too: Ostiarch's runs from now on. The data isn't touched.
*What to look for:* the push lists `security-r2 -> main`, and VehicleComparo's Vercel build says "Ready". If the push is refused, `main` has something the branch lacks: stop and tell Boswell. If the build fails, the old site stays up, and so does its job: stop here. To sign in there again, also put back the Supabase values you wrote down in L2.

**Right after "Ready", look at the live page.** Open `https://vehiclecomparo.tekkster.works`. It says "VehicleComparo is resting" and "This site is switched off for now. Its data is kept.", with a link to Ostiarch.

Then this asks two of its addresses for their status and headers (the notes a site sends along with a page). It only reads:

```
! curl -sI https://vehiclecomparo.tekkster.works/ https://vehiclecomparo.tekkster.works/about
```

*What to look for,* twice, once for each address:
- The first line says `503`. That means "not available for now", and it is right.
- `content-security-policy: frame-ancestors 'none'`
- `x-frame-options: DENY`
- `x-content-type-options: nosniff`
- `referrer-policy: strict-origin-when-cross-origin`
- `strict-transport-security: max-age=63072000; includeSubDomains`

If a header is missing, tell Boswell before L4. So far they were only seen on a local run. A longer address that ends in `/`, such as `/about/`, first gets a redirect (`308`). That is normal.

**Then look at the job lists.** In Vercel, VehicleComparo's project → **Observability** → **Cron Jobs** lists no job. `tekkster-foundation` still lists `/api/keepalive`.

**Only if D2 left the older deployments open: close them now, before L1.** VehicleComparo's own job is gone, so nothing needs to get in any more. **With your go,** do D2's points 2, 3 and 4 again:
- Turn on **Deployment Protection** in VehicleComparo's project only.
- Close every private window. Open an older deployment's own address in a new one: Vercel's own sign-in page.
- Open the three real addresses. Ostiarch and Palimpath show their own sign-in page, and VehicleComparo shows its resting page.

*What to look for:* all three as said. If an older deployment still shows VehicleComparo, stop before L1 and tell Boswell: it could still change the data while the backup is made.

*Undo, before L4:* in Vercel, "Promote" VehicleComparo's previous deployment. The old site and its job come back. To sign in there again, also put back the Supabase values you wrote down in L2. *After L4,* the old site would come back without its two keys. Follow "How to bring it back, in order" in VehicleComparo's `docs/shelved.md` instead.

### L1. Back up VehicleComparo's data, and read it back

**Why now:** VehicleComparo's site can't change the data any more. It rests since L3. Its older deployments are closed to visitors since D2, or since the end of L3 if D2 left them open. If neither was done, stop: close them first. Wait five minutes after that, so that anything it had already started has ended. (The step is called L1, but it comes after L3.)

This copies VehicleComparo's 12 tables, its two bookkeeping tables and its row rules into a new folder on this laptop. It reads the live database and changes nothing there. Run it in your **own terminal window:**

```
cd ~/tetsuapps/VehicleComparo-r2 && npm run backup
```

*What this does:* it writes the files, reads every one back from the disk, and compares each with the database's own count. Only then does it say "complete". The folder is `~/tetsuapps/vehiclecomparo-backup-<date-time>`.
*What to look for:* 15 lines like `✅ public.vehicles: 6 rows`. Then three short lines: one starts `BACKUP COMPLETE`, one says what is not in it, and one names the folder. The last line is about photos:
- `The photo bucket is empty: no photos to download.` Go on.
- **A line with ⚠️, a number, and `IN THE BUCKET, AND NOT IN THIS BACKUP`:** stop before L4. The photos must be downloaded first. Tell Boswell.

⛔ **Anything else means stop. Delete no key.**
- **`❌ BACKUP FAILED: …`,** or any other ❌: tell Boswell the line. Nothing in the database was changed.
- **Nothing happens for a few minutes:** press Ctrl-C, delete no key, and try again.

Then look at the folder yourself. This lists the files by name, and shows nothing inside them:

```
! ls ~/tetsuapps/vehiclecomparo-backup-*/
```

*What to look for:* 15 files ending `.jsonl`, and `manifest.json`. **No `INCOMPLETE.txt`:** a folder that has it didn't finish, so don't rely on it. If you tried more than once there is more than one folder: one of them must be complete.

⚠️ **The folder holds real people's data.** Keep it private. Never put it in a git repository.
*Undo:* none needed. Keep the folder.

### L4. The two keys stop working

⚠️ ⚠️ ⚠️ **THIS CAN'T BE UNDONE.** A deleted key never works again. A new one can be made, but it is a different key.

**Start only if** I2, K, L2, L3 and L1 all passed, the older deployments are closed, the backup says `BACKUP COMPLETE`, and no photos are left to download.

**The two keys:** VehicleComparo's secret key for the shared Supabase project, `SUPABASE_SECRET_KEY`, and its AI key from Anthropic, `ANTHROPIC_API_KEY`.

**1. Look for either key in every other Vercel project.** Look at names only. Never show a value. In Vercel, open each project except VehicleComparo's → **Settings** → **Environments** → each environment → **Environment Variables**. The exact labels may differ.

*What to look for:*
- `tekkster-foundation` has three names: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `CRON_SECRET`.
- Palimpath's project has two: `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
- No other project has `SUPABASE_SECRET_KEY`, `ANTHROPIC_API_KEY`, or any other name with `SECRET_KEY`, `SERVICE` or `ANTHROPIC` in it.

**If one does, stop. Delete nothing.** Tell Boswell the project and the name.

**2. Reminder: VehicleComparo's older deployments must still be closed** (since D2, or since the end of L3). Open one again in a new private window, as in D2: Vercel's own sign-in page, not VehicleComparo. The old site also uses the public key, which keeps working after tonight. If you see VehicleComparo, stop and tell Boswell.

**3. ⚠️ Delete the Supabase secret key, with your go.** In Supabase, open the shared project, not the scratch one → **Project Settings** → **API Keys** → **Secret keys**. Delete the secret key VehicleComparo uses.
- ⛔ **Leave the publishable key.** Every app signs in with it.
- If there is more than one secret key, stop and tell Boswell their names, never their values.

**4. Open Ostiarch and Palimpath again.** Reload both, signed in. *What to look for:* Ostiarch's People & Roles loads its grid, and Palimpath's map loads. If either fails, tell Boswell at once.

**5. ⚠️ Delete VehicleComparo's Anthropic key, with your go.** At `platform.claude.com` → **API Keys**, delete the key made for VehicleComparo.

*If only one of the two gets deleted tonight:* nothing breaks. They don't depend on each other. Do the other one later.

**6. ⚠️ Delete one settings file, with your go.** This removes the settings file of the release folder only. It can't be undone:

```
! rm ~/tetsuapps/VehicleComparo-r2/.env.local
```

*What to look for:* no output.

⛔ **`~/tetsuapps/VehicleComparo/.env.local` STAYS.** It is a different file, in the usual folder. The foundation's database steps run from there, and so does the repair in the next section. It holds the login they need. It stays until these steps name another home for it.

**Never delete these, tonight or later:**
- **The Google project, or its sign-in client.** It was made for VehicleComparo, but every app signs in through it.
- **The shared Supabase project.** It may still carry VehicleComparo's name. It holds every app's data.
- **VehicleComparo's row in Ostiarch.** Its roles hang from that row.

**And keep `vehiclecomparo.tekkster.works` attached to its Vercel project.** The shared sign-in cookie reaches every tekkster.works address, so each address must stay in our hands. VehicleComparo's `docs/shelved.md` says what to do first if that project is ever deleted.

*What this does:* the site was already resting. Now its two private keys open nothing either, wherever a copy may be.
*Undo:* **none.** VehicleComparo's `docs/shelved.md` says how to make new keys if it ever comes back.

### J. The outsider probe

Boswell shows you the exact list first, then runs it **with your go.** It is the same set of signed-out requests as on 19 Dec 2026, about 25 of them, with the new ones named below. No sign-in, and no writes.

*What to look for:*
- **The database API,** with the public key, reads nothing and writes nothing.
- **Ostiarch:** each protected page sends you to sign in. `/api/keepalive` without the password answers **401**, and an address below it, such as `/api/keepalive/x`, sends you to sign in.
- **VehicleComparo's address:** pages, `/api/keepalive` and `/api/fill` all answer **503** with the resting page.
- **One old VehicleComparo deployment address:** Vercel's own sign-in, not the old site.
- **All three sites** (Ostiarch, Palimpath and VehicleComparo) send the five security headers listed at L3.

*If anything else answers:* tell Boswell before you close the evening.
*Undo:* none needed.

### Next day. The daily job's first run by itself

**Why:** I2 proved the job works when you press Run. Only the clock can prove the schedule.

**This look counts only once L3 is done.** Until then VehicleComparo's job runs in the same hour, and moves the same receipt. So if you stopped after I2 but before L3, look at Ostiarch's own job instead: Vercel → `tekkster-foundation` → **Observability** → **Cron Jobs** → **⋯** → **Log**, for **Status 200**. Vercel keeps those lines for about an hour, so look at 8 am Pacific in winter, 9 am in summer. Then come back to the look below the morning after L3.

**When:** after 9 in the morning, Pacific. The job is set for 15:00 UTC (7 am Pacific in winter, 8 am in summer), and Vercel may start it up to an hour later.

Paste this into the Supabase SQL editor. It is I2's query again, and it only reads:

```sql
-- Foundation 0.8.2: when the keep-awake job last ran. Look-only.
set local search_path = '';
set local role vehiclecomparo_owner;
select to_char(last_ping at time zone 'America/Los_Angeles', 'Dy DD Mon YYYY HH24:MI:SS') as last_run_pacific, pings as runs_so_far
from ops.keepalive_receipt;
```

*What to look for:* today's date, at a time after the job was due, and `runs_so_far` higher than when you last looked.
*If the time is still last night's:* the clock didn't start the job. It isn't urgent the same hour: a free database pauses only after about a week without use. Run the job by hand as in I2, and tell Boswell the same day.
*From then on:* if Palimpath's preflight has a line about the keep-awake job, that line watches it. If it doesn't have one yet, nothing watches the job by itself: repeat this look every few days until it does.
*Undo:* none needed.

## Foundation 0.9.0: going live

Written on 25 December 2026, before the live steps. Each step marked **with your go** waits for it, and one go covers one step. Release day is a sitting: Boswell narrates each step before you run it.

**What this is:** a release of the shared sign-in. It makes five things true:
1. **A guest is recognised when this session began with a provider sign-in.** Today that is Google.
2. **All the Google sign-ins on an account carry one address,** and Google has verified it on at least one of them.
3. **A new account comes from a Google sign-in whose address is on the guest list** (migration 0014).
4. **A leaver's sign-in records are deleted in the same transaction as the leaving,** and at no other moment.
5. **`db:roles setup` leaves the live sign-in functions as they are,** unless you tell it to change them.

Guests should notice nothing.

**Words used here:**
- **The session rule:** the function `foundation_signin.my_verified_email()`. Every "who am I" in every app goes through it.
- **The hook:** the function `foundation.hook_before_user_created`. Supabase asks it before it makes a new account.
- **An undo:** a block to paste that puts one function back as 0.8.2 had it.

**Pick a quiet day, with more than an hour free.** One step waits an hour for a session to be renewed.

**Read it on this laptop:** `~/tetsuapps/tekkster-foundation-0.9.0/docs/database.md`. It isn't on GitHub until step L7. After L7: the same page in `~/tetsuapps/tekkster-foundation`, and on GitHub.

⛔ **From L1 until L8 is done, nobody runs `db:roles setup`,** from any folder. The app folders still hold 0.8.2, and its setup would put 0.8.2's rule back without a word. Tell whoever works on the separation of the databases. Nobody runs Palimpath's preflight in that time either, until L8 says so. It is red then, because its older made-up visitors don't say how they signed in. The preflight in `MapsInteractiveFun-list` and `MapsInteractiveFun-converter` is red after L1 too, and isn't run, until they take in Palimpath's `main` after L8. VehicleComparo's preflight isn't run on live either, and L8 doesn't change that: its folder stays on an older version.

**The order at a glance:**

| Step | What happens | Where |
|---|---|---|
| Before | Look, rehearse, and check the release | the Supabase dashboard, the 0.9.0 worktree, Palimpath's folder |
| L0 | Get ready. Nothing changes | the browser, the Supabase SQL editor |
| L1 | ⚠️ The session rule goes on | the Supabase SQL editor |
| L2 | At once: the session you already have still works. **Never stop between L1 and L3** | the browser |
| L3 | A fresh sign-in works, in all three apps | the browser |
| L4 | ⚠️ Merge on the laptop, then apply 0014 | the foundation's main folder, `~/tetsuapps/VehicleComparo` |
| L5 | Put VehicleComparo's folder back | `~/tetsuapps/VehicleComparo` |
| L6 | More than an hour after L1: a renewed session still works | the browser |
| L7 | ⚠️ Publish. **Can't be taken back** | the foundation's main folder |
| L8 | ⚠️ Palimpath's pin, then its preflight, all green | `~/tetsuapps/MapsInteractiveFun` |

(The "L1" to "L4" of "Migration safety (0.6.0)" and of "Foundation 0.8.2: going live" are other steps.)

**Why this order:** the rule goes on first, then the release. The pins come last, so no app folder has the new setup before the rule is on.

**Which Supabase project.** The dashboard holds several. **Before you paste anything, check the project's name at the top of the page.** At the top it must say `vehiclecomparo`: it still carries that app's name, but all apps sign in with it. Not `tekkster-scratch`, and no other project. Each new window needs this check.

### If people are locked out: the way back

**How you can tell.** You are signed in, but the page says **"Not on the guest list"**, and the line **"You signed in as …" is missing**. That is the session rule not recognising you. (If that line is there, it is something else: the address isn't on the list.)

**One guest, or everybody?** Can you get in yourself, and is only one guest out? Then don't run undo A. Run look 2, and tell Boswell. Undo A is for when you, or several people, are out.

**You need none of our apps for this.** The Supabase dashboard has its own sign-in. **If you, or several people, are out: undo first, ask why afterwards.**

**The way back from each step:**

| After | Way back |
|---|---|
| L0 | None needed. Nothing changed |
| L1, L2, L3 | Undo A. Then stop: don't start L4, and don't merge. Before you try again on another day, run undo C as well. Then L0's look says `true` three times again |
| L4, L5, L6 | Undo A if you, or several people, are locked out. Undo B if only a new guest is refused. Then don't do L7 or L8. `main` stays unpushed until you and Boswell decide. The recorded version stays 0.9.0, and that harms nothing |
| L7 | Undo A or undo B, as above: they work the same. If only Ostiarch's new build is wrong, press "Promote" on the previous deployment in Vercel. What is published can't be taken back: a fix is a new version |
| L8, and any day after | Can you get in yourself, and is only one guest out? Then don't run undo A. Run look 2, and tell Boswell. Undo A is for when you, or several people, are out. If only a new guest is refused: undo B. If only Palimpath's checks are wrong: Palimpath's session takes back the merge and the pin together. The site isn't affected; its preflight is then red against the new rule, and nobody runs setup until 0.9.0 is back |

#### Undo A: the session rule

*When:* you, or several people, are locked out. Not for one guest alone. Paste this into the Supabase SQL editor, in place of what is there, and run it. It works at once, in every app.

```sql
-- Foundation 0.9.0, undo A: the session rule goes back to 0.8.2's. This changes the database.
begin;
create or replace function foundation_signin.my_verified_email()
returns text language sql stable security definer set search_path = '' as $$
  select lower(trim(i.identity_data ->> 'email'))
  from auth.identities i
  where i.user_id = auth.uid()
    and i.provider in ('google', 'azure')
    and coalesce((i.identity_data ->> 'email_verified')::boolean, false)
  order by i.created_at, i.id
  limit 1
$$;
commit;
select prosrc not like '%amr%' as the_old_rule_is_back from pg_proc
where oid = 'foundation_signin.my_verified_email()'::regprocedure;
```

*What this does:* puts one function back, the session rule. Leaving and the hook stay as they are.
*What to look for:* one row that says `true`. Then reload Ostiarch: you are in.
*If you see an error:* check the project's name. At the top it must say `vehiclecomparo`: it still carries that app's name, but all apps sign in with it. Then run the whole block once more. Running it twice does no harm. If the error stays, copy its words to Boswell, and keep the window open.
*If it says `true` and you are still out:* the cause is something else. Tell Boswell.

#### Undo B: the hook

*When:* a **new** guest, who is on the list, is refused at their first Google sign-in. Only then. Everyone who signed in before is unaffected. Paste it in place of what is there, and run it:

```sql
-- Foundation 0.9.0, undo B: the hook goes back to 0.8.2's. This changes the database.
begin;
set local role foundation_owner;
create or replace function foundation.hook_before_user_created(event jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from foundation.members m
             where m.email = lower(trim(event -> 'user' ->> 'email'))) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'This account is not on the guest list.'));
end $$;
commit;
select prosrc not like '%provider%' as the_old_hook_is_back from pg_proc
where oid = 'foundation.hook_before_user_created(jsonb)'::regprocedure;
```

*What this does:* puts one function back, the hook. The second line steps into the role that owns it, and `commit` steps out again.
*What to look for:* one row that says `true`. Then the new guest tries again.
*If you see an error:* nothing changed. Copy its words to Boswell.
*Afterwards:* a new migration, with the next free number, writes down what is true. 0014 itself is never edited.

#### Undo C: leaving

*When:* someone tries to leave the guest list, and it fails with `that member is not a former guest`. Nobody is locked out, and that person is still a guest. It is also run after undo A, before a new try at L1. Paste it in place of what is there, and run it:

```sql
-- Foundation 0.9.0, undo C: leaving goes back to 0.8.2's. This changes the database.
begin;
create or replace function foundation_signin.forget_sign_in_records(member uuid, email text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  leaver_email constant text := lower(trim(forget_sign_in_records.email));
begin
  if leaver_email is null or leaver_email = '' then
    raise exception 'forget_sign_in_records: no address given';
  end if;
  if not exists (select 1 from foundation.members m
                 where m.id = forget_sign_in_records.member and m.left_at is not null) then
    raise exception 'forget_sign_in_records: that member is not a former guest';
  end if;
  if exists (select 1 from foundation.members m
             where m.email = leaver_email and m.left_at is null) then
    raise exception 'forget_sign_in_records: that address belongs to a current guest';
  end if;

  delete from auth.users u
  where exists (select 1 from auth.identities v
                where v.user_id = u.id
                  and coalesce(v.provider in ('google', 'azure')
                               and (v.identity_data ->> 'email_verified')::boolean
                               and lower(trim(v.identity_data ->> 'email')) = leaver_email, false))
    and not exists (select 1 from auth.identities i
                    where i.user_id = u.id
                      and lower(trim(coalesce(i.identity_data ->> 'email', ''))) is distinct from leaver_email);
  delete from auth.identities i
  where lower(trim(i.identity_data ->> 'email')) = leaver_email
    and exists (select 1 from auth.identities v
                where v.user_id = i.user_id
                  and coalesce(v.provider in ('google', 'azure')
                               and (v.identity_data ->> 'email_verified')::boolean
                               and lower(trim(v.identity_data ->> 'email')) = leaver_email, false));
end $$;
commit;
select prosrc like '%m.left_at is not null%' as the_old_leaving_is_back from pg_proc
where oid = 'foundation_signin.forget_sign_in_records(uuid, text)'::regprocedure;
```

*What this does:* puts one function back, the one that deletes a leaver's sign-in records. The session rule and the hook stay as they are.
*What to look for:* one row that says `true`. Then that person tries to leave again.
*If you see an error:* nothing changed. Copy its words to Boswell.
*If Supabase warns about a destructive query:* that is the function's own `delete` text. Pasting it deletes nothing. Check that the first line says `undo C`, then confirm.
*The same words about someone who left earlier are right.* They mean: this is not the moment of their leaving, so nothing is deleted. No undo is needed.

#### After an undo: what is red, and what setup does

**Red lines in a 0.9.0 preflight are right after an undo.** They say that the live function isn't this version's. With 0014 on:

| After | These lines of the identity check are red |
|---|---|
| Undo A | `who am I: a member whose session didn't begin with a provider sign-in is nobody`, `who am I: a member whose session doesn't say how it began is nobody` and `the two sign-in functions are exactly this version's` |
| Undo B | `both bouncers refuse a listed address without a Google sign-in` |
| Undo C | `the two sign-in functions are exactly this version's` |

**Between L1 and L4 these four lines say `not judged yet`.** They are green then, and that proves nothing about the new rule. They judge once 0014 is on.

**What `db:roles setup` does, from a folder on 0.9.0:**

| When | Setup |
|---|---|
| Before L1 | Stops, and names both functions |
| After L1, and after L4 | Goes on, and leaves both as they are |
| After undo A | Stops, and names `foundation_signin.my_verified_email` |
| After undo B | Goes on. It never touches the hook |
| After undo C | Stops, and names `foundation_signin.forget_sign_in_records` |

When it stops, it has written nothing. Don't add `--change-sign-in-rule` after an undo: that would take the undo back.

### Before the day

Boswell runs these, and you say go. Nothing here changes the live database.

**Both apps' button tests are green:** the one in Palimpath and the one in Palingaea that hold which sign-in buttons can appear. Each runs with its app's `npm test`.
*If one is missing or red:* stop. L7 publishes a page that says they are there.

**First, four looks.** Check the project's name first. At the top it must say `vehiclecomparo`: it still carries that app's name, but all apps sign in with it. The looks show counts, method names and times, and no name or address.

**Look 1: the sessions.** Paste into the SQL editor and run:

```sql
-- Foundation 0.9.0, look 1: how sessions began. Look-only: counts, no names.
select exists (select 1 from auth.mfa_amr_claims c
               where c.session_id = s.id and c.authentication_method = 'oauth') as began_with_a_provider,
       coalesce(s.refreshed_at, s.created_at at time zone 'utc')
         > (now() at time zone 'utc') - interval '30 days' as used_in_the_last_30_days,
       count(*) as sessions
from auth.sessions s group by 1, 2 order by 1, 2;
```

*What this does:* counts the sessions by how they began.
*What to look for:* no row that says `false` and then `true`.
*If there is one:* stop. The reason must be known first.
*If you see an error about a missing table or column:* stop, and tell Boswell. Supabase doesn't document this table.

**Look 2: the accounts.** Paste into the SQL editor, in place of what is there, and run:

```sql
-- Foundation 0.9.0, look 2: how many addresses each account's Google sign-ins carry. Look-only: counts, no names.
with a as (
  select u.id,
         count(i.id) as google_sign_ins,
         count(distinct coalesce(lower(trim(i.identity_data ->> 'email')), '')) filter (where i.id is not null) as addresses,
         coalesce(bool_or((i.identity_data ->> 'email_verified') = 'true'), false) as verified
  from auth.users u left join auth.identities i on i.user_id = u.id and i.provider = 'google'
  group by u.id)
select count(*) as accounts,
       count(*) filter (where google_sign_ins = 0) as without_google,
       count(*) filter (where addresses > 1) as with_two_addresses,
       count(*) filter (where google_sign_ins > 0 and not verified) as not_verified
from a;
```

*What this does:* counts the accounts that the session rule wouldn't recognise.
*What to look for:* the last three numbers are `0`.
*If one isn't:* stop. Somebody may lose access. You and Boswell find out who, and not in a file.

**Look 3: the dashboard.** In Supabase → Authentication, open the sign-in settings, and then Hooks.
*What to look for:* Google is the only provider that is on. "Allow manual linking" is off. The only hook is "Before User Created": there is no "Custom Access Token" hook.
*If one differs:* stop, and tell Boswell which.

**Look 4: a real session, new and renewed.** Boswell makes a temporary page in Palimpath's folder, on this laptop only. It is never committed. In your own terminal window, without a `!`:

```
cd ~/tetsuapps/MapsInteractiveFun && npm run dev
```

Then open `http://localhost:3100/session-look` in the browser, and sign in with Google.
*What this does:* shows how this session began, when its token (its proof of sign-in) was made, and whether the live database recognises it.
*What to look for:* `object: oauth` or `word: oauth`, and `"recognised": true`. Write down `tokenMade`. **Reload the page more than an hour later:** `tokenMade` is a newer time, and `oauth` is still there.
*When you have both looks:* stop `npm run dev` with Ctrl+C in its window. L0 starts it again.
*If it shows anything else:* stop. Don't go live.
*If Google brings you to a live site instead:* stop. The laptop's address isn't on Supabase's redirect list. Whether to add it for a day is your choice.

**Then the rehearsals:**

| What runs | What to look for |
|---|---|
| `npm test` and `npm run test:scratch`, in `~/tetsuapps/tekkster-foundation-0.9.0` | `fail 0`; `SCRATCH TESTS PASS` |
| Palimpath's `npm test`, on its branch for 0.9.0 | `fail 1`, and it is only `VERSION is the installed foundation, which is the package.json pin …`. It turns green at L8 |
| Palimpath's `npm run rehearse`, on the same branch | `REHEARSAL PASS` |
| `npm run release:check`, in `~/tetsuapps/tekkster-foundation-0.9.0` | `RELEASE CHECK PASS — ready to tag v0.9.0` |

**On the live day, before the release check,** Boswell sets the date of 0.9.0 in `CHANGELOG.md`, and commits it on the branch. It says `(date of the live day)` until then.

The release check needs its copy of `.private-words`, as in step A of "Foundation 0.8.2: going live", with `tekkster-foundation-0.9.0` as the folder.

*If anything else shows:* stop. Live is untouched.
⛔ **Nothing is merged into `main` yet:** any push would publish it. If something else goes into `main` after these rehearsals, the branch takes it in, and they run again.

### L0. Get ready

Nothing changes in this step, on a first try. It has four parts. On a second try, after an undo A, the third part may ask for undo C. That one does change live. If L6 had passed already, the temporary page is gone: Boswell makes it again first.

**One.** In your own terminal window, without a `!`. It keeps running until L6, where you stop it with Ctrl+C:

```
cd ~/tetsuapps/MapsInteractiveFun && npm run dev
```

Then open `http://localhost:3100/session-look` in a **normal** browser window, not a private one, and sign in.
*What to look for:* `oauth`, and `"recognised": true`. **Write down `tokenMade`.** Leave the page open until L6.

**Two.** In the same browser, open Ostiarch's **People & Roles**, signed in. Leave it open too.

**Three.** Open the Supabase SQL editor in a second window. **Check the project's name.** At the top it must say `vehiclecomparo`: it still carries that app's name, but all apps sign in with it. Then paste this and run it:

```sql
-- Foundation 0.9.0, step L0: what is live now. Look-only.
select p.proname as function,
       case p.proname
         when 'my_verified_email' then p.prosrc like '%order by i.created_at, i.id%'
         when 'forget_sign_in_records' then p.prosrc like '%m.left_at is not null%'
         when 'hook_before_user_created' then p.prosrc like '%not on the guest list%' and p.prosrc not like '%provider%'
       end as as_expected
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'foundation_signin' or (n.nspname = 'foundation' and p.proname = 'hook_before_user_created')
order by 1;
```

*What this does:* checks that live has the three functions which the undos put back.
*What to look for:* three rows, all `true`.
*If there are no rows, or an error:* it is probably the wrong project. At the top it must say `vehiclecomparo`: it still carries that app's name, but all apps sign in with it.
*If `forget_sign_in_records` says `false` after an earlier try:* undo C wasn't run yet. Run it, **with your go,** then this look again. That one does change live.
*On a new try after an undo A that came after L4:* after L4 the hook's `false` in this look is right. The other two are `true`.

**Four.** In that same second window, paste undo A in place of what is there. **Don't run it.** Leave the window open until L6 has passed, and paste nothing else into it. If you need it: run it. Then open the SQL editor in a third window, for L1, and check the project's name there too: `vehiclecomparo`. Leave it empty.

*If any of the four parts shows something else:* stop, and tell Boswell. Nothing has changed.
*Undo:* none needed.

### L1. ⚠️ Switch the session rule on

This changes the live database: who is recognised, in every app. Check the project's name in the SQL editor's third window. At the top it must say `vehiclecomparo`: it still carries that app's name, but all apps sign in with it. Paste this into the third window. It is empty. If you see `undo A` there, it is the second window: leave it, and go to the third. Then run it, **with your go:**

```sql
-- Foundation 0.9.0, step L1: the two sign-in functions are replaced. This changes the database.
begin;
create or replace function foundation_signin.my_verified_email()
returns text language sql stable security definer set search_path = '' as $$
  with counted as (
    select lower(trim(i.identity_data ->> 'email')) as email,
           coalesce((i.identity_data ->> 'email_verified') = 'true', false) as verified
    from auth.identities i
    where i.user_id = auth.uid()
      and i.provider in ('google') -- THE PROVIDERS THAT COUNT
  )
  select min(c.email)
  from counted c
  where exists (
    select 1
    from pg_catalog.jsonb_array_elements(
      case when pg_catalog.jsonb_typeof(auth.jwt() -> 'amr') = 'array'
           then auth.jwt() -> 'amr' else '[]'::jsonb end) as a(entry)
    where coalesce(a.entry ->> 'method', a.entry #>> '{}') = 'oauth')
  having count(distinct coalesce(c.email, '')) = 1
     and bool_or(c.verified)
$$;
create or replace function foundation_signin.forget_sign_in_records(member uuid, email text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  leaver_email constant text := lower(trim(forget_sign_in_records.email));
begin
  if leaver_email is null or leaver_email = '' then
    raise exception 'forget_sign_in_records: no address given';
  end if;
  if not exists (select 1 from foundation.members m
                 where m.id = forget_sign_in_records.member and m.left_at = pg_catalog.now()) then
    raise exception 'forget_sign_in_records: that member is not a former guest';
  end if;
  if exists (select 1 from foundation.members m
             where m.email = leaver_email and m.left_at is null) then
    raise exception 'forget_sign_in_records: that address belongs to a current guest';
  end if;

  delete from auth.users u
  where exists (select 1 from auth.identities v
                where v.user_id = u.id
                  and coalesce(v.provider in ('google', 'azure')
                               and (v.identity_data ->> 'email_verified') = 'true'
                               and lower(trim(v.identity_data ->> 'email')) = leaver_email, false))
    and not exists (select 1 from auth.identities i
                    where i.user_id = u.id
                      and lower(trim(coalesce(i.identity_data ->> 'email', ''))) is distinct from leaver_email);
  delete from auth.identities i
  where lower(trim(i.identity_data ->> 'email')) = leaver_email
    and exists (select 1 from auth.identities v
                where v.user_id = i.user_id
                  and coalesce(v.provider in ('google', 'azure')
                               and (v.identity_data ->> 'email_verified') = 'true'
                               and lower(trim(v.identity_data ->> 'email')) = leaver_email, false));
end $$;
commit;
-- The read-back. It only reads.
select prosrc like '%amr%' as the_new_rule_is_on,
       pg_get_userbyid(proowner) = 'postgres' as owner_is_right,
       has_function_privilege('foundation_owner', oid, 'execute') as the_foundation_may_ask,
       not has_function_privilege('authenticated', oid, 'execute') as visitors_may_not
from pg_proc where oid = 'foundation_signin.my_verified_email()'::regprocedure;
```

*What this does:* replaces the two sign-in functions in one transaction: both, or neither. Who owns them and who may run them stays the same. No data is touched. The last part asks the database what is there now.
*What to look for:* one row that says `true` four times. If you see one column, `the_old_rule_is_back`, you ran undo A. No harm: go to the third window.
*If Supabase warns about a destructive query:* that is the leaving function's own `delete` text. Pasting it deletes nothing. Check that the first line names step L1, then confirm. (The warning may not come.)
*If you see an error:* nothing changed. Stop, and copy its words to Boswell.
*If one says `false`:* run undo A. If it is `owner_is_right`, `the_foundation_may_ask` or `visitors_may_not`, tell Boswell at once, too: undo A puts the function back, not its owner or its rights.
*Undo:* undo A. Before a new try on another day, undo C as well.

⛔ **Don't stop here.** Go straight on to L2 and L3.

### L2. At once: the session you already have

Reload Ostiarch's **People & Roles**, where you are already signed in.

*What this does:* shows that a session from before the change still counts.
*What to look for:* the page with everybody's roles, as always.
*If you see anything else:* **run undo A.**

### L3. Sign in fresh

Close every private window. (The page from L0 is in a normal window, and stays open.) Open a new private window, and sign in with Google. Open the three in the same window, one after the other:
1. Ostiarch: `https://ostiarch.tekkster.works`
2. Palimpath: `https://palimpath.tekkster.works`
3. Palingaea: `https://palingaea.tekkster.works`

*What this does:* shows that a new session counts, in all three apps.
*What to look for:* Ostiarch's Apps page, then the map, then Palingaea.
*If you see anything else:* **run undo A.**
*On a new try:* if L4 and L5 have passed already, go from L3 straight to L6: 0014 is on, and L4 would have nothing to apply. After L6, do only the steps that haven't passed yet, or that were taken back.

### L4. ⚠️ Merge on the laptop, then apply 0014

Only after L3 passed. It has two parts, and both are **with your go.**

**First the merge:**

```
! cd ~/tetsuapps/tekkster-foundation && git switch main && git merge --ff-only sign-in-0.9.0 && git log --oneline -1
```

*What this does:* moves `main` to the release, on this laptop only. ⛔ **From here until L7, nobody pushes the foundation's `main`:** that would publish it.
*What to look for:* the last line starts with a short code of letters and numbers. **Write it down:** L7 publishes exactly this commit.
*If git says it can't:* nothing was merged. Stop, and tell Boswell. The session rule may stay on.

**Then the hook:**

```
! cd ~/tetsuapps/VehicleComparo && npm install --no-save "git+file://$HOME/tetsuapps/tekkster-foundation#main" && npm run db:foundation
```

*What this does:* puts the new hook on live, as the foundation's own login, and records version 0.9.0. It borrows VehicleComparo's folder, because the login's settings are there. Never run setup from this folder.
*What to look for:* `✅ applied          0014_new_accounts_from_google.sql`, then `Done: 1 applied now, …`, ending `database foundation version: 0.9.0 or newer.`
*If you see anything else:* stop, and copy the words to Boswell. Don't run it again, and still don't push `main`. Do L5 all the same. The session rule may stay on: the old hook works with it.
*Undo:* undo B puts the hook back, if a new guest is refused. The merge stays, and so does the recorded version.

### L5. Put that folder back

```
! cd ~/tetsuapps/VehicleComparo && npm install
```

*What this does:* returns the folder to its own, older foundation. The database keeps 0014.
*What to look for:* npm ends without an error.
*If it doesn't:* tell Boswell. Live is not affected.

### L6. More than an hour after L1: a renewed session

Reload the page from L0, `http://localhost:3100/session-look`. Then reload Ostiarch, in the same browser.

*What this does:* shows that a session still counts after its token was renewed. The page asks the live database.
*What to look for:* `tokenMade` is later than the one you wrote down, `"recognised": true`, and Ostiarch works. (Compare only the two `tokenMade`s: they are in UTC, not in your own time.)
*If either page says "Not on the guest list", or `recognised` is `false`:* **run undo A.** (Palimpath usually sends you to that page before you can see `false`.)
*If `tokenMade` is the same as before:* wait, and reload. It proves nothing yet.
*If the page doesn't load at all:* `npm run dev` has stopped. Start it again as in L0, and reload.

**Then stop `npm run dev`** with Ctrl+C in its window. **After that, Boswell deletes the temporary page.** `git status` in Palimpath's folder must no longer list it. You can close the window with undo A.

### L7. ⚠️ Publish

**First look at the commit.** This only reads:

```
! git -C ~/tetsuapps/tekkster-foundation log --oneline -1 main
```

*What to look for:* the line starts with the code you wrote down in L4. If it doesn't, stop.

**Then the date.** Boswell reads out 0.9.0's date in `CHANGELOG.md`. If it still says `(date of the live day)`, stop.

**Then publish, with your go:**

```
! cd ~/tetsuapps/tekkster-foundation && git tag v0.9.0 main && git push --atomic origin main v0.9.0
```

*What this does:* names that commit `v0.9.0`, and sends the release to GitHub, where everyone can read it. Ostiarch rebuilds from it.
*What to look for:* the push lists `main` and `v0.9.0`. Vercel says "Ready". Ostiarch's People & Roles loads.
*If the push is refused:* stop. `--atomic` means both or neither, so nothing was published. But the tag `v0.9.0` stays on this laptop, so the same line would stop at `git tag` next time. Tell Boswell. If `main` is still the same commit, the next try is only `git push --atomic origin main v0.9.0`. If `main` has to change first, Boswell removes the laptop's tag before the new one is made.
*If the push is accepted but a page looks wrong:* press "Promote" on the previous deployment in Vercel. It works with the new rule too.
*If the build fails:* the old Ostiarch keeps serving, and the database is fine. Tell Boswell.
*Undo:* none. A pushed tag is never moved: a fix is the next version.

### L8. ⚠️ Palimpath's pin, then its preflight

**With your go,** in `~/tetsuapps/MapsInteractiveFun`, Palimpath's own session merges its branch and moves the pin to `#v0.9.0` together, with `package.json` and `package-lock.json`: the branch doesn't build without the pin. When it says that is done, **you** type the two checks, one after the other:

```
! cd ~/tetsuapps/MapsInteractiveFun && npm test
```

*What to look for:* `fail 0`.

```
! cd ~/tetsuapps/MapsInteractiveFun && npm run preflight
```

*What this does:* Palimpath's checks learn the new rule, and look at live with it. The site itself doesn't change.
*What to look for:* every preflight line green.
*If one is red:* stop, and give Boswell the red line. If the apps work, nobody is locked out, so don't undo.
*Undo:* Palimpath's session takes back the merge and the pin together. The site isn't affected; its preflight is then red against the new rule, and nobody runs setup until 0.9.0 is back.

Pushing Palimpath is its own go, and it's one push with all of it. From now on, `db:roles setup` may run again, from this folder only.

### After L8: the prepared repair gets its new number

The repair is the one in "If every change in Ostiarch is refused (0.8.2)", below. Boswell does this on the laptop, on the local branch `security-0.8.3`:
1. Merge `main`, as the note there says for a `main` that has 0014.
2. Rename the prepared file to the next free number, in every place the note names.
3. Set the version to 0.9.1.
4. Run `npm test`.

*What to look for:* `fail 0`. Nothing live changes, and nothing is pushed.
The same is due after every later migration that goes live.

### Where you may stop, and when it is done

**Where you may stop:**
- **After L0.** Nothing has changed.
- ⛔ **Never between L1 and L3.**
- **After L3,** for a while: nothing is merged yet.
- **After L4** it is better to finish the same day, because nobody may push the foundation's `main` until L7.
- **After L7,** on any day: the apps work, and only Palimpath's preflight is red, in its other two folders as well.

**What these steps don't test:**
- **A new guest's first sign-in.** Watch the next one. Undo B is for that.
- **A real guest leaving.** The rehearsal on scratch covers it. Undo C is for that.

**It is done when** L1 to L8 passed, the preflight is green, the temporary page is gone, and the prepared repair has its new number.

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

**A change that waits is not this.** A change can also wait, not fail: while a VACUUM or ANALYZE runs on the Log, a change waits for it to end, then goes through. While it waits, `pg_locks` shows its lock as `ExclusiveLock` on `foundation.change_log` (not an advisory lock).

**The repair: forward, never undone.** Undoing 0012 would take away what it makes true. Instead a small migration, 0013, replaces only `foundation.direct_change_text`, with the new wording. It is ready on the local branch `security-0.8.3` (version 0.8.3): today 0013 holds 0012's own wording, as a template. Its real wording can't be known in advance. The steps below were rehearsed on scratch on 21 Dec 2026, with a made-up wording.

`db:foundation` reads migrations from the installed package, so a loose file never reaches live. That is why the repair is a release of its own.

**The look: live's last migration.** Paste this into the SQL editor, and run it. It only reads. Check the project's name first. At the top it must say `vehiclecomparo`: it still carries that app's name, but all apps sign in with it.

```sql
-- Foundation 0.9.0, the repair page: live's last migration. Look-only.
set local role foundation_owner;
select filename as last_migration from foundation.applied_migrations order by filename desc limit 1;
```

*What to look for:* one row. `0012_close_the_doors.sql` means 0014 is not on live. So does `0013_repair_direct_change_text.sql`: then the repair is on already. `0014_new_accounts_from_google.sql`, or a higher number, means it is.

> **Which number does the repair have? Look at live's last migration first, with the look above.**
> - **0014 is not on live, and `main` doesn't have it:** the steps below stay as written.
> - **0014 is on `main`, but not on live** (going live stopped half-way): step 4 ends with `-- --until 0013_repair_direct_change_text.sql`. It then ends with `version not recorded (a partial run)`, and that is right. Don't do step 6 yet: it would publish 0.9.0 as well.
> - **0014 is on live:** if the repair's file is still called 0013, then after step 1 Boswell renames it to the next free number (0015, if unused). That means the file, its first line, its name in `docs/sunset-register.md`, the tests and scripts that name it, and its name in steps 1, 2, 4 and 6. The version becomes 0.9.1 (or the next free one) in place of 0.8.3, in `package.json` before step 4, and everywhere in step 6. Step 4 has no `--until`.
>
> Why: the runner refuses a new file that sorts before an applied one.
>
> **When `main` has 0014 (the second and the third case), step 1 is a little different:**
> - It has its own command, the second one there. Where both changed the same lines, `main`'s lines stay, and this page and the tests stay whole.
> - Straight after the merge, Boswell takes `scripts/scratch-phase1.ts` as `main` has it (`git checkout main -- scripts/scratch-phase1.ts`). Then he adds the repair's file beside 0012 in entry 6 of `docs/sunset-register.md`.
> - The repair's CHANGELOG entry, and its own steps in the scratch rehearsal, are written again before step 6. Its live step doesn't need them.
>
> **If the repair goes live before 0.9.0 does:** the branch `sign-in-0.9.0` takes the repair in before anything of 0.9.0 goes live. If 0.9.0 is merged into `main` already, `main` takes it in, the same way. Otherwise the runner refuses 0014, because 0013 would be missing from the folder. Boswell does this:
> 1. `git merge --no-edit -X ours security-0.8.3`. Where both changed the same lines, 0.9.0's lines stay.
> 2. Straight after it: `git checkout ORIG_HEAD -- scripts/scratch-phase1.ts`. That keeps the whole rehearsal of 0.9.0.
> 3. In that file, a step for 0013 is added between 0012 and 0.9.0's steps (`--until 0013_repair_direct_change_text.sql`, a partial run), and the count of waiting files goes from seven to eight.
> 4. The repair's file goes beside 0012 in entry 6 of `docs/sunset-register.md`.
> 5. The repair's CHANGELOG entry is written in, below 0.9.0's, and the sentence "There is no 0013 here" in 0.9.0's changelog entry goes.
> 6. A commit, and then every rehearsal again.

1. **Put in the new wording.** In the 0.8.2 worktree, switch to the branch, and bring in what `main` has. Which of the two commands it is depends on `main`. **With your go:**

   **If `main` doesn't have 0014:**

   ```
   ! cd ~/tetsuapps/tekkster-foundation-0.8.2 && git switch security-0.8.3 && git merge --no-edit -X ours main
   ```

   *What this does:* `-X ours` means: where both changed the same lines, the repair branch's lines stay. They already hold 0.8.2's.

   **If `main` has 0014** (then the two touches in the note above come straight after it):

   ```
   ! cd ~/tetsuapps/tekkster-foundation-0.8.2 && git switch security-0.8.3 && git merge --no-edit -X theirs main
   ```

   *What this does:* `-X theirs` means: where both changed the same lines, `main`'s lines stay.

   *What to look for:* git names the merge, with no line that says `CONFLICT`. If there is one, stop: Boswell takes the merge back and looks. (This is the repair's own version of step A. Step A's `85c4da2` doesn't matter here: `main` may have moved on to 0.8.2 by now.)

   Boswell then changes three places, and nothing else:
   - in `db/migrations/0013_repair_direct_change_text.sql`, the one line marked `-- THE WORDING`: the new text, up to and including `"public"."request_change"(`;
   - `test/fixtures/api-request-change.sql`: the refused statement, as the log shows it;
   - `test/fixtures/api-request-change-live.sql`: the same statement, with the `LIMIT 1)` before the call written as `LIMIT $4)` (the form `pg_stat_statements` shows).
2. **Its unit test and the gate:**

   ```
   ! cd ~/tetsuapps/tekkster-foundation-0.8.2 && npm test
   ```

   *What to look for:* every test passes. Two matter most: `direct_change_text: …` (`test/direct-change-text.test.ts`) reads the wording in 0013, the newest file that defines it, and checks both fixtures against it; `the foundation's real migrations pass their own fence` is the gate.
3. **Commit it on `security-0.8.3`** (Boswell, narrated). The next step installs only what is committed.
4. **Apply it, with your go:**

   ```
   ! cd ~/tetsuapps/VehicleComparo && npm install --no-save "git+file://$HOME/tetsuapps/tekkster-foundation#security-0.8.3" && npm run db:foundation
   ```

   *What to look for:* `✅ applied` for `0013_repair_direct_change_text.sql`, then `Done: 1 applied now, …`, ending `database foundation version: 0.8.3 or newer.` Then `npm install` in the same folder, to go back to its own pin.
5. **Try the change again** in Ostiarch: it goes through, and the Log has its line.
6. **Then release 0.8.3.** These are its own steps. They take the place of 0.8.2's A, E, F and the push in I. Each with your go:
   - The CHANGELOG's 0.8.3 entry gets its date and wording. Then `npm run release:check` says `RELEASE CHECK PASS — ready to tag v0.8.3`.
   - The tag: `git tag v0.8.3 security-0.8.3 && git push origin v0.8.3`. **If `v0.8.2` isn't public yet** (K1 was refused), publish `v0.8.3` only, and never `v0.8.2`.
   - Both apps' pins move to `#v0.8.3`. For VehicleComparo that means its `package.json` too, which says `#v0.8.2`.
   - Palimpath's rehearsal needs a step for 0013 as well as the ones for C2 and 0012. Its own session adds both with the pin. Then `npm test` there, `fail 0`, and then its preflight (step G, with `0.8.3` where it says `0.8.2`).
   - `main` moves to the release: `git merge --ff-only security-0.8.3` in place of step I's `security-0.8.2`. Set the job's password first, as step I says.
   - Whatever was left of the night goes on from there: D2 before the tag if it wasn't done yet, H, I2, K. VehicleComparo's own steps, L2 to L4, wait for another night.

If the call stack changed instead, 0013 replaces `foundation.require_direct_change` the same way, with the stack the scratch run printed. It starts from 0012's version, so its last two tests (below) stay.

**One more look at the new wording.** Read what stands after the call, too. Boswell checks each of Postgres's functions named there without a schema. If one takes any type, as `json_agg` does, its name joins the last test in `foundation.require_direct_change`, in the same 0013.

**A different sentence: another function named request_change.** If every change says this instead:

> Not allowed: no change is taken while public holds a function named request_change other than the foundation's own. Once it is removed, changes work again.

then schema `public` holds a second function named `request_change`, beside the foundation's own doorway (`public.request_change(text, text, jsonb)`). The change path refuses on purpose while it is there. Nothing needs repairing in the foundation:

1. See every function of that name, whoever owns it. In the SQL editor: `set local search_path = ''; select oidvectortypes(proargtypes) as args, prokind, pg_get_userbyid(proowner) as owner from pg_proc where pronamespace = 'public'::regnamespace and proname = 'request_change';`. There should be exactly one row: `text, text, jsonb`, kind `f`, owned by the foundation's owner. Any other row is the one to remove. **If there is only one row, remove nothing, whatever its owner:** it may be the real doorway with the wrong owner, and Ostiarch can't change anything without it. Tell Boswell. (An app's preflight line "every public function with a doorway's name belongs to the foundation" also names it, unless it belongs to the foundation's own owner.)
2. Its owner removes it (`drop function public.request_change(<its argument types>)`), with your go.
3. Try the change again in Ostiarch.

**A third sentence: a function that stands in for one of Postgres's own.** If every change says this instead:

> Not allowed: no change is taken while public holds a function that stands in for one of Postgres's own. Once it is removed, changes work again.

then schema `public` holds a function named `json_agg`. Postgres has its own function of that name, and every change through Ostiarch uses it. The change path won't run while there is a second one. It refuses on purpose. Nothing needs repairing in the foundation.

1. **See it, and whose it is.** This only reads. Paste it into the SQL editor:

   ```sql
   -- Foundation 0.8.2, the repair page: a function that stands in for json_agg. Look-only.
   set local search_path = '';
   select oidvectortypes(proargtypes) as args, prokind, pg_get_userbyid(proowner) as owner, prosrc as what_it_does
   from pg_proc where pronamespace = 'public'::regnamespace and proname = 'json_agg';
   ```

   There should be no row at all.
2. **Stop, and tell Boswell the owner.** Remove nothing yet. Since step C2, only the foundation and the master account can make a function there. So first find out how it got there.
3. **Only then is it removed, with your go.** Its owner does it: `drop function public.json_agg(<its argument types>)`.
4. Try the change again in Ostiarch.

**Before 0012 goes live:** check that you can find live's Postgres log in the dashboard (step B of "Foundation 0.8.2: going live"). The diagnosis depends on it.

## If something says no

- `nothing applied: … different projects` → one of the two addresses in `.env.local` was pasted from another project. Fix it, and never share the file.
- `foundation fence: …` → a foundation change tried to touch something outside `foundation`. That's a bug in the foundation; nothing was applied.
- `A former guest can't be changed or brought back` → invite them again; they get a new member ID.
- `… failed and was rolled back` → that change was undone in full. Changes applied earlier in the same run stay, and the installed version is not updated; fix the problem and run the command again.
