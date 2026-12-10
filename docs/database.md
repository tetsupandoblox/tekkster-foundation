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

**Where to type:** all four steps run from an app's folder, in the app's checkout of the migration-safety branch with foundation 0.6.0 installed. The app's `package.json` carries the `db:roles` script, and its `db:migrate` script (used in L4), which **arrive with each app's 0.6.0 upgrade (Tasks 9 and 10 of the plan)**: until an app has that upgrade, it has neither. The `db:roles` line is:

```
"db:roles": "tsx node_modules/tekkster-foundation/src/db/roles-cli.ts"
```

*What this does:* lets the app run the foundation's setup script. Inside the foundation's own folder the script is `"db:roles": "tsx src/db/roles-cli.ts"`. Both must run `roles-cli.ts` directly. A wrapper file that only imports it would exit with "success" and do nothing.

**Every `db:roles` live command** (setup, handover, undo, fingerprint) asks you to type `go` first, so each is shown without a `!` and is run in your own terminal window. Each runs as one transaction: it completes or leaves nothing behind. **Nothing here prints an address or a password**, except the one password line described in L1. Never paste an address, a password or a project reference into the chat.

**Before L1 (design step 0): ship VehicleComparo's migration 0019 first, the old way.** Three VehicleComparo functions read the guest list directly: `stamp_author` (fills in "created by" and "edited by"), `can_set_cap` (lets the owner set the AI spending cap) and `keepalive` (the daily job that keeps the database awake). After the handover each is owned by `vehiclecomparo_owner`, which has no right to read the guest list. So the first would quietly stamp nothing, and the other two would stop with "permission denied". Migration 0019 changes all three to ask the foundation instead (`foundation.my_member()` and `foundation.directory()`), and each answers exactly as before. It is its own commit on VehicleComparo's migration-safety branch (the first of two), so it can go out as an ordinary release, applied by the runner `main` has today, which logs in as the master. Run these from VehicleComparo's folder, in order:

```
cd ~/tetsuapps/VehicleComparo && git log --oneline main..migration-safety~1 && git diff --stat main migration-safety~1
```

*What this does:* lists the one commit that is about to join `main`, and the files it touches. *What to look for:* one commit, "0019: stamp_author, can_set_cap and keepalive ask the foundation who you are", and one file, `supabase/migrations/0019_stamp_author_asks_the_foundation.sql`. Anything else means stop.

```
cd ~/tetsuapps/VehicleComparo && git checkout main && git merge --ff-only migration-safety~1 && npm run db:migrate
```

*What this does:* moves `main` forward by exactly that commit (it refuses if `main` has moved on), then applies the one waiting migration with today's runner, as the master. (If `npm run db:migrate` complains about a missing or mismatched package right after switching to `main`, run `npm install` first: `main` pins an older foundation than the migration-safety branch, and switching checkouts does not reinstall it.) *What to look for:* `✅ applied          0019_stamp_author_asks_the_foundation.sql`. *Undo:* none needed for the database in the short term, because 0019's functions answer exactly as before; to go back, apply the previous definitions of the three functions (`stamp_author` in migration 0018, `can_set_cap` in 0008, `keepalive` in 0015).

```
cd ~/tetsuapps/VehicleComparo && npm run preflight
```

*What this does:* the read-only live checks (nothing is saved). *What to look for:* every line passes, and the "member stamps" lines show the owner's ID still stamped. Only then start L1. After step 0, go back to the migration-safety branch (`git checkout migration-safety`) for L1 to L4, and run `npm install` straight after switching if the two branches pin different foundation versions (they do: `main` pins the old one, the branch the new one), so the installed foundation matches the branch you are standing on. (Design §5.3 and §8 step 0.)

**Which steps may fail halfway:** none leave half a job. A refused command says `nothing written` or `nothing applied`.

### 0. First, rehearse on scratch

```
! cd ~/tetsuapps/tekkster-foundation && npm run test:scratch
```

*What this does:* on the empty scratch database, in one transaction that is always undone, builds stand-ins for both apps, runs setup, handover, undo, the fingerprints, the stepped-in runner (for an app and for the foundation) and the attack lists.
*What to look for:* every line starts with a green tick, and the last line says everything was rolled back. Any red cross means stop.
*Undo:* none needed. Nothing was saved.

Then the login proof: a real deploy login, through the pooler, trying the attack list.

