# Changelog

One entry per release, one line per module, every time.

## 0.7.0 — 2026-12-11 (release candidate: not yet applied live)
  Identity:        migrations 0007 to 0009. Apps are rows in foundation.apps (foundation, VehicleComparo, Palimpath), each with its schemas, public objects and ledger. Migration safety now reads that list from foundation.apps (it was a code map), so it stays green on a 0006 database. foundation.members gets former_name: when someone leaves, their name stays in history as "<name> (left)". Names of people who left before 0.7.0 stay "Former guest". "Delete my account" is now "Leave the guest list": it goes through the one change path (kind leave, the caller only), removes that person's squares in the same step, and is refused for an App owner until the app is handed over.
  Access:          each app has roles (App owner, Admin, Member, ranks 100, 50, 10) and capabilities (use, manage_people, manage_roles, read_log; the foundation also has manage_apps and manage_guest_list). foundation.can(app, capability) and can_use(app) answer what a person may do there. They are false, never an error, for an unknown app or capability, a former guest, or no sign-in. Every change goes through one path, request_change, and is written to one chained log (each entry's fingerprint includes the one before). verify_change_log checks the chain and says where it breaks. Nobody raises their own power: an Admin cannot make anyone App owner, set their own role, or act in an app they do not manage. A refusal is SQLSTATE 42501 and names the missing capability, never an email. Apps declare their roles and capabilities with declare() and their access.ts; the shared runner sends them, and a declaration check compares them with the database. accessFor(supabase, app) in the apps tells who is asking. Ostiarch, the foundation's own admin site in ostiarch/ (not in the npm package), reads through public doorways (ostiarch_apps, ostiarch_app_roles, ostiarch_grid, ostiarch_log, my_account, can, can_use, log_check, request_change), the read ones added in migration 0009.
  Classification:  not yet
  Security:        Ostiarch holds no service key and no database address. It acts as the signed-in person and calls only public doorways. An app's files may not name the auth schema or set or read any request.* setting: the gate refuses them, and the who-is-asking check (in the foundation's own checks) refuses them in the apps' code too. The access-integrity check reads back the facts the database must always keep: the log chain verifies, exactly one App owner per active app, a platform owner exists, a member's copy of their role matches, and no former guest holds a square. Two changes at the same instant are serialised, so the log's chain stays valid.
  Compliance:      not yet
  Upgrading:       not applied live. This is a release candidate: nothing here is tagged or pushed yet. The live steps (the foundation's migrations 0007 to 0009 as its own login, then each app's pin) will be written into docs/database.md under "Ostiarch phase 1 (0.7.0): the live steps" before anything runs. Do not move any app to #v0.7.0 until that section exists and has been followed.

## 0.6.1 — 2026-12-10
  Identity:        no migration.
  Access:          fix: npm run db:foundation now accepts the foundation's own login line exactly as db:roles new-password prints it. Before connecting, it checks that the database address and the app's address name the same Supabase project, and it could read the project only out of master's pooler user (postgres.<project>), not a deploy login's (foundation_deploy.<project>). So once the ledger had fingerprints it refused with "can't tell which Supabase project the addresses belong to", nothing written (found on live at L4, 10 Dec 2026). The apps' own db:migrate was never affected.
  Classification:  not yet
  Security:        unchanged: the same-project check still runs, and now also tells a deploy line for another project apart ("different projects").
  Compliance:      not yet
  Upgrading:       change the pin to #v0.6.1, run npm install, then npm run db:foundation once (nothing to apply; it runs as the foundation's own login and records 0.6.1).

