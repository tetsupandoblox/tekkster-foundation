# tekkster-foundation — the reusable floor every app stands on

**Design document · 25 November 2026 · The owner and Boswell**

**Status:** builder-checked; awaiting the owner's approval.

**Where it lives:** here, in the foundation repository. Approved 2026-11-25.

---

## 1. What this is, and why

The owner builds small apps for invited friends at **tekkster.works**. There are two today:
- **VehicleComparo**, at vehiclecomparo.tekkster.works
- **Palimpath**, at palimpath.tekkster.works

He plans more. Some will have nothing to do with these two.

Each app has needed the same foundations: who someone is, what they may do, who may see each piece of data, the security basics, and an honest account of what happens to people's data. So far each app built these for itself, and Palimpath borrowed from VehicleComparo.

**This design gathers those foundations into one reusable, versioned package: `tekkster-foundation`.**

### In the owner's words

> "Authentication should almost be a module, that I can reuse for 10 applications. Data classification in a relationship database should be a module as well, so I can reuse that over and over."

> "I want some mechanism to avoid making compliance difficult in the future on the off off chance that something I build needs to meet some security framework or privacy framework or ai usage permission framework."

> "At every step, I want to do things the right way, and in a way that's reusable (if at all possible, cuz, I'm aware some things won't be reusable)."

### Why now

Both apps are small. Fixing the shape now costs days. Fixing it after itineraries, groups and real data exist costs weeks, plus risk to people's data.

There is also a privacy gap to close today:
- Emails are used as each person's ID, stamped in many columns. A person's email should be visible only to themselves and to the app's stewards (owner and admins), never to other members, in any app. Step 2 makes that the rule everywhere.

The apps show names on screen, so this is invisible in use. But it is exactly the kind of basic flaw an outside scanner finds.

---

## 2. The governing principle: design for the whole, build for the next

The owner has watched both failure modes at work.
- **Building everything first** takes a year or two. The world changes underneath, and the project becomes a never-ending nightmare.
- **Never building with the future in mind** makes every feature slower to ship, raises the bug count, and piles up bloat.

So this design follows three rules:

1. **Design the full shape now.** Nothing built today may block a later step. That covers groups, sub-groups, sharing with picked people, finer roles, high security and compliance.
2. **Build only what a real feature needs now.** A part nobody uses yet can only be tested against made-up examples, and made-up examples hide the worst bugs.
3. **The module IS what is built.** If 10% of the ideal security is built, the foundation holds that 10%. When it grows to 20%, the foundation grows with it. A new app installs the latest version and starts at 20% on day one.

**Never take shortcuts.** Every part that is built, is built properly.

Throughout this document, each part is marked one of three ways:
- **BUILD NOW**
- **DESIGNED, LATER**: the shape is fixed now and nothing may block it, but no code is written yet
- **NOT PLANNED**

---

## 3. Goals, non-goals, anti-goals

### Goals
- **G1.** One package, installed by version, that gives any new app identity, access, classification, the security baseline and compliance readiness.
- **G2.** No person's email is visible to another guest, except to the people who manage the guest list.
- **G3.** Every column in every app's database carries a label saying what it is and who may see it. A build fails if a label is missing, or if the database's real behavior doesn't match the label.
- **G4.** An outside scanner probing the live sites finds none of the well-known basic flaws.
- **G5.** Someone with a compliance checklist can get honest answers fast: what data, whose, why, how long, who can see it, which outside companies, which AI.
- **G6.** Adding a future rung (groups, sharing, a new role) is new code on a ready shape, never a teardown.

### Non-goals (for now)
- Being certified against any framework. Assessment-ready, yes. Compliant, not promised.
- Big-data scale. The realistic size is about 25 accounts within a year, maybe 40–50.
- A vault-grade build. The only truly private data today is email addresses.

### Anti-goals: failure even if it technically works
- **Building a cathedral for four friends.** Any part with no current feature that needs it, built anyway, is a failure.
- **Security that relies on secrecy.** The foundation is public, so it must be safe with attackers reading it.
- **Multi-tenancy** (separate walled-off customers inside one app). The owner: "one step shy of multi-tenanting, which I won't worry about for anything built in tekkster.works." Groups and sub-groups are the furthest this goes.
- **Checks that cry wolf.** A check that's often red for no reason gets ignored, and then its real alarms are worth nothing. Precision beats recall.

---

## 4. Constraints (already decided and still in force)