```
! cd ~/tetsuapps/tekkster-foundation && npm run login-proof
```

*What this does:* on scratch only, makes a throwaway pair of roles (`proof_owner` and `proof_deploy`) with setup's own statements, logs in as `proof_deploy` with a random password that is never shown, and tries each attack: becoming master, SQL built at run time, other schemas, the guest list, the sign-in records, roles, schemas, extensions, other roles' defaults. It also runs the real runner as that login. Then it drops everything it made. Unlike the rehearsal, it has to save the roles for a moment (a second login can't see unsaved ones), so a run that is stopped half-way leaves them behind; the next run drops them first and says so.
*What to look for:* every attack refused with its code, or (seven extension attacks) caught by the extensions line, and the last lines `✅ 0 proof roles left` and `LOGIN PROOF PASS`. Why seven are only caught: on Supabase, any login can create, move and drop Supabase's own list of extensions (its `supautils` add-on does it as its superuser), and the database does not refuse it. The gate refuses it in migrations, in every spelling. A stolen deploy password typing it by hand is what the extensions line is for (next section).
*Undo:* none needed. It drops what it made.

### The extensions line, and refreshing its list

**What it is:** the first line of the migration-safety check, in both apps' preflight: `the database's extensions are the recorded ones`. It compares every extension's name, schema, owner and version with a list the foundation keeps, `db/extensions.json`. It is green on live from day one; it does not wait for the live steps.

*If it goes red:* it names each extension that was added, is missing, moved, re-owned or re-versioned. If nobody changed an extension on purpose, **stop and tell Boswell**: on Supabase a stolen deploy password can do this, and the database does not refuse it (design §5.9).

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

So these single commands are not a sequence you type. The order the rehearsal follows (setup, the foundation's migrations, the apps' migrations, then handover) is what `npm run test:scratch` does for you **inside one transaction**, which it undoes at the end. Use that one command for the rehearsal.

### L1. Create the roles, the passwords and the sign-in chokepoints

```
cd ~/tetsuapps/<app> && npm run db:roles -- setup
```

*What this does:* creates the six roles, the two sign-in chokepoints, the ledgers' new fingerprint columns, and each owner's "new functions start locked" defaults. Nothing changes hands yet, and nothing uses the chokepoints yet. Running it twice changes nothing.
*What to look for:* type `go` when asked, then `✅ setup: <n> statement(s), committed.`
*Undo:* nothing depends on these yet, so leaving them in place is harmless. There is no one-line undo; ask Boswell to write and rehearse a drop script if you ever need one.

Now one password per deploy login. **Run this in your OWN terminal window, not through Claude and not with a `!` in front.** The password is shown once on screen, and it must never enter a chat transcript. Passwords live on the laptop only: never on Vercel, never on GitHub.

```
cd ~/tetsuapps/<app> && npm run db:roles -- new-password palimpath_deploy
```

*What this does:* sets a new random password on that one login, and prints one line to paste into the app's `.env.local`.
*What to look for:* `✅ new-password: 1 statement(s), committed.` and one line starting with the variable's name.
*If the first command that uses the new line says `password authentication failed`:* wait 15 seconds and run it again. Supabase's connection pooler refuses the first login after a password change, then refreshes its copy of the password (seen on the scratch database, 10 Dec 2026; sunset register entry 3).
*Paste it:*
- `palimpath_deploy` and `vehiclecomparo_deploy` go into their own app's `.env.local` as `MIGRATE_DATABASE_URL`.
- `foundation_deploy` goes into **both** apps' `.env.local` as `FOUNDATION_MIGRATE_DATABASE_URL` (the same value in both).

Do it once per role: `palimpath_deploy`, `vehiclecomparo_deploy`, `foundation_deploy`.
*Undo:* run it again for that role. The old password stops working at once, so paste the new line over the old one.

**Then run the preflight, and expect exactly ONE red line.**

```
cd ~/tetsuapps/<app> && npm run preflight
```

*What this does:* the read-only live checks (nothing is saved).
*What to look for:* between L1 and L2 the database still says foundation 0.5.1 while the app expects 0.6.0, so this one line is red, and it is **supposed to be**:

`the database's foundation (0.5.1) is at least this app's (0.6.0): run npm run db:foundation`

It is under "foundation database version". It turns green by itself at L2 (`npm run db:foundation` is exactly what it tells you to run). **Every other line must be green.** Any other red line, or this line red after L2, means stop. (The check is not softened on purpose: it is correct, and it is the line that tells you L2 is next.)

### L2. The foundation switches over to the sign-in chokepoints

```
! cd ~/tetsuapps/<app> && npm run db:foundation
```

*What this does:* applies foundation migration 0006, still as master (the ledger has no fingerprints yet). Behaviour is identical for everyone: only the route changes. It also grants the apps' owner roles the few rights they need on the foundation.
*What to look for:* `✅ applied          0006_signin_chokepoints_and_bridges.sql`, then `Database foundation version: 0.6.0.`
*Undo:* a new migration that points back. There is no one-line undo.

Then run each app's preflight and look at both live sites.

### L3. Hand over ownership

```
cd ~/tetsuapps/<app> && npm run db:roles -- handover
```

*What this does:* gives every table, view, function and type of the foundation, Palimpath and VehicleComparo to its owner role, and grants the bridges between them, in one transaction.
*What to look for:* type `go`, then `✅ handover: <n> statement(s), committed.` Then preflight both apps and look at both sites.
*Undo:*

```
cd ~/tetsuapps/<app> && npm run db:roles -- undo
```

*What the undo does:* hands everything back to master. It was rehearsed on scratch.

**The window between L3 and L4.** Do L4 in the same sitting. Between the two, a 0.5.1 foundation run as master is refused: a probe on scratch ran version 0.5.1's own runner code (read from git, unchanged) as master right after a handover, against one new migration file. It stopped with `permission denied for schema foundation` (SQLSTATE 42501), and left nothing behind: no table and no ledger row. That is a refusal, not damage. (An app's own old master-run migrate was not probed separately; it is expected to be refused the same way, because master no longer owns the ledger. Still, do not run any app's migrations between L3 and L4.)

### L4. Fingerprint the ledgers, then switch the apps

```
cd ~/tetsuapps/<app> && npm run db:roles -- fingerprint foundation
cd ~/tetsuapps/<app> && npm run db:roles -- fingerprint palimpath
cd ~/tetsuapps/<app> && npm run db:roles -- fingerprint vehiclecomparo
```

*What this does:* fills in each applied migration's fingerprint from the file on disk. It refuses if any applied file is missing or no longer matches what was applied.
*What to look for:* `✅ fingerprint: <n> statement(s), committed.` for each.
*Undo:* none needed. A fingerprint only describes a file that was already applied.

Then, in each app: change the foundation pin to `#v0.6.0`, run `npm install`, and run its migrate once.

```
! cd ~/tetsuapps/<app> && npm run db:migrate
```

*What this does:* logs in as the app's own deploy login, checks that every applied file still matches its fingerprint, and applies nothing.
*What to look for:* `Done: 0 applied now, <n> already there`.
*Undo:* change the pin back to the old tag and run `npm install`.

From now on `npm run db:foundation` also uses the foundation's own login when it finds fingerprints in the ledger:
- *What to look for:* `Ran as the foundation's own login`.
- If `FOUNDATION_MIGRATE_DATABASE_URL` is missing it refuses, and never falls back to master.
- It also refuses if that variable holds a master address or another app's login.

### After each step

Run both apps' preflight, then look at both live sites yourself before the next step.

### If something says no

- `nothing applied: … the master account` → the variable holds the master address. Paste the deploy line from `new-password` instead.
- `nothing applied: … another owner's deploy login` → the wrong app's address is in `.env.local`.
- `… has changed since it was applied` → an applied file was edited. Put it back; make the change in a new file.
- `… is new but was inserted before an applied migration` → rename the new file so it sorts after the last applied one.
- `… not fingerprinted yet: run: npm run db:roles -- fingerprint <owner> (…)` → L4's fingerprint step has not run for that owner. Run exactly that command (it names the owner).
- `the gate refused …` → a migration file reaches outside its own area. Nothing was applied.

## If something says no

- `nothing applied: … different projects` → one of the two addresses in `.env.local` was pasted from another project. Fix it, and never share the file.
- `foundation fence: …` → a foundation change tried to touch something outside `foundation`. That's a bug in the foundation; nothing was applied.
- `A former guest can't be changed or brought back` → invite them again; they get a new member ID.
- `… failed and was rolled back` → that change was undone in full. Changes applied earlier in the same run stay, and the installed version is not updated; fix the problem and run the command again.
