# tekkster-foundation

The reusable floor for small, invite-only apps built on **Next.js** and **Supabase**.

Every app built on it gets the same tested building blocks:

| Module | Import | What it gives you |
|---|---|---|
| Shared sign-in cookie | `tekkster-foundation/cookie` | One sign-in for every app on the workshop domain |
| Email | `tekkster-foundation/email` | The one email shape every comparison uses |
| Member lookup | `tekkster-foundation/member` | "Who is signed in, and are they on the guest list?", decided by the database |
| Supabase clients | `tekkster-foundation/supabase/server`, `/supabase/browser` | Sign-in-aware database connections |
| Gate helpers | `tekkster-foundation/proxy` | Public paths, the session, and redirects that carry refreshed cookies |
| Checks | `tekkster-foundation/checks` | The checks every app's preflight runs |

The full design, including what comes next (identity, access, classification, the security baseline and compliance readiness), is in [`docs/design.md`](docs/design.md).

Ostiarch is the foundation's own admin site: it decides who may use which app, and with which role, and it shows the change log of those decisions. It lives in the `ostiarch/` folder of this repository, holds no service key and no database address, and is not part of the published package. To run it, copy `ostiarch/settings.example.txt` to `ostiarch/.env.local` (git-ignored; Next.js reads only that name) and fill in the two public values (its third, `CRON_SECRET`, is a password the host needs for the daily job that keeps the free database awake; a laptop can leave it empty).

## Install

In the app's `package.json`:

```json
"tekkster-foundation": "github:tetsupandoblox/tekkster-foundation#v0.4.0"
```

In the app's `next.config.ts`, so Next compiles the foundation's TypeScript:

```ts
transpilePackages: ['tekkster-foundation'],
```

The app needs `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. Nothing secret is needed to install: the repository is public.

**Where "no token needed" is really proven:** on Vercel's build. A clean clone on the owner's Mac also works, but that Mac has GitHub keys, so it can't prove that a machine with no keys can install. If a Vercel install fails, check that the repository is still public and the tag exists before suspecting the code.

The foundation also has a database half: its own migrations, applied with `npm run db:foundation` from the app. See [`docs/database.md`](docs/database.md).

Since 0.6.0 migrations run as limited database logins (one per app, one for the foundation), after one shared gate. Setup and the live steps are a copy-paste phrasebook in [`docs/database.md`](docs/database.md#migration-safety-060-the-live-steps).

## Upgrade

1. Read the new version's entry in [`CHANGELOG.md`](CHANGELOG.md). Its **Upgrading** line lists every step; when the first number changes, it says so loudly.
2. Change the tag in `package.json`, then run `npm install`. If npm keeps the old copy, name the tag outright: `npm install "github:tetsupandoblox/tekkster-foundation#vX.Y.Z"`. Commit `package-lock.json` too: Vercel builds from it, and the install check fails when it lags.
3. Run the app's preflight.

## Release ritual

1. `npm test` passes.
2. `npm run release:check` passes. It covers the tests, nothing personal in the repository, a clean working tree, and a changelog entry for this version.
3. Tag `vX.Y.Z`.
4. Push, with the owner's OK.

**Version numbers:** a change to the first number means upgrading needs work in each app. A change to the second number only adds: it's safe, though its Upgrading line may ask for one command (such as `npm run db:foundation`). A third number is for fixes. There's one version for the whole foundation, so every release is a set that was tested together.