| Constraint | Source |
|---|---|
| Both apps share ONE Supabase project (named "vehiclecomparo"), ONE guest list (`foundation.members` since foundation 0.2, seen by apps through the `public.members` view), ONE sign-in cookie (`sb-tekkster-auth`). | Online plan, 2026-11-24/25 |
| Only the owner's own apps may ever live on a `*.tekkster.works` address: the shared cookie reaches all of them. | `lib/shared-cookie.ts` |
| Palimpath's live code and server hold no master keys. In Vercel, only the two `NEXT_PUBLIC_SUPABASE_*` values. Never use the Vercel–Supabase integration. | Protection 1 |
| The owner runs every change to the live database himself, with the `!` command. Nothing changes the live database on its own. | Standing rule |
| `OWNER_EMAIL` and every real email stay out of git. The foundation repository is **public**, so this applies doubly. | Standing rule |
| Sign-in is Google only today. Microsoft is paused (`AZURE_EDOV_CONFIRMED=false`). | 2026-11-24 |
| Stack: Next.js 16.4.6, React 19, TypeScript, `@supabase/ssr` 0.12.7, Postgres row-level security, Vercel Hobby. | Both apps |
| Preflight style: every check prints a positive count, and every check is sabotaged red once before it is trusted. | Build discipline |
| Writing for the owner: plain words, one idea per sentence. Don't say "refactor" or "rewrite"; call it *extract*, *add alongside*, *cleanup as we go*. | CLAUDE.md |

---

## 5. Approaches considered

### 5.1 How the foundation travels between apps

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | **Copy identical files into each app**, with preflight comparing them byte for byte (how `shared-cookie.ts` works today). | No setup. But every upgrade is a hand copy into every app, and copies fall behind. It carries the database side poorly. | Rejected: "the module ramps up, the next app starts there" becomes a manual chore. |
| **B** | **One foundation repository that each app installs by version.** | One more repository and a small release ritual. In exchange, new apps start at the latest version, and old apps upgrade when the owner has time. | **Chosen by the owner.** In his words: "As I move on from the current project and on to other projects, the foundational modules continue to grow, but the older apps get left behind." |
| C | **Move every app into one big repository.** | Redoes both Vercel setups and moves a lot of history. It ties unrelated future apps to this family. | Rejected: works against "reusable in future unrelated applications." |

### 5.2 One version, or one version per module?

The owner asked whether modules maturing at different rates would get confusing.

**Decision: one version number for the whole foundation.** The modules lean on each other: classification uses access, access uses identity, and security checks all three. With a version per module, someone eventually has to ask whether Identity 4 works with Access 2 and Classification 3, a combination nobody tested.

One version means every release is a set that was tested together. Each module's story still shows, in the changelog (see §6.4).

**When to split a piece out:** only if it becomes useful far outside these apps, or an app is built on different tools. Neither is likely soon, and splitting later is easy.

### 5.3 Public or private repository?

**Decision: public.** the owner: "why make it private?"

- **Attackers don't need the code.** They probe the live sites, and the database address and public key are already sent to every browser. Protection comes from the rules, not secrecy. This is the old rule of designing as if the attacker has the blueprints.
- **Public repositories get free GitHub guards:** code scanning (CodeQL), secret-scanning push protection, and dependency alerts. On private repositories, code scanning is a paid add-on.
- **Vercel fetches a public package with no token.** A private one needs an access token per app, which is one more secret to look after.
- The owner's analogy was hiding a Wi-Fi network's name. It didn't stop anyone, and the devices broadcast the hidden name everywhere looking for it. Obscurity that costs something and barely slows an attacker is a bad trade.

**Free quiet, not counted as protection:** the foundation isn't advertised. No links from the apps, and no "how my apps are secured" page.

---

## 6. The foundation repository

### 6.1 Contents

```
tekkster-foundation/
  README.md            what it is, how to install, how to upgrade
  CHANGELOG.md         one entry per release, module by module (§6.4)
  docs/
    design.md          this document
    vocabulary.md      the labels: every axis and value (§9)
    control-map.md     compliance frameworks ↔ how we meet them (§11)
    upgrading.md       one section per major version
  src/                 TypeScript: sign-in, gate, roles, labels, checks
  sql/                 database setup, as numbered, versioned migrations
  checks/              the preflight checks every app runs
  templates/           what a new app copies once: privacy page, inventory, registers
```

### 6.2 How an app installs it

- As a git dependency, pinned to a release tag, for example `"tekkster-foundation": "github:tetsupandoblox/tekkster-foundation#v1.0.0"`.
- Shipped as TypeScript source. Each app lists it in Next's `transpilePackages`.
  - **Builder:** confirm this works on Vercel's build. The alternative is a `prepare` build step.
- Each app's own preflight imports `checks/` and runs every foundation check alongside its own.

### 6.3 The database side, when apps share one database

**This is the trickiest part of the design.** Code versions live in each app, but the database is shared. VehicleComparo could be on foundation 1.4 while Palimpath is on 1.6, both talking to the same database.

**Rules:**

