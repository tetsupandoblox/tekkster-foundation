# Changelog

One entry per release, one line per module, every time.

## 0.6.0 — 2026-12-09 (release candidate: built and checked, not yet tagged)
  Identity:        migration 0006: the guest list asks the two sign-in chokepoints (foundation_signin.my_verified_email, foundation_signin.forget_sign_in_records) instead of reading Supabase's sign-in tables itself, so it keeps working once the foundation's objects belong to a limited owner. Same answers, same effects; only the route changes. It also grants the apps' owner roles the few rights they need on the foundation (the schema, references on the guest list for VehicleComparo's member-ID links, and the foundation functions the apps call).
  Access:          migrations now run as limited logins. Two roles per owner (the foundation, Palimpath, VehicleComparo): a no-login <owner>_owner that owns the objects, and an <owner>_deploy login that may only step into it. One shared gate (fence(dir, policy)) judges every owner's files; one runner (applyAppMigrations) applies them, stepping into the owner for each file with an empty search path, and records a fingerprint of every applied file. db:foundation uses the foundation's own login (FOUNDATION_MIGRATE_DATABASE_URL) once the ledger has fingerprints, and refuses a master address on that path. New: npm run db:roles (setup, handover, undo, fingerprint, new-password), master-run, one transaction per command, rehearsable on scratch.
  Classification:  not yet
  Security:        a migration can no longer reach another app's tables, the guest list or the sign-in records: the gate refuses it before anything runs, including SQL run from a string (every execute, the functions that run a query given as text, bodies in languages other than sql and plpgsql), and the database refuses it too. One exception on Supabase: any login can create, move or drop Supabase's privileged extensions (its supautils add-on runs them as its superuser). The gate refuses that in migrations, and the migration-safety check's new first line (the database's extensions are the recorded ones, db/extensions.json; refresh with npm run db:extensions) catches it on the next preflight (design §5.9, sunset register entry 9). An edited applied file, or a file inserted before an applied one, is refused by name. The secret scanner learns the two new variable names (a line giving either one an address is a hit). Passwords are shown once on screen, never written to disk by any script.
  Compliance:      not yet
  Upgrading:       this release is applied in four live steps, L1 to L4, each rehearsed on scratch first and each followed by a look at both live sites: L1 create the roles, their passwords and the sign-in chokepoints (db:roles setup, then db:roles new-password once per role); L2 apply 0006 the old way, as master (db:foundation); L3 hand ownership to the owner roles (db:roles handover; undo: db:roles undo); L4 fingerprint the three ledgers (db:roles fingerprint <owner>), then move each app to #v0.6.0 and run its migrate once (it applies nothing). The full step-by-step phrasebook is in docs/database.md. 0.6.0 works with an app still on 0.5.1 until step L4. Between L3 and L4 a 0.5.1 foundation run as master is refused (probed on scratch: permission denied for schema foundation, nothing left behind), and no app should run its migrations in that gap anyway: do L3 and L4 in one sitting. Each app's .env.local gains MIGRATE_DATABASE_URL (its own deploy login) and FOUNDATION_MIGRATE_DATABASE_URL (the foundation's), on the laptop only.

## 0.5.1 — 2026-12-06
  Identity:        no migration. Fix: the "a member ID can't be changed" check now tries its own made-up guest. On a real database the oldest guest is usually pointed at by other guests' "added by", and the database's own link checks run before the rule, so they refused with their own words and the line went red although the rule held (found by the first live run; every ID change was and is refused).
  Access:          unchanged (not yet in the foundation)
  Classification:  not yet
  Security:        unchanged
  Compliance:      not yet
  Upgrading:       change the pin to #v0.5.1, run npm install, then npm run db:foundation once (nothing to apply; it records 0.5.1).

