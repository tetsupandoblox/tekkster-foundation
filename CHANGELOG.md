# Changelog

One entry per release, one line per module, every time.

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