1. The foundation owns its own database schema, `foundation`. It records which version is installed, in `foundation.installed`.
2. **Within one major version, database changes only add.** New columns, tables and functions are fine. Nothing an older 1.x expects is removed or changed in meaning. So a database on 1.6 serves an app on 1.4.
3. The database is upgraded to the **newest** version any app on it needs. The owner runs this with `!`.
4. Each app's preflight checks two things: the database's installed major equals the app's major, and the database's version is at least the app's. If not, preflight goes red and says exactly which upgrade to run.
5. **A major version that changes the database** is marked in its release notes: "every app on a shared database upgrades together." That's rare by design.
6. For a future app with its **own** Supabase project, the same migrations install into an empty database. The foundation must never assume the tekkster.works database.

### 6.4 Releases

- **Version numbers:** a change to the first number (2.x → 3.0) means upgrading needs work in each app, and `upgrading.md` says exactly what. A change to the second number (2.3 → 2.4) means safe, nothing to do. A third number is for fixes.
- **Changelog entry shape, one line per module, every release:**

```
## 2.3 — 2027-03-04
  Identity:        unchanged
  Access:          unchanged
  Classification:  unchanged
  Security:        sign-in rate-limit check added
  Compliance:      unchanged
  Upgrading from 2.2:  safe, nothing to do
```

- **Release ritual:**
  1. The foundation's own tests pass.
  2. Its own preflight passes, including the "nothing personal in a public repository" check (§10).
  3. Tag the release.
  4. Push. The owner approves every push, as with the apps.

---

## 7. Block 1 — Identity: who are you?

### Today (at design time, 2026-11-25)
- One guest list, `public.members`. Its key is the email. (Since foundation 0.2 it lives in `foundation.members`, with a `public.members` view.)
- People are stamped by email in 11 columns.
- `current_email()` picks the provider-verified address from `auth.identities`. It's in use by both apps and battle-tested.
- The sign-up hook blocks strangers before an account is created.
- There's one shared cookie.

### Built now (BUILD NOW)

**1. Every person has a member ID.**
- **Format: a standard random UUID**, such as `3f8a1c2e-9b4d-4e7a-8c15-2d6f0b9e4a71`. There are about 3.4 × 10³⁸ possible values, so the format never needs to change, at any size. Nobody can count members or guess the next ID from one. The owner asked for IDs that would survive "hundreds of millions of accounts"; this does, with room to spare. **Builder:** use the time-ordered variety (UUID version 7) if the database offers it, else version 4. Both look identical, so switching later reformats nothing. Every ID anywhere in the foundation (members, groups, grants, app rows) uses the same format.
- It's a random ID made when the owner adds them to the guest list. That happens before they ever sign in, which is why it can't be the sign-in system's user ID.
- On first sign-in, the member row is linked to the sign-in account (`user_id`). It is also linked to the provider's own permanent ID for that account, in `foundation.identities (member_id, provider, subject)`.
- **After that first link, who you are comes from the provider's permanent ID, never the email.** Emails can be renamed or reused; the provider's ID can't. The verified email is used only once, to match the invitation. This is also the shape company sign-in systems use (§16).
- **Every person-stamp in every app stores the member ID, never an email.**

**2. Emails are visible only to:**
- the person themselves
- the people who may manage the guest list: today the owner and admins, because the admin page shows emails to manage invitations

**3. A member directory: ID, display name, and nothing else.** Every member can read it, so apps can show "edited by a friend".

**4. "Who am I" is decided by the database**, as today (`my_member()`), and now returns the member ID too. It's re-homed into the `foundation` schema. Compatibility wrappers stay in `public` until both apps have moved (§12), because both apps call them today.

**5. Moved into the foundation package:**
- the shared-cookie helper
- the three Supabase client factories (server, browser, proxy)
- the gate helper: public paths, signed in, on the guest list, then let in
- the sign-up hook
- `current_email()`'s verified-address rule

**6. Leaving.** When someone leaves the guest list, their member row becomes a **"former guest"** tombstone:
- Their name is replaced, their email removed, and their sign-in record deleted.
- Their ID stays, so history ("changed by a former guest") remains truthful and nothing breaks.
- Today the privacy page promises "Just ask the owner… he'll delete your sign-in record." The tombstone is how that promise is kept properly.

### DESIGNED, LATER
- **Per-app membership:** "A friend may use VehicleComparo but not app #3." Shape: a `foundation.app_access (member_id, app)` table. Absent today means every member gets every app, so nothing changes until it's needed.
- **More sign-in methods.** Each one triggers the privacy-pages tripwire, as today.

---

## 8. Block 2 — Access: what may you do?

### Today
- VehicleComparo has three roles: owner, admin, member.
- Its checks are named for what they allow: `can_administer`, `can_manage_admins`, `can_set_cap`, `can_edit_values`. Each check is written twice, in SQL (the real lock) and in TypeScript (the convenience).
- Owner rules are enforced by the database: exactly one owner, ownership only handed over, nobody demotes themselves, the last admin can't go.

### Built now (BUILD NOW)

**1. Roles become rows, not a hard-coded list.**
- `foundation.roles`: owner, admin, member, each with a rank.
- Adding "content admin" later is one new row plus the capabilities it gets. No code change.