## 0.5.0 — 2026-12-06
  Identity:        migration 0005. A member ID never changes, whoever asks (it is what every record of a person points at); adding a history-only former guest still works. Leaving deletes only the leaver's own logins: on an account holding the leaver's verified login, every login carrying the leaver's address is theirs (verified or not); the account goes whole when nothing on it is someone else's (as before), otherwise only the leaver's logins go; an account without the leaver's verified login (a look-alike) is never touched. Known limit: when an account is kept, its profile copy of the leaver's address and name stays (the fence allows deletes only); no live account holds two addresses today (counted 6 Dec: 5 accounts, 5 logins, all Google), so it is decided properly with Microsoft sign-in. A dormant gamer name (foundation.member_gamer_names): unique ignoring capitals and spaces, wiped when the person leaves, never given to a former guest, and readable or settable by nobody yet; no screen uses it. The identity check now reads the former guests' no-email rule itself (it used to count rows, which could never fail) tries a member ID change on a current guest, expecting a refusal, counts logins as well as accounts when proving leaving deletes no one else's, and proves nobody (not even the server) holds rights on the gamer names
  Access:          unchanged (not yet in the foundation)
  Classification:  not yet
  Security:        the fence's one exception (deleting a leaver's sign-in records, only from a trigger, with a where clause naming the row being changed) now also covers their own logins in auth.identities, under exactly the same rule. The gamer name's table grants nothing to signed-in people, visitors or the server
  Compliance:      not yet
  Upgrading:       change the pin to #v0.5.0, run npm install, then npm run db:foundation once. 0005 only adds, so an app still on 0.4.0 keeps working against it; an app on 0.5.0 needs the database upgraded first

## 0.4.0 — 2026-11-27
  Identity:        the guest list is private (migration 0004). A signed-in person reads only their own row; the people who manage the list (today the owner and admins) read every current guest; everyone else learns names from the member directory. Its one read rule is foundation.may_read_member(email), the one owner's-rights function signed-in people may run (it answers only whether the caller may see a row). Who invited whom is recorded by member ID only: the added_by email column is gone (the view keeps an always-empty added_by until 1.0), and the departed people's emails kept for the 0.3.0 conversion are forgotten. Reading the table is now granted to signed-in people, so a database the foundation created fresh works too. The identity check proves the one read rule, that a stranger reads nothing, and that the member reads what their role allows
  Access:          unchanged (not yet in the foundation). Adding, changing and removing guests are still each app's own rules
  Classification:  not yet
  Security:        no email on the guest list is readable by a plain member any more (spec §7.2)
  Compliance:      not yet
  Upgrading:       first move every app off reading other people's rows from public.members: names come from public.member_directory(), and the inviter from added_by_member (VehicleComparo: the stamps plan, its 0018 first). Then change the pin to #v0.4.0, run npm install, and npm run db:foundation once: 0004 refuses to start while any app trigger on the guest list still writes added_by. An app's own rule named members_read on the guest list is replaced

## 0.3.0 — 2026-11-27
  Identity:        former guests. The guest list's key is now the member ID; a guest who leaves (leave_guest_list) keeps their member ID as a "former guest", with no email, and their sign-in record (only theirs: the identity check proves no one else's goes) is deleted; re-inviting the same email gives a new member ID; former guests can't be changed or brought back, and are hidden from public.members and the directory. add_former_guest() makes a history-only former guest for an app's own migrations. Who invited whom is also recorded by member ID (added_by_member), kept in step with the added_by email until 0.4.0; a stamp that isn't an email address (a setup script's "seed") names no person. The identity check proves all of it and counts current guests only. The migration runner can apply up to a named file (upTo), so a rehearsal interleaves app and foundation migrations exactly as live; a partial run never records the version. /checks also exports appCodeFiles and readText
  Access:          unchanged (not yet in the foundation). Who may make whom leave is still each app's own update rule
  Classification:  not yet
  Security:        the fence allows one data change outside foundation, deleting sign-in records, only from a trigger: inside a function body (never a DO block, which would run once for everyone), with a where clause naming the row being changed (old. or new.); trigger timing words are no longer mistaken for data changes. "No foundation function runs for visitors" now means functions with their owner's rights (security definer)
  Compliance:      not yet
  Upgrading:       change the pin to #v0.3.0, run npm install, then npm run db:foundation once. Deleting a guest still works in 0.3.0, except one who invited others (who invited whom now points at them by member ID); an app should move to supabase.rpc('leave_guest_list', { member }) so the person's history stays truthful. An app whose guest-list guard compares emails with <> must make that comparison null-safe first (is distinct from), or leaving slips past it: 0003 refuses to start until it is (VehicleComparo's 0016 does it). add_former_guest(id) makes a former guest for a member ID an app's history already names