## 0.6.0 — 2026-12-10
  Identity:        migration 0006: the guest list asks the two sign-in chokepoints (foundation_signin.my_verified_email, foundation_signin.forget_sign_in_records) instead of reading Supabase's sign-in tables itself, so it keeps working once the foundation's objects belong to a limited owner. Same answers, same effects; only the route changes. It also grants the apps' owner roles the few rights they need on the foundation (the schema, references on the guest list for VehicleComparo's member-ID links, and the foundation functions the apps call).
  Access:          migrations now run as limited logins. Two roles per owner (the foundation, Palimpath, VehicleComparo): a no-login <owner>_owner that owns the objects, and an <owner>_deploy login that may only step into it. One shared gate (fence(dir, policy)) judges every owner's files; one runner (applyAppMigrations) applies them, stepping into the owner for each file with an empty search path, and records a fingerprint of every applied file. db:foundation uses the foundation's own login (FOUNDATION_MIGRATE_DATABASE_URL) once the ledger has fingerprints, and refuses a master address on that path. New: npm run db:roles (setup, handover, undo, fingerprint, new-password), master-run, one transaction per command, rehearsable on scratch.
  Classification:  not yet
  Security:        a migration can no longer reach another app's tables, the guest list or the sign-in records: the gate refuses it before anything runs, including SQL run from a string (every execute, the functions that run a query given as text, bodies in languages other than sql and plpgsql), and the database refuses it too. One exception on Supabase: any login can create, move or drop Supabase's privileged extensions (its supautils add-on runs them as its superuser). The gate refuses that in migrations, and the migration-safety check's new first line (the database's extensions are the recorded ones, db/extensions.json; refresh with npm run db:extensions) catches it on the next preflight (design §5.9, sunset register entry 9). An edited applied file, or a file inserted before an applied one, is refused by name. The handover refuses to run before 0006 (it would have locked every guest out of sign-in) and verifies itself: every probe of the foundation and of each app it moves, asked before and after a trial handover in its own transaction, must answer identically, or nothing is written. No app's policy may own or read a reserved schema (public, auth, storage, extensions, foundation, foundation_signin, pg_*, information_schema and Supabase's own, including every supabase_* schema, pgsodium, pgsodium_masks, _realtime and _analytics); only the foundation's policy owns foundation. The runner also judges a policy against the ownership map: one app's policy owning or reading another app's schema is refused. fingerprint runs only from its owner's folder and only on files that match git. The shared runner refuses unless its ledger belongs to its owner role (before L3, or after an undo). Every db:roles transaction is one repeatable-read transaction (a visitor's write during the handover's check is not mistaken for a difference) and sets a 5-second lock timeout. On live, a database error inside the check is shown by its code and words, never a row's values. The migration-safety check adds a line: nothing in public outside the ownership map is master's. The extensions line names a version-only change calmly (most likely a Supabase platform update), still red, and keeps the alarm for anything else. The secret scanner learns the two new variable names (a line giving either one an address is a hit). Passwords are shown once on screen, never written to disk by any script.
  Compliance:      not yet
  Upgrading:       the full step-by-step phrasebook is docs/database.md. In order: rehearse on scratch (the foundation's test:scratch and login-proof, each app's rehearse); S ship VehicleComparo's 0019 the old way (npm run step-s checks the commit first); R release this version (tag v0.6.0) and move each app's migration-safety branch to it (npm install github:tetsupandoblox/tekkster-foundation#v0.6.0, commit), after which each app's preflight shows exactly one expected red line, the version line, until L2; L1 db:roles setup, then db:roles new-password once per deploy login; L2 npm run db:foundation (applies 0006 as master); L3 db:roles handover . ../MapsInteractiveFun from VehicleComparo's folder (refuses before 0006; checks every probe of the foundation and both apps before and after a trial handover, inside its own transaction, and commits only if all are identical; undo: db:roles undo); L4 db:roles fingerprint <owner> from that owner's folder, then each app's npm run db:migrate once (applies nothing). Then merge each app's branch and push. The deployed apps (each app's main) stay on 0.5.1 until that merge, which works: 0.6.0's database changes only add. Do L3 and L4 in one sitting. Each app's .env.local gains MIGRATE_DATABASE_URL (its own deploy login) and FOUNDATION_MIGRATE_DATABASE_URL (the foundation's), on the laptop only.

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