**2. Capabilities have one source of truth.**
- `foundation.role_capabilities` says which role has which named capability.
- There's one SQL check, `foundation.can('manage_guests')`, and one TypeScript check, `can(member, 'manage_guests')`. Both read the same declaration.
- Each app declares its own capabilities (VehicleComparo: `edit_values`, `set_ai_cap`). The foundation declares the shared ones: `manage_guests`, `manage_admins`, `transfer_ownership`.
- Preflight checks that the TypeScript and database sides agree.
- **The capability list is closed.** Asking about a capability that isn't registered is a "no", never an error that lets things through. The build fails if code names an unregistered capability.
- `can()` is the **only** entry point. A future policy engine (attributes, approvals, separation of duties) can sit behind it without any app changing.
- **Builder's choice:** how the two sides share one declaration (generated code, or a declaration file that preflight compares against the database).

**3. The owner rules move into the foundation, as they are.** They're already tested in VehicleComparo.

**4. Every app row that could ever be shared has an owner and a stable ID.**
- That means an `owner_id` (a member ID) and a random `id`.
- **This is the one precondition that makes all later sharing possible without rework.** Classification (§9) checks for it.

### DESIGNED, LATER (shapes reserved; none of it built)

| Later rung | Reserved shape | First feature likely to need it |
|---|---|---|
| **Sharing with picked people** | `foundation.grants (resource, grantee, action, granted_by, expires)`. The grantee is a member, a group, or a link. | Palimpath playback studio: "share this playback setup with a friend" |
| **Groups** | `foundation.groups (id, name, parent_id)` and `group_members (group_id, member_id, role_in_group)` | Palimpath trip planning |
| **Sub-groups** | The same table: `parent_id` points at the parent group. Whether a group's members can see its sub-groups is decided when it's built. | Research groups (dream big) |
| **Actions** | view, approve ("yes, let's do that"), copy-and-redo, edit, manage | As each feature needs them |
| **Attributes** (ABAC) | Checks may later look at facts about the person or the row, such as "trip starts within 30 days". Capability checks stay the only entry point, so this slots in behind them. | Not foreseen |
| **Share links** | A grant whose grantee is an unguessable token, with an expiry, always revocable | Palimpath playback, VehicleComparo results to non-members |

---

## 9. Block 3 — Classification: what is this data, and who may see it?

### 9.1 The label

**Every column in every app schema gets a label. Every table gets a row rule.** Labels are stored in the database, in `foundation.labels`. They're written by a helper, `foundation.label(...)`, called in the same migration that creates the column.
- **Why the database:** the labels travel with the schema, can be queried, and checks can read them live.
- **Why not Postgres comments:** comments are free text and easy to overwrite by accident.

**Every label has these answers** (exact spellings go in `vocabulary.md`):

| Answer | Values | Built now? |
|---|---|---|
| **Who can see it** (the rung) | `server_only` · `me` · `picked` · `group` · `subgroup` · `members` · `stewards` (the people who manage the guest list) · `link` · `public` | **Rules built now:** `server_only`, `me`, `members`, `stewards`. The other spellings exist so labels can name them, but a label using an unbuilt rung fails preflight ("rung not built yet"). |
| **Default** | a rung | Recorded now. While user settings don't exist, the default is what applies. |
| **Ceiling**: the most open it may ever be | a rung | Recorded now. Enforced once user settings exist. Example: an itinerary's ceiling is `group`, so travel dates can never become public by accident. |
| **Personal?** | `no` · `identifier` (a member ID) · `contact` (email) · `about_person` (content describing or created by a person) · `special` (health, genetic, beliefs and other special-category data) | Built now |
| **Sensitivity** | `public` · `internal` · `confidential` · `restricted` | Built now |
| **Why kept** | short plain text | Built now |
| **Kept for** | `while_member` · `forever` · a duration · `until_deleted_by_owner` | Built now as a declaration. Automatic clean-up is DESIGNED, LATER. |
| **May leave the app?** | `no` · `export` (PDF, download) · `aggregate_only` | Built now as a declaration |
| **Sent to** | outside companies this data flows to, such as `anthropic` | Built now, and cross-checked against the vendor list (§11) |
| **Counted?** | whether it may feed anonymous statistics, and the minimum crowd | DESIGNED, LATER (§9.3) |

**Fail closed:** a column whose label is missing or unreadable at runtime is treated as `server_only`.

**The two-key rule:** data labelled `restricted`, or personal `special`, needs **both** a high enough clearance **and** an explicit grant naming the person or group. No broad rung (`members`, `link`, `public`) can ever unlock it. Preflight rejects any such label whose ceiling is a broad rung.

**A column may be narrower than its table's row rule, never wider.** Example: guest-list rows are `members`, but the email column is `stewards`.

### 9.2 How labels are enforced, and checked