## 0.2.2 — 2026-11-27
  Identity:        the identity check counts a signed-out visitor as refused only on "permission denied" (42501), not on any error; the server-reach item asks its four questions in one query (no more pg "already executing a query" warning); a major-version mismatch says which upgrade to run
  Access:          unchanged (not yet in the foundation)
  Classification:  not yet
  Security:        the private-words check finds words with accented first or last letters and never inside a longer word, and treats # lines as notes; the key check also catches Anthropic and GitHub keys. The install check also requires the lockfile (what Vercel builds from) to hold the pinned version, and skips data/public/assets only at the app's top level. The scratch guard refuses when it can't read which project an address belongs to. The migration runner refuses 'commit' mode inside an open transaction, and puts the caller's search path back in 'caller' mode. Versions with a pre-release part compare correctly. /checks no longer loads the database half
  Compliance:      not yet
  Upgrading:       change the pin to #v0.2.2 and run npm install (or npm install "github:tetsupandoblox/tekkster-foundation#v0.2.2"); commit package-lock.json. No database change: db:foundation only records the version. The install check now has 7 items, not 6

## 0.2.1 — 2026-11-26
  Identity:        migration 0002: the server role (service_role) may again read and change the guest list through public.members, as before the move; signed-out visitors hold no privilege on the guest list, table or view. The identity check now also proves an impostor (the member's email in an edited token) is nobody, that row-level security is on, the server's reach, and no visitor privilege of any kind elsewhere in foundation; on a newer database its exact-shape items relax instead of blocking an older app
  Access:          unchanged (not yet in the foundation)
  Classification:  not yet
  Security:        the fence now also reads grants and revokes, data changes, quoted names and every object kind, refuses cascade and dropping a wrapper table or view, and no longer mistakes '--' inside a string for a comment; a test runs it over the real migrations. The public-history release check now scans commit messages too. Database errors are printed without addresses
  Compliance:      not yet
  Upgrading:       change the pin to #v0.2.1, run npm install (if npm keeps the old copy, npm install "github:tetsupandoblox/tekkster-foundation#v0.2.1"), then npm run db:foundation once, from either app. Pass { appVersion } to checkFoundationIdentity (optional; without it the checks stay exact)

## 0.2.0 — 2026-11-26
  Identity:        every guest has a member ID (a random UUID); the guest list moves into the foundation's own database schema, with a see-through view under its old name so apps keep working; a names-only member directory; "who am I" returns the member ID; the sign-up bouncer has a foundation home. Emails are still readable by members until the stamps move to member IDs (next release)
  Access:          unchanged (not yet in the foundation)
  Classification:  not yet
  Security:        the foundation's own migration runner, with a fence on create/alter/drop and public names (only schema foundation plus five named public wrappers; hardened in 0.2.1), a ledger and an installed-version record; one scratch guard that also refuses the live project by its ID; database checks for identity and for the installed version
  Compliance:      not yet
  Upgrading:       change the pin to #v0.2.0, run npm install, add "db:foundation": "tsx node_modules/tekkster-foundation/src/db/cli.ts" to the app's scripts, and run npm run db:foundation once (from either app: the database is shared). The app needs pg installed. Then point Supabase → Authentication → Hooks → Before User Created at foundation.hook_before_user_created (the public one keeps working until then)

## 0.1.2 — 2026-11-26
  Identity:        unchanged in behavior
  Access:          unchanged (not yet in the foundation)
  Classification:  not yet
  Security:        release check now also scans the whole public history (signers, and every line ever added) for emails, keys and private words; .history-accepted records commits the owner has reviewed (private words only, never keys or emails)
  Compliance:      not yet
  Upgrading:       change the pin to #v0.1.2 and run npm install; peer ranges now accept newer Next 16 and @supabase/ssr 0.12 patches, so security patches no longer wait for a foundation release

## 0.1.1 — 2026-11-26
  Identity:        unchanged in behavior; internal imports drop their .ts endings, so the source compiles under any app's settings
  Access:          unchanged (not yet in the foundation)
  Classification:  not yet
  Security:        unchanged
  Compliance:      not yet
  Upgrading:       change the pin to #v0.1.1 and run npm install; nothing else (0.1.0 only compiled in apps that allow .ts-ending imports)

## 0.1.0 — 2026-11-25
  Identity:        shared sign-in cookie, Supabase clients and member lookup moved in from the apps; behavior unchanged
  Access:          unchanged (not yet in the foundation)
  Classification:  not yet
  Security:        release check "nothing personal in a public repository"; install check for apps
  Compliance:      not yet
  Upgrading:       first version — apps delete their local copies and import from the foundation
