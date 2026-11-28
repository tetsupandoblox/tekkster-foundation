# The foundation's database half — a copy-paste phrasebook

**What it is:** the foundation keeps its own tables and functions in the database, in a schema (a named area) called `foundation`. Its changes live in `db/migrations/`. Each app runs them with one command.

**Golden rules:**
- The database is **shared** by every app on it. Running the command from one app is enough.
- Within one major version, a foundation change **only adds**. An app on an older 0.x keeps working on a newer database: its code does, and its preflight checks relax where a newer foundation may have added things, but may still ask for an upgrade.
- Commands that start with `!` are typed into the Claude Code chat box, `!` included.

## Rehearse first, on the scratch database

The scratch database is a free test project holding only made-up data (see [`scratch-database.md`](scratch-database.md)). An app's rehearsal builds that app's whole database there, adds the foundation's changes, runs every check, and then **undoes everything**. Nothing is ever saved on the scratch database.

```
! cd ~/tetsuapps/<app> && npm run rehearse
```

*Expected:* `REHEARSAL PASS` and `rolled back: nothing was saved on the scratch database`.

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

## If something says no

- `nothing applied: … different projects` → one of the two addresses in `.env.local` was pasted from another project. Fix it, and never share the file.
- `foundation fence: …` → a foundation change tried to touch something outside `foundation`. That's a bug in the foundation; nothing was applied.
- `A former guest can't be changed or brought back` → invite them again; they get a new member ID.
- `… failed and was rolled back` → that change was undone in full. Changes applied earlier in the same run stay, and the installed version is not updated; fix the problem and run the command again.