**Enforcement:**
- **Row rules come from the label.** A small fixed set of foundation-provided policy builders, one per built rung, creates the row-level security policies from the table's label. An app doesn't hand-write row policies for a labelled rung. A table needing something special declares it, and preflight lists it as hand-made.
- **Narrower columns are not given to the signed-in role directly.** They're served only through a foundation function that applies the column's rung. Postgres column permissions can't depend on which row you're reading, which is why this goes through a function.

**Checks (preflight, every build):**
1. Every column in an app schema has a label, and no label points at a missing column.
2. Every table has a row rule, row-level security on, and permissions granted exactly as the label implies.
3. **Behavior, not just wording.** Preflight signs in as two test members and as a stranger. Then it verifies each can see exactly what each label says, and nothing more. This extends VehicleComparo's existing "① strangers read nothing" check. A rule's text can look right and still leak; behavior can't.
4. Every table whose ceiling is above `me`, or that is `about_person`, has `owner_id` and `id` (§8, point 4).
5. No label uses an unbuilt rung.

### 9.3 Anonymous counts (DESIGNED, LATER)

Wanted later:
- "most-researched cars this week"
- "most common search criteria"
- "most-planned trails"

**The rule, fixed now:** a count only appears when at least *k* different people are behind it. *k* is set per statistic, with a floor of 5.

With 4 guests, "1 person searched for a hearse with a hot tub" isn't anonymous: everyone knows who it was. Counts are computed on the server from labelled columns whose "Counted?" answer allows it. Only the counts leave the server.

---

## 10. Block 4 — Security baseline: are the walls up?

**Goal: someone probing the live sites finds none of the well-known basics missing.** Every item is a preflight check, run on every build of every app.

### Built now (BUILD NOW)

Existing checks are moved into the foundation. New ones are marked ★.

| # | Check | Notes |
|---|---|---|
| S1 | A signed-out visitor (anon) can read nothing, call nothing, and see no views | From VehicleComparo ① / ①c / ①d |
| S2 | Every table has row-level security on and explicit permissions. New tables get nothing by default. | From VehicleComparo 0002/0004 |
| S3 | Every privileged ("security definer") function has `search_path = ''` and isn't callable by public or anon unless listed | From ①c |
| S4 | Database rules (owner, last admin, self-demote, who-did-it stamps) behave as written | From ①e |
| S5 ★ | The built browser code contains no secret key | Protection 1, made machine-checked. Checking Vercel's stored settings would need a new Vercel credential on the Mac, so that part stays a manual checklist item (§15.7). |
| S6 ★ | No secrets, emails or personal details in git, run on the foundation itself too. GitHub push protection switched on for all three repositories. | Public-repository guard |
| S7 | Security headers on every app: frame-ancestors, nosniff, referrer policy, **HSTS with includeSubDomains** | ★ **Gap found while writing this:** VehicleComparo sends no HSTS header. It's covered only for browsers that have visited tekkster.works first. |
| S8 | Shared cookie: name, domain, `secure` on family addresses; foundation copy only, no app-local copies | From "one sign-in" |
| S9 | The gate: every page and API route is either on the reviewed public list or checks membership | From Palimpath's gate check |
| S10 ★ | Dependencies: no known high or critical holes (`npm audit`). Dependency alerts on in GitHub. | |
| S11 | Live sign-in settings: only the expected providers on; sign-up guarded by the hook | From the privacy tripwire |
| S12 ★ | **Outsider probe**, run by the owner after each release and monthly. A script tries the live sites and the live database API with no sign-in, and must get nothing. The non-member part is a manual checklist step, done with a spare Google account (§15.6). | Tests the real thing, not the code |
| S13 ★ | Anything that spends money (AI calls) has a cap and requires membership | VehicleComparo has this; now it's checked |
| S14 ★ | Row rules are **forced**: they apply even to the table's owner. The foundation's own control tables have no allow-rules at all, so they're reached only through its functions. | **Builder:** verify how Supabase's admin role treats forced rules, and record it |
| S15 ★ | Privileged database functions are owned by a dedicated account that can't log in and can't skip row rules, never by the all-powerful admin account | Limits what a bug inside one can do |
| S16 ★ | "Not allowed" and "doesn't exist" give the **same** answer (one not-found response) for every resource and share link | No probing to learn what exists |
| S17 ★ | Migration fingerprints: each applied migration's fingerprint (SHA-256) is recorded, and the runner refuses to go on if an applied file has changed since | Applies to the foundation's runner, and is adopted by each app's runner during its move |
| S18 ★ | Rule tests run as an ordinary signed-in user, never as the all-powerful admin, which skips the rules and so hides holes. The full suite runs on the scratch database (§15.8). | |

### DESIGNED, LATER
- A full Content Security Policy that also limits scripts. That's hard with MapLibre's worker. It comes in a 1.x release, sabotage-tested.
- Rate limits on the app's own endpoints, beyond the built-in limits on Supabase sign-in.
- A security-event log (failed sign-ins, refused requests).

