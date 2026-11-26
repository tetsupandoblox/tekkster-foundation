# Changelog

One entry per release, one line per module, every time.

## 0.2.0 — 2026-11-26
  Identity:        every guest has a member ID (a random UUID); the guest list moves into the foundation's own database schema, with a see-through view under its old name so apps keep working; a names-only member directory; "who am I" returns the member ID; the sign-up bouncer has a foundation home. Emails are still readable by members until the stamps move to member IDs (next release)
  Access:          unchanged (not yet in the foundation)
  Classification:  not yet
  Security:        the foundation's own migration runner, with a fence (only schema foundation plus five named public wrappers), a ledger and an installed-version record; one scratch guard that also refuses the live project by its ID; database checks for identity and for the installed version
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