---

## 11. Block 5 — Compliance readiness

**Goal: assessment-ready, not certified.** A reviewer with any common checklist gets honest answers quickly, gaps included.

### Built now (BUILD NOW)

| Part | What it is |
|---|---|
| **Data inventory** | Generated from the labels into each app's `docs/data-inventory.md`. Preflight fails if it's out of date, so it's never stale. |
| **Vendor list** | `docs/vendors.md` per app, in a foundation format: each outside company, what it receives, whether it may train AI on it. Today: Google, Supabase, Vercel (free plan may train AI), Anthropic (VehicleComparo). Preflight cross-checks it against the labels' "Sent to" answers, and against the code (an AI SDK import with no vendor entry goes red). |
| **AI-use register** | Each place an app sends data to an AI: what is sent, from which labels, why. VehicleComparo's comparison goal text and vehicle names to Claude is the first entry. |
| **Control map** | `docs/control-map.md` in the foundation. Rows are requirements from common frameworks: NIST CSF 2.0, ISO 27001's controls, SOC 2, GDPR, California's privacy law, the EU AI Act's transparency duties, NIST's AI Risk Management Framework, and ISO 42001. Each row says *how we meet it*, *the evidence*, or *gap, left on purpose*. Grouped by the ten questions they share (§11.1). Each app adds a short overlay. |
| **The ramifications tripwire** | Preflight goes red when a new personal column, a new vendor, or a new AI use appears. To turn it green, someone writes a one-line decision in `docs/decisions.md`, like "yes, trip notes go to Claude, because…". **It is never blocked, but it is never silent.** This grows out of today's "privacy pages keep up" check. |
| **Privacy page check** | The current check, generalized: each app's privacy page must account for every sign-in method, every personal-data kind in the inventory, and every vendor. |
| **When things go wrong** | A one-page plan (who to tell, what to check, what to change) and a log. These are templates. |

### 11.1 The ten questions the frameworks share

1. What data do you hold? → inventory
2. Which is about a person? → "Personal?"
3. Why do you keep it, and for how long? → "Why kept", "Kept for"
4. Who can see it? → rungs, access
5. Can you prove who did what? → audit trail (VehicleComparo's history; append-only, member IDs)
6. Can a person get a copy, or be deleted? → export-me and delete-me
7. Which outside companies touch it? → vendor list
8. Where does AI see it? → AI-use register
9. Is it secured? → security baseline
10. What happens if something goes wrong? → the plan and the log

### DESIGNED, LATER
- **Export-my-data and delete-me tools.** They're possible because every person-reference is a member ID and every personal column is labelled. Today, leaving is handled by the owner with the tombstone (§7).
- **Automatic clean-up** by "Kept for".
- **Framework-specific evidence packs.**

---

## 12. Order of work

Each step gets its own plan, one at a time.

> **The current order lives in [ostiarch-design.md §7](ostiarch-design.md#7-phases-each-one-useful-on-its-own)** (the owner's order of 12 Dec 2026). Steps 3–5 below land there as "labels, then foundation 1.0", after Ostiarch's two-step sign-in and a clean install release. This table is kept as the original plan.

| Step | What | Why this order |
|---|---|---|
| **1. Foundation skeleton** | The public repository, the install pipeline, the release ritual, and the move of what already exists and works (shared cookie, Supabase clients, gate helper) into it. Both apps install foundation 0.1 and behave exactly as today. | Proves the pipeline end to end with known-good code before anything new. |
| **2. Identity and access** | The `foundation` schema, member IDs, private emails, member directory, role rows, capability source of truth, owner rules. Compatibility wrappers keep both apps working throughout. | Everything else refers to member IDs. |
| **3. Classification** | The labels table and helper, the vocabulary, the policy builders, the five checks. | Needs member IDs for `me` and `owner_id`. |
| **4. Security baseline** | S1–S13 as foundation checks. | Many need the classification checks. |
| **5. Compliance readiness** | Inventory generator, registers, control map, tripwire. | Built from the labels. Release this as **foundation 1.0**. |
| **6. VehicleComparo moves onto 1.0** | Detailed below. | The app with real data and the email problem. |
| **7. Palimpath moves onto 1.0** | Palimpath's schema is empty today, so this is small. Its privacy pages are fed by the inventory. | Last, because it's simplest. |

### Step 6, VehicleComparo, in more detail (its own plan)

1. Add member-ID columns beside the 11 email stamps, fill them, switch the stamp triggers and app code over, then drop the email stamps. This touches the live database, so the owner runs every step.
2. Narrow the guest-list read rule.
3. Label all 13 tables.
4. Add HSTS.
5. Privacy wording (the old "Part 2b"), including the Anthropic line. Verify the claim before publishing it: *"Comparisons are answered by Anthropic's Claude AI, which sees what you type and the vehicles involved, but not your name or email."*

**Where VehicleComparo's tables live (Boswell's call, flagged):** move them from `public` into their own `vehiclecomparo` schema during step 6.
- The rule "each app owns one schema; the foundation owns `foundation`" is what lets labels, checks and future apps share one database cleanly. Leaving `public` mixed would be the shortcut.
- Cost: the app's database client must name the schema, and the schema must be exposed to the API.

### Precondition, not ordering

Both apps use the shared database. At every step, the database must serve both the old and the new app code, until both have moved. Each plan states which wrappers exist and when they go. Removing a wrapper is its own step, done only after preflight on both apps confirms nothing calls it.

---

## 13. Left to the builder

- The exact table and column names inside `foundation`, within the shapes given here.
- How TypeScript and SQL share the capability declaration (§8).
- The label-writing helper's exact signature and the vocabulary's final spellings (§9.1).
- How the inventory file is formatted.
- Test framework for the foundation's own tests. Follow the apps' existing style: `tsx` scripts, positive counts, sabotage.
- Whether the foundation ships TypeScript source with `transpilePackages`, or builds on install (§6.2). Verify on Vercel either way.

---

## 14. Calls Boswell made (for the owner to check)

1. **Stewards see emails.** Owner and admins can see emails because they manage invitations. Everyone else sees names only.
2. **Former guests become tombstones**, not deleted rows, so history stays truthful.
3. **VehicleComparo's tables move to their own schema** during step 6.
4. **Labels live in a database table**, not in Postgres comments.
5. **Minimum crowd for anonymous counts: at least 5 people.**
6. **Foundation 1.0 = steps 1–5 together** (now after Ostiarch's phase 2 and the clean install release: see ostiarch-design.md §7). The apps move onto 1.0, not onto partial versions. The exception is 0.1, which only proves the pipeline.
7. **Roles and capabilities carry the app's name from day one** (§15.3).
8. **A re-invited former guest gets a new member ID**; old history stays "former guest" (§15.5).
9. **No new credentials.** No database secret in CI, no Vercel token (§15.1, §15.7).

---

## 15. Settled during the builder review

A fresh reviewer read this document as if they had to build from it. These are their questions, with the answers now part of the design.

### 15.1 Where checks run, and with what credentials
There are two tiers. **No new secrets anywhere.**

| Tier | Runs | Needs | Contains |
|---|---|---|---|
| **Build checks** | In every build, on the Mac and on Vercel (`prebuild`). A failure stops the deploy. | Nothing secret: they read only the repository and the built files | S5, S6, S7, S8, S9, S10, the static label checks (every new column in a migration has a label call), the vendor and AI-register cross-checks against the code, the inventory-is-current check |
| **Database checks** | In preflight, on the owner's Mac, with the database master URL as today. **Required before every push**, as today. | The existing Mac-only database URL | S1–S4, S11, S13, the live label and behavior checks (§9.2), the version check (§6.3) |

A CI runner holding a database credential was rejected. It would be a new long-lived secret outside the Mac, which our own security pillar says no to at this scale.

### 15.2 Who applies foundation migrations
- **The foundation ships its own migration runner**, with its own ledger in `foundation.applied_migrations`. The owner runs it with `!`, from any app that has the foundation installed. It applies whatever that installed version contains.
- Each app's runner keeps its existing fence (Palimpath's runner refuses anything outside its own schema). The fences aren't widened.
- The foundation runner may touch only `foundation`, plus the named `public` compatibility wrappers. It has a fence of its own, checked the same way.
- `foundation.installed` is written by this runner alone.

### 15.3 Roles are per app (shape now), global in practice (today)
- Role assignments are `(member_id, app, role)`. Capabilities are `(app, role, capability)`.
- Today every member has the same role in every app. The migration writes one row per app.
- "A friend is admin of app #3 only" later is a data change, not a teardown (G6).
- Foundation capabilities (`manage_guests`, `manage_admins`, `transfer_ownership`) live under the app name `foundation`. The guest list is shared, so who manages it is decided once.

### 15.4 Where the guest list lives
- It moves to `foundation.members` in step 2.
- `public.members` becomes a compatibility view, and the existing `public` functions become thin wrappers, until both apps have moved. Then they're removed as their own step.
- The sign-up hook moves to `foundation.hook_before_user_created`. That needs **one hand change in the Supabase dashboard** (Authentication → Hooks), which the owner does during step 2. The old hook stays working until he has.

### 15.5 Stamps naming people no longer on the guest list
- Step 6 first **counts** emails in the 11 stamp columns that match no current member, and reports the count before changing anything.
- Each distinct orphan email becomes a **former-guest tombstone** (no name, no email kept). Its stamps point there. No stamp is left empty and no history is lost.
- **Re-invited former guests get a new member ID.** Linking them back to the old one would mean keeping something that identifies them after they left, which the leaving promise rules out. Old history keeps saying "former guest".

### 15.6 Test identities
- The behavior checks (§9.2, check 3) **fake identities inside rolled-back transactions**, as VehicleComparo's preflight already does (made-up sign-in claims, never committed). No test accounts are added to the real sign-in system.
- The live outsider probe (S12) is scripted for the "no sign-in" part. The "signed in but not on the guest list" part is a manual checklist step, with a spare Google account the owner picks. Its login is never stored.

### 15.7 Vercel settings check
S5 checks the built browser code only. Checking Vercel's stored settings stays a manual checklist item in each release. A Vercel token on the Mac would be a new credential for a check that changes rarely.

### 15.8 A scratch database: yes (the owner, 2026-11-25)
- A second free Supabase project, `tekkster-scratch`. The free plan's second slot is open because Palimpath joined VehicleComparo's project on 2026-11-24.
- It holds **made-up test data only**, never copies of real guests.
- Its master URL lives only on the Mac, in a separately named variable (for example `SCRATCH_DATABASE_URL`). Then no command can reach the live database by accident.
- The owner creates it by hand during step 1, with a copy-paste phrasebook.
- **Uses:**
  - the foundation's own tests
  - proof that the foundation installs into an empty database (§6.3, rule 6)
  - a full rehearsal of step 6 against made-up data shaped like VehicleComparo's (including orphan stamps), before anything touches the live database
- It pauses after about a week unused. One click in the dashboard wakes it. The keepalive ping is **not** pointed at it, because pausing is fine for a test bench.
- The undo-bubble checks on the live database stay as they are. They test the real thing.

---

## 16. Company-ready: reaching company-grade security fast

### Why this section exists
The owner, 2026-11-25: if an app ever moves from tekkster.works to a company-sponsored project, "I'll probably have less than 72 hours to achieve the security level" a company expects. The yardstick is an enterprise sign-in design reviewed on 2026-11-25.

**The goal is not to build company-grade security now.** It is to make sure every company requirement has a **switch point already in the foundation**, plus a rehearsed set of steps to flip it.

The source document is not named or quoted in this repository. It came from a work context, and this repository is public.

### The table

| A company will typically require | Switch point in the foundation | Built now | To flip it | Rough time |
|---|---|---|---|---|
| **Sign-in through the company's own system** (Entra ID, Okta and the like) | Identity is mapped by `(provider, subject)` (§7), and apps never touch the sign-in system directly, only through the foundation's helpers | The mapping, and the one-door rule | Add the company's provider: Supabase's own Microsoft sign-in, single sign-on (SAML, a paid Supabase plan), or Supabase "third-party auth", which accepts another provider's tokens. Then link members by subject. | Hours, plus the company's own approval steps |
| **Two-step sign-in (MFA)** | Capabilities may later require "signed in strongly". Read from the sign-in token's record of how you signed in. | DESIGNED, LATER | Turn on two-step sign-in in the provider, then mark the sensitive capabilities | Hours |
| **Short sessions and instant removal** | Membership and roles are checked **live** in the database on every request, not trusted from the token. Removing someone works at the next request. | Yes, already true today | Shorten the token lifetime in Supabase's settings | Minutes |
| **Audit log of who did what** | Member-ID stamps, plus append-only history (VehicleComparo) | Stamps yes; one shared audit table, DESIGNED, LATER | Add the `foundation.audit` table and a trigger per table, from the labels | A day |
| **The company's own infrastructure** | The foundation installs into an empty database (§6.3, rule 6), rehearsed on the scratch database | Yes | New database, run the foundation installer, move the app's data | A day |
| **Least privilege and separation of duties** | Closed capability list, `can()` as the single entry point (§8), roles per app (§15.3) | Shape yes | Add roles, and approval rules behind `can()` | Hours to days |
| **Data classification** | Labels on everything (§9), the two-key rule | Yes | Map the company's levels onto ours, in `vocabulary.md` | Hours |
| **A security test (pen test) and evidence** | Control map, inventory, registers (§11), outsider probe (S12) | Yes | Hand over the evidence pack | The company's timeline |
| **Programs and AI agents connecting securely** | NOT PLANNED. Noted only so it isn't forgotten. | No | Its own design, if ever needed | Weeks |
| **Many customer companies in one app (multi-tenancy)** | Anti-goal (§3). A company app gets **its own** database instead (row 5). | No | Not applicable | |

### Honest limits
- 72 hours is realistic for the technical switches, because the switch points exist and the steps were rehearsed.
- Not in our control: the company's own security review, which often takes weeks, and any paid plan a company-grade option needs.
- **BUILD NOW, as part of 1.0:** `docs/company-ready.md` in the foundation, the step-by-step version of this table as a copy-paste phrasebook. The steps that need no paid plan and no company (short sessions, installing into an empty database) are rehearsed on the scratch database before 1.0 is released. The rest are written down but not rehearsed, and are marked that way.
