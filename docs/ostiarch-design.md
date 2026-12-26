# Ostiarch — the foundation's own door: who may use which app, and how

**Status:** design, written 11 Dec 2026 from a brainstorm with the owner. Phase 1 (0.7.0) went live on 13 Dec 2026, and 0.7.1, 0.7.2 and 0.8.0 the same day. 0.8.1 (leave one app, request Admin rights, hand over: §5.11) is built and not yet released.
**Extends:** [`design.md`](design.md) §7 (identity), §8 (access), §15.3 (roles per app). Where this document and those sections differ, this one wins, and the difference is named.
**Name:** *Ostiarch* = *ostiary* (an old word for doorkeeper) + *-arch* (ruler): "ruler of the doors". Chosen by the owner, the same way as Palimpath (palimpsest + path). It lives at `ostiarch.tekkster.works`.

---

## 1. Intent: what this is, and why

**Ostiarch is a website of the foundation's own.** It's the one place to decide who may use which app, at what level, and to which parts of it. It's separate from every app.

Today:
- One guest list opens every door. Being on it lets you into every tekkster.works app.
- The admin screen lives inside VehicleComparo (`/admin`).
- There are three fixed roles (owner, admin, member).

**Why now (the owner, 10–11 Dec 2026):**
- **More apps are coming.** The owner pictures several: VehicleComparo, Palimpath, FileMakerClone, SomeCampingStoves, SlowLifeBuilder, maybe a friend's app.
- **A colleague will take a clean copy of the foundation for company apps.** About 80 users, with content admins, app admins, and admins of different parts of a site. He doesn't want to build any of that himself.
- He had put RBAC, ABAC and grants off as "later". On 10 Dec he reversed that: building them now is good for his own future apps, and good for the colleague.

**In the owner's words:**
- *"I'd want tekkster-foundation to have its own page, and for each app, I could control who has access at what level and to what parts of the app."*
- *"I'd manage everyone from an RBAC, ABAC, and Grants perspective, so potentially more than just 3 roles."*
- *"When using it, I have a funny feeling I'm going to want to do many more things and do them in different ways. I just don't know what I don't know right now."*

That last line shapes the whole design: **simple now, and built so more views and more kinds of control are additions, never rebuilds.**

---

## 2. Goals, non-goals, anti-goals

### Goals
- **G1. Per-app access.** Someone can use exactly the apps they've been given, each at its own role.
- **G2. Roles per app, as many as needed,** each a bundle of named capabilities, editable from a screen.
- **G3. Groups and grants.** Give a team the same access at once, and give access to one *part* of an app ("edit the Sales pages").
- **G4. Rules (ABAC),** per app, starting with one real rule: admins must have signed in with the authenticator app.
- **G5. Delegated admins.** An app's Admin manages people in their apps, and sees nothing else.
- **G6. A full trail.** Every change is logged: who did it, what changed, when. This is also the compliance trail.
- **G7. Two-step sign-in with an authenticator app:** required for anyone with admin powers, a free choice for members.
- **G8. A Microsoft sign-in button** beside Google's, safe against account takeover.
- **G9. My account:** everyone manages their own sign-ins, two-step setting, and leaving, in one place.

### Non-goals (for now)
- **Developers building their own apps in this environment** ("Janice"). Designed for (§9), not built.
- **Restricted admins whose changes wait for approval.** Designed for (§9), not built.
- **Outside apps asking Ostiarch** "can this person do X?" Designed for (§9), not built.
- **Each app's settings** (such as VehicleComparo's AI spending cap), managed from Ostiarch. Designed for (§5.10), not built.
- **SMS or email codes.** These cost money per message. The owner won't pay for other people's sign-ins.
- Sign-in with an email and password.

### Anti-goals: failure even if it technically works
- **A grid so crowded it confuses.** Clarity trumps everything (the owner's design lens).
- **An Admin who can see or touch an app they don't administer,** or make anyone an Owner.
- **A change that happens without a log line,** or a log a person could edit.
- **Ostiarch holding a master key.** It must act with the signed-in person's own rights (§6.4).
- **Matching people across sign-in providers by email alone.** That's where account takeover hides (§5.4).
- **A design that needs tearing down** to add approvals, a new view, or Janice.

---

## 3. Constraints (already in force)
- Postgres on Supabase, Next.js 16 on Vercel, TypeScript. The shared sign-in cookie covers `*.tekkster.works` only.
- **Migration safety (0.6.x, live 10 Dec 2026):**
  - each owner has its own database owner role and deploy login;
  - one gate judges every migration;
  - applied migrations are fingerprinted.
  - Everything here is built through that.
- **The foundation repository is public.** No addresses, emails, project IDs or work-document names in it.
- **Emails are visible only to the person themselves and to those who manage them** (owners and admins) (design.md §7.2; the owner's standing rule).
- **Every person-reference is a member ID, never an email** (design.md §7.1).
- **The privacy-pages tripwire:** a new sign-in method, or new saved personal data, updates every privacy page in the same change.
- **`can()` is the only entry point for permission checks** (design.md §8.2). Asking about an unregistered capability is a "no".
- The ownership map and app list that migration safety uses are still written in code (`OWNERS` in `src/db/roles.ts`, `APP_OWNERS` in `src/db/bridges.ts`, each app's `GATE_CONTEXT`). §6.1 settles how they relate to the new app list.

---

## 4. Approaches considered

### 4.1 Where Ostiarch's code lives (the owner chose A)

| | Where | Trade-off |
|---|---|---|
| **A. Inside tekkster-foundation** ✅ | A second folder (`ostiarch/`) in the foundation's repository. Vercel deploys just that folder. | The screens and the tables they edit change **in one release**, so they can't drift. The colleague's clean copy is **one** copy. Its files are kept out of what apps install. |
| B. Its own repository | `ostiarch`, installing the foundation like any app | Two repos to release in step; a database change and its screen can mismatch; the colleague copies two things. |
| C. Grow VehicleComparo's admin page | — | Ruled out: it's what the owner asked to get away from. |

**Why A:** Ostiarch isn't really an app. It's the foundation's own face.

### 4.2 The main screen (the owner chose C, the grid)
Three mockups were shown with the owner's own example:
- **A. Person first:** pick a person, tick apps.
- **B. App first:** pick an app, list its people.
- **C. The big grid:** people × apps.

**The owner picked C**, with spreadsheet-style sort and filter. All three views read and write the same facts (person · app · role), so A and B can be added later as views without changing anything underneath.

### 4.3 Who must use two-step sign-in (the owner chose A)
- **A. Required for anyone with admin powers, optional for members** ✅
- B. Optional for everyone (rejected: an admin with a weak Google password is the easy way in).
- C. Required for everyone (rejected: friction for people who can only view).

Each app's Rules tab may raise it to "everyone" (§5.5).

---

## 5. What the owner decided

### 5.1 Levels of power

| Level | Who | May |
|---|---|---|
| **Platform owner** | exactly one person: the owner | everything, in every app; add apps; make App owners; hand the platform over |
| **App owner** | one person per app (today the owner, everywhere) | everything inside that app, including its roles, capabilities and rules |
| **Admin** of an app | e.g. Joan, of Palimpath, SomeCampingStoves and SlowLifeBuilder | whitelist new people *into their apps*; change roles and grants for anyone in their apps; see their apps' log. **Never** make an App owner. **Never** see or touch another app's column. |
| Other roles | Member, Content admin, Reviewer… per app | whatever that app's capability table says |

- **Day one (the owner, 11 Dec 2026):** the owner is the only admin today, and no other admins are planned yet. So the switch makes the owner platform owner and App owner of every app, and everyone else Member of each app they use today. Nobody's access changes.
- **The first real delegated admin, when it comes (the owner's example):** Admin of Palimpath; Member of VehicleComparo, or no access, but **never** Admin there. A future VehicleComparo Admin may add people but **may never change the AI spending cap**. In the capability tables: VehicleComparo's `set_ai_cap` is ticked for App owner only, and "manage people" is ticked for Admin. This is the design's acceptance test for delegation, and it needs no code beyond phase 1.
- **When there are delegated admins, they become Admin of the apps they're given, never of the guest list itself** (the owner chose this over "exactly today's powers", which would have made them global admins).
- **Admins and the shared guest list** (settled after the builder review; Boswell's calls):
  - The guest list is shared by all apps. When an Admin whitelists an email that's already on it, the person simply gets the role in the Admin's app. **The Admin isn't told whether they were already there,** so nothing leaks about other apps.
  - **An Admin adds an existing guest by typing their email (Whitelist), never by picking a name** (final review C1, 12 Dec 2026). Every guest can read every guest's member ID from the directory, so a first role "by ID" would let any Admin pull any guest into their app and then see their email. So the database gives a first role in an app by ID only to someone the caller can already see: the platform owner does, and so does an Admin who manages another app the person is in. Anyone else is refused (42501, *"whitelist them by email"*). The grid only ever shows people the caller can see, so its empty squares stay usable.
  - **The same holds for handing an app over.** An App owner who is not the platform owner hands an app only to someone they can already see, because the new owner has a role there and they, as the new Admin, could read that person's email. Anyone else is refused (42501, *"you can hand an app only to someone already in one of your apps"*). The platform owner is unaffected.
  - An Admin sees the names and emails of people **who have something in the Admin's apps**, and nothing about what else those people have.
  - **An Admin can only take away roles and grants in their own apps.** Removing someone from the guest list itself (the former-guest tombstone, which affects every app) is the **platform owner's** alone.
  - Yellow rows (whitelisted, no roles anywhere) are visible only to the platform owner. An Admin's whitelisting always comes with a role in their app, so an Admin never creates one.
- **"App owner" means the person.** The database's `palimpath_owner` and so on, from migration safety, are database roles, not people. Documents always say *App owner* for the person.
- **Boswell's call:** one App owner per app, handed over rather than shared. This mirrors today's "exactly one owner" rule. A second "co-owner" would be a new role with the same capabilities, if ever wanted.

### 5.2 The People × Apps grid (since 0.8.0: the People & Roles tab, at /people)
- Before 0.8.0 this was called "the main tab". Since 0.8.0 the main tab, the landing page, is **Apps** at `/` (the launch pad); this grid lives at `/people`, for anyone who manages an app.
- **Rows are people; columns are apps;** each square shows that person's role in that app, or is empty.
- **Sort and filter on every column,** like a spreadsheet.
- **The header row and the name column are frozen** while scrolling right or down.
- **Yellow row = whitelisted but no roles yet.** The Person filter also offers "No roles yet", "Has a role in…", "In group…" and "name contains…".
- **The last column is "Whitelisted",** the date. The platform owner sees the date the person joined the guest list; an Admin sees the earliest date a square in their own apps was set (final review M2), so the date tells nothing about other apps.
- **Hovering a square** shows when it was set, and by whom ("Admin since 2 Dec 2026, set by the owner").
- **A role that comes from a group** shows "via Sales team".
- **The Ostiarch column** (the foundation app, renamed Ostiarch in 0.7.1; its id stays `foundation`): someone with no role of their own there who is Admin or App owner of another app shows a grey, italic "Member · via Palimpath Admin" (the owner, 13 Dec 2026), naming the real role there ("via VehicleComparo App owner"). It is shown, never stored: clicking still opens the normal panel to give a real role.
- **Clicking a square** opens a panel for *that person in that app*: their role, their grants, their groups, and that square's history.
- **An Admin sees only their apps' columns,** and only people who have something in those apps.
- **The Requests block** (0.8.1, §5.11) sits above the grid: one highlighted row per waiting request you could decide, with the requester, the app, the note (as plain text), when they asked and who abstained, and Approve / Decline / Abstain on the right (or "It's on you"). The tab shows how many you have: "People & Roles (2)".

### 5.3 The Apps & their roles tab (since 0.8.0: the App settings tab, at /settings)
- Before 0.8.0 this was called "Apps" ("Apps & their roles"); the name Apps now belongs to the launch pad at `/`.
- Left: the apps. Right: the chosen app's address and App owner, and its **capability table**: capabilities down the side, roles across the top, ✔ where a role has a capability.
- **+ New role** adds a role, such as "Content admin". Ticking boxes gives it capabilities. No code change.
- The app's **parts** are listed: the things grants can point at, such as Sales pages, HR reports or Price lists. Each app declares its own parts.
- **+ Add an app** (platform owner only). §6.1 covers what that does and doesn't do.
- **The app's address** (0.7.1): the platform owner and that app's App owner see an address box and Save; everyone else sees it read-only (§6.5, `set_app_address`). My account's **Your apps** turned each address into an "Open … ↗" button, and a **Your apps** tab opened that list. (0.8.0: the launch pad is now the **Apps** tab at `/`, and this screen is called **App settings** at `/settings`; My account shows "Your place in each app".)
- **Hand over** (0.8.1, §5.11): the App owner and the platform owner see a Hand over box: a list of the app's people, then a confirm. There is no Hand over box for Ostiarch itself.

### 5.4 Groups tab
- A group is a named set of people who get the same access together: roles in some apps, plus grants.
- **The group page lists every member,** in a full sortable table (the owner asked for this; no "+9 more").
- Adding a person to a group gives them everything the group has. Removing them takes it away.

### 5.5 Rules tab (ABAC), per app
- Conditions that apply to everyone in an app, not to one person. So there are a handful per app, not one per square.
- **First real rule, built in phase 2, as a built-in database rule; the Rules tab itself comes later (§7):** *people using admin capabilities must have signed in with the authenticator app.* It applies in every app and in Ostiarch.
- An app may add *"everyone must use the authenticator app"*.
- **Grants with an end date stop by themselves** on that date. That's a rule every app gets.

### 5.6 Log tab
- Every change: when, who did it, what changed, which person, which app.
- **"When" is in the viewer's own time zone,** with the zone's short name (0.8.1, the owner, 13 Dec 2026: Pacific, for him). So is the date filter. Until 0.8.1 it was UTC.
- Sortable and filterable. An Admin sees their apps' lines.
- **Append-only:** nobody can edit or delete a line through Ostiarch or any app, the platform owner included.
- **Tamper-evident too** (Boswell's call):
  - Each line carries a fingerprint of itself plus the line before it, so the lines form a chain. Changing or removing any old line breaks every fingerprint after it, and preflight checks the chain.
  - **The honest limit:** someone holding master, or the log's database owner, *could* still rewrite the whole chain. They can't do it silently, unless they rewrite everything after the change. The compliance pages say exactly that. A copy kept outside the database would close the gap, and is designed-later.

### 5.7 My account (everyone)
- A member visiting Ostiarch sees **Apps (the launch pad of their apps) and their own My account page** (since 0.8.0; before, My account only).
- It shows:
  - their display name;
  - their sign-ins (Google, Microsoft), and adding a second one;
  - **the authenticator-app switch;**
  - **their place in each app** (0.8.0): one row per app, with their role.
    - An Admin may **Step down to Member** there. It asks first, goes through the one change path for their own id only, and is logged.
    - **Leave this app** (0.8.1): removes your own role in that one app, after a confirm. You stay on the guest list. An App owner hands the app over first. An Ostiarch Admin may leave Ostiarch; the platform owner can't.
    - **Request Admin rights** (0.8.1): for a role ranked below Admin, with an optional note. The row then shows the request's state: "Admin requested on {date}: waiting" with **Cancel request**, then "approved" or "declined … (you can ask again from {date})".
    - An App owner reads "To step down, hand the app over first (App settings)", and the link opens that app's settings. (In 0.8.0 it said the platform owner did that, because no screen offered a hand-over yet.)
  - **"Leave the guest list"** (the existing former-guest tombstone, design.md §7.6). It goes through the one change path (kind `leave`, the caller only) and is logged. History keeps the name as "Jane Doe (left)". An App owner hands the app over first. (Was "delete my account" until 12 Dec 2026, when the owner named it.)

### 5.8 Each app checks its own door
- Signed in, but without that app? The person sees a polite page: *"You don't have access to SlowLifeBuilder. Ask its admin."*
- Whitelisted with no apps at all: they can reach only Apps (which says "No apps yet") and My account.

### 5.9 Sign-in
- **The provider-account link (design.md §7.1's `foundation.identities`, "2a-ii"):**
  - After the first sign-in, a person is known by the provider's permanent account ID, never by email.
  - A new provider account claiming the same email is **not** let in as that person. Adding a second sign-in works only from My account, while already signed in.
- **Microsoft:**
  - It accepts both personal accounts (Outlook, Hotmail) and work or school accounts.
  - Setup is a one-time, free registration in Microsoft's portal, written as a phrasebook.
  - The privacy-pages tripwire fires, as planned.
  - Everything that changes on the day the button is built is listed in §7, "What changes when the Microsoft button is built".
- **The authenticator app:**
  - Supabase's TOTP two-step sign-in (free, on by default).
  - SMS is not used (paid add-on).
  - An admin who hasn't set it up can sign in, but can't change anything until they do. Ostiarch walks them through setup.

### 5.10 Each app's settings (designed, not built)
- **The owner, 11 Dec 2026:** besides people, each app will have *settings* to manage from Ostiarch: "I'd want a configuration function for each app, where I can (or someone I designate can, with certain restrictions)" change them. The one known example today: **VehicleComparo's AI spending cap.** Others are unknown yet, on purpose.
- **The shape, so it slots in later:**
  - **Each app declares its settings** in the same declaration file as its capabilities (§6.2a): name, kind (number, money, on/off, choice, text), a default, limits (for example "0 to 50 dollars a month"), and **which capability may change it** (VehicleComparo's cap: `set_ai_cap`, held by its App owner only).
  - **"With certain restrictions"** has three layers, all already in the design:
    - the capability (who may change it at all);
    - the declared limits (how far);
    - later, approvals (whether the change waits for a yes, §9).
  - **Values live in a foundation table** (`foundation.app_settings`: app, setting, value, set_at, set_by). The app reads them through one asking function, like `can()`. **Every change goes through the one change path and the Log** (§6.5, §5.6).
  - **In Ostiarch:** a **Settings** tab per app, beside Apps & their roles. Only settings the person may change are editable; the rest are read-only or hidden.
- **Reserved in phase 1, so nothing needs redoing:**
  - the declaration file's format has a `settings` section (empty for now);
  - the change path and the log are written to take "kinds" of change, settings included.
  - Nothing else is built.
- **When it's built:** VehicleComparo's existing cap moves into it first, as the proof, with the database refusing anyone without `set_ai_cap`.

### 5.11 Leave one app, request Admin rights, hand over (0.8.1; the owner, 13 Dec 2026)
The full design is [the 0.8.1 spec](superpowers/specs/2026-12-13-ostiarch-0.8.1-leave-requests-handover-design.md). What the owner decided, in plain words:
- **Who decides a request:** everyone who could give that person the Admin role directly today (`set_role`'s own rules), the App owner and the platform owner. They all see it from the start. The requester never decides their own.
- **Abstain** (the owner's word, chosen over "forward" and "step aside"): a decider steps out, visibly, and for good. The last person left who could decide can't: they see **"It's on you"**. Passing the buck becomes quick and visible, so people either decide or get out of the way.
- **The platform owner is the final stop:** they never abstain, so someone can always decide, even if every Admin leaves.
- **Ostiarch itself is never handed over or requested.** Its Admin is a platform-level role, appointed directly, and handing it over would hand over being the platform owner. If that is ever needed, it is done by hand, with the owner. This holds on every install.
- **The note is kept with the request,** for audits ("who asked, why, who approved"). Only the requester, the deciders and the platform owner can read it. The Log line carries only the note's SHA-256 fingerprint, never its words. How long notes are kept is set later, by the compliance pack's "kept for" rules.
- **The database alone judges a note's characters** (option A). Ostiarch checks only the length (280 characters), and shows the database's own words for anything else. One copy of a security rule can't drift from another.
- **Times are in the viewer's own zone, everywhere,** the Log included: Pacific, for the owner. Never UTC days, which read a day off near midnight.
- **"Cancel request"** is the waiting request's button, so it is never mixed up with a form's Cancel.
- **One waiting request per person per app,** and after a decline you may ask again 7 days later, to the minute.

---

## 6. How it's built (the shape; the builder fills in the details)

### 6.1 Apps are rows
- **`foundation.apps`:** id, name, address, App owner (member ID), status.
- Adding an app in Ostiarch makes the row, its default roles (App owner, Admin, Member) with their default capabilities, and its log line.
- **Adding an app does not create its database area.** That stays a platform-owner command (`db:roles`), as today: creating database roles needs master, and Ostiarch never holds master (§6.4).
- **How migration safety stops needing a foundation release per app** (settled after the builder review; Boswell's call):
  - `foundation.apps` also holds what the ownership map holds today: the app's schemas, its named public objects, and its ledger table.
  - **The online parts read the table:** `db:roles` (setup, handover, undo, fingerprint, new-password), the bridges it grants, and the preflight's migration-safety check. All of them already connect to the database.
  - **The offline file gate stays offline.** Each app's gate judges that app's files against **its own** policy (`scripts/migration-policy.ts`), which is an allow-list, so anything not listed as the app's own is already refused. The one check that needs the other apps (no app's policy may own or read another app's schema) moves from the file gate to the preflight's database check, which reads `foundation.apps`.
  - **Bridges become a standard set, granted per app by `db:roles`:** usage on `foundation`, and the right to call the foundation's asking functions (`can`, `is_member`, `my_member`). `bridges.ts` describes that standard set once, instead of one list per named app. App-specific extras stay possible, as rows.
  - **Built-in app ("seed") rows:** the first migration that creates `foundation.apps` writes the foundation, VehicleComparo and Palimpath as rows, with exactly today's map. Until that migration is applied, the code-written map is still used (the same "precondition, not ordering" rule as design.md §12).
  - **Builder:** keep migration safety's tests and rehearsal green at every step. Rehearse the changeover on scratch: a handover read from the table must produce exactly the same statements as one read from today's map.

### 6.2 The tables (extending design.md §8 and §15.3)

| Table | Holds | Phase |
|---|---|---|
| `foundation.apps` | §6.1 | 1 |
| `foundation.roles` | (app, role, rank, label); App owner and Admin are rows like any other | 1 |
| `foundation.capabilities` | (app, capability, label): the closed list, declared by each app and by the foundation | 1 |
| `foundation.role_capabilities` | (app, role, capability) | 1 |
| `foundation.role_assignments` | (member, app, role, set_at, set_by). **Replaces `members.role`.** The migration writes one row per app for every current member, keeping today's access identical. | 1 |
| `foundation.change_log` | every change (§6.5). Append-only. | 1 |
| `foundation.groups`, `group_members` | design.md §8's reserved shape | 3 |
| `foundation.app_parts` | (app, part, label): what grants can point at | 3 |
| `foundation.grants` | design.md §8's reserved shape: (resource, grantee, action, granted_by, expires). The grantee is a member or a group. Share links come later. | 3 |
| `foundation.identities` | (member, provider, subject): 2a-ii | 2 |
| `foundation.app_rules` | per app: which rules are on | later (Rules tab). Phase 2's "admins must use the authenticator app" is a built-in rule and needs no table. |

- **VehicleComparo's own capabilities** (`edit_values`, `set_ai_cap`, and so on) move into the tables in phase 1. Its `/admin` page retires once Ostiarch covers it.
- **`members.role` stays, as a read-only copy, until both apps have moved** (Boswell's call). Nothing an app calls is removed in version 0.x (design.md §6.3). `my_member()`, the `public.members` view and VehicleComparo's existing checks keep working. The column is filled from `role_assignments` (the person's role in `foundation`). It's removed in its own later step, as the `public` wrappers were.

### 6.2a How an app declares its capabilities, roles and parts (Boswell's call)
- **Each app keeps one declaration file** in its own repository, for example `access.ts`: its capabilities, its default roles, and its parts. The TypeScript `can()` reads it, and the build fails on a name not in it (design.md §8.2's closed list).
- **The declaration reaches the database through one narrow foundation function,** `foundation.declare(app, …)`. It may be called only by that app's own database owner role, and only for that app.
  - **It may only add names** (capabilities, parts, default role names). It can never give a capability to a role, or a role to a person. Those happen only in Ostiarch, by someone whose `can()` allows it.
  - So an app can't give itself or anyone rights by declaring. A new capability starts with nobody holding it except the App owner.
  - Each app's migrations call it. This is one new, narrow bridge per app, granted by `db:roles` as part of the standard set (§6.1).
- **Preflight compares the file with the database,** both ways, as design.md §8.2 asks. A name in the file but not the database is red ("run db:migrate"). A name in the database but not the file is red too ("removed from the code but still declared").
- Ostiarch's "+ New role" makes a role from the declared capabilities. It never invents capability names, so code and database can't drift.

### 6.2b Per-app access is locked by the database, not only by a polite page (Boswell's call)
- Today every row rule in both apps asks `is_member()`, which can't tell which app is asking. One sign-in cookie works in every app, so a polite page alone wouldn't stop someone reading another app's tables directly.
- **So phase 1 adds `foundation.can_use(app)`,** and each app's row rules move from `is_member()` to `can_use('<app>')`. That's one migration per app, through migration safety's own gate and logins.
- **That means phase 1 has live steps in both apps,** like migration safety did. Palimpath's paused feature work isn't affected. Only its access rules change.
- The rehearsal proves on scratch that every current member reads exactly what they read before.
- **Today's owner rules carry over:** exactly one platform owner, handed over not copied; nobody demotes themselves; the last admin can't go. These now apply per app for App owners and Admins.

### 6.3 `can()`: the one question
- **SQL:** `foundation.can(app, capability [, part])`. **TypeScript:** the same, reading the same declaration.
- It answers from role assignments, group memberships, unexpired grants, then the app's rules. Rules can only take away, never give.
- **The authenticator-app rule reads the sign-in token's own record** (Supabase's `aal` claim) **inside the database.** A page that forgot to check can't bypass it.
- Unknown capability, unknown app, or unknown part: **no**.

### 6.4 Ostiarch acts as the person, never as master
- Ostiarch's server uses **the signed-in person's own session.** There is no service key and no master address.
- **One exception (0.8.2):** a daily job, `/api/keepalive`, calls `public.keepalive()` signed out, so the free database doesn't pause. It gets the number 1 back and nobody's data. It is temporary (`docs/sunset-register.md`, condition `supabase-paid`).
- **Every change is a foundation function** that calls `can()` itself, writes the change, and writes the log line, in one transaction.
- The screens are only a convenience. **The database is the lock**, as everywhere else in the foundation.

### 6.5 One path for every change
- Every change, whether a role, grant, group, whitelist, rule or app, goes through **one** function: *request a change*.
- Today it checks `can()`, applies the change at once, and logs it.
- **This single path is what makes approvals (§9) an addition later.** A role marked "needs approval" would queue its requests instead.
- **Setting an app's address (`set_app_address`, foundation 0.7.1, the owner's go-live ask of 13 Dec 2026).** `request_change('set_app_address', app, {address})`. Only the platform owner or that app's own App owner may: not an Admin, whatever their role is ticked with, because the address decides where everyone's launch button goes. Who may is asked before the app is looked up, so a refusal leaks nothing about other apps. An unknown or retired app is refused. The address is trimmed, and empty clears it. Otherwise: `https://` and a site name, or `http://localhost:<port>` / `http://127.0.0.1:<port>` on the laptop; at most 300 characters; only printable ASCII (no spaces, no accented, look-alike or invisible characters); no backslash or `@`; port 1 to 65535. Locale-free: ASCII ranges only. The same address again is refused as "nothing to change" and not logged. One log line, detail `{address, from_address}`. The rule lives in `foundation.app_address_problem` (migration 0010); Ostiarch's `safeLink` applies the same rule, held to it by one shared table of cases (`ostiarch/lib/address-cases.ts`), checked in npm test and against the database in the scratch suite.
- **Requests, leaving one app, and the reads that show them (foundation 0.8.1, migration 0011; §5.11).** Two new locked tables: `foundation.role_requests` (one waiting request per person and app, a unique rule in the database) and `foundation.request_abstentions`. Row rules on and forced, no rights for anyone, reached only through the change path and two definer reads. Five new kinds, each one log line:
  - `request_role {role, note}`: only `admin`, never for `foundation`; a current guest ranked below Admin in an active app where they have a square. The note: trimmed of plain spaces, at most 280 characters, one line, no control characters or direction marks (`foundation.request_note_problem`, the one judge). The note stays with the request; the line carries `note_sha256`.
  - `cancel_request {request}`: the requester takes back their own waiting request.
  - `leave_app {}`: the caller removes their own role in one app (not its App owner). Their waiting request there ends as cancelled.
  - `decide_request {request, decision}`: approve or decline. Approve gives the role through `set_role`'s exact rules, and its one line holds the role change; there is no second `set_role` line.
  - `abstain_request {request}`: never the platform owner, never the last decider left.
  - **One rule each, asked by both the checks and the reads,** so a screen and a refusal can't disagree: `may_decide` (who decides, held to `set_role`'s rules), `deciders_left`, `abstain_problem`, `request_problem` (may the caller ask now), `request_still_needed` (has their place changed since they asked: then the request reads "no longer needed"), and `take_request` (find by id and app, lock it, refuse one already answered or no longer needed). The first answer wins: each takes the request row `for update`, after `request_change`'s lock.
  - **The reads:** `public.ostiarch_requests()` (new: the waiting requests the caller could decide, with who abstained, `on_you` and `may_abstain`) and `my_account()` (re-created, with each app's `request` and `may_request`). Hand over adds no database rule: it is 0008's `transfer_app_owner`.
- **Dates and times (0.8.1; the owner, 13 Dec 2026).** Never UTC days.
  - **The 7 days after a decline are exact time from the decision:** `decided_at + interval '7 days'`, compared as instants with `now()`, never rounded to days.
  - **The database** stores and returns `timestamptz` only.
  - **Its refusal words name UTC explicitly,** to the minute, through one helper, `foundation.when_words` (e.g. "13 Dec 2026, 14:05 UTC"): the database can't know the reader's zone, so it names its own.
  - **Screens show times in the viewer's own zone,** formatted in the browser by one component, `<When>` (`ostiarch/components/When.tsx`, with `ostiarch/lib/when.ts`). A time with no zone label shows a neutral placeholder until the browser's zone is known, never a UTC day first.

### 6.6 Deploying Ostiarch
- A separate Vercel project (named `tekkster-foundation`, after the repository it builds from), with its root directory set to `ostiarch/`, at `ostiarch.tekkster.works`. It shares the cookie and the sign-up hook.
- The foundation's package `files` list excludes `ostiarch/`, so apps never install it.
- **At launch:** point `ostiarch.com` (bought 11 Dec 2026, in Vercel) at `ostiarch.tekkster.works` as a redirect. It isn't set yet, deliberately, because the target doesn't exist.
- **Security checks S1–S18 (design.md §10) apply to Ostiarch like any app.** It's the most valuable target, so its gate check covers every route.

### 6.7 Leaving Supabase stays possible (the owner, 11 Dec 2026)
- **Why:** the owner doesn't expect it, but asked what small things now would make a move to another cloud (Azure, AWS) less work, "similar to the audit capability we added for future compliance audits". The likelier path for a successful app is a bigger plan on the same services. This is cheap insurance, not a plan to move.
- **Already in place:** the sunset register. Every file that relies on something only Supabase does carries `SUNSET(leaving-supabase)`, and the release check refuses an untagged one. On moving day it's the ready-made list of what to change. Member IDs are the foundation's own, not Supabase's user IDs (design.md §7.1).
- **What moves easily:**
  - the database (plain Postgres: tables, row rules, functions, migrations, migration safety);
  - the websites (Next.js);
  - static map data.
- **The hard parts:**
  - sign-in (Supabase Auth: providers, two-step sign-in, the sign-up hook, the database knowing who's asking);
  - the apps' use of Supabase's ready-made data API.
- **The one rule this design adds: "who is asking?" is answered only inside the foundation.**
  - App row rules, app functions and Ostiarch ask only the foundation's own functions: `can()`, `can_use()`, `my_member()`, `is_member()`.
  - Only foundation functions read Supabase's sign-in system directly (`auth.uid()`, `auth.jwt()`, the `auth` schema). That includes the two-step sign-in claim (§6.3).
  - So on moving day, a handful of foundation functions change, and every app's rules stay untouched.
- **A check enforces it (phase 1):** preflight and each app's migration gate go **red** when an app's migration or code reaches Supabase's sign-in directly (`auth.` in a migration, `auth.uid()` or `auth.jwt()` anywhere outside the foundation).
  - Existing uses are moved behind foundation functions in the same phase (each app's row-rule migration in §6.2b already rewrites them).
  - The check is sabotage-tested: plant an `auth.uid()` in a scratch app migration, and it must go red.
- **Deliberately not done:** wrapping everything in a "cloud-neutral" layer just in case. That's real cost now for an unlikely day. Anything new that relies on a Supabase-only feature gets its sunset tag the day it's written, as today.

---

## 7. Phases (each one useful on its own)

**The order, as the owner set it on 12 Dec 2026** (§11 call 7 has the why). Phase numbers after 1 are names, not promises: the order is what counts.

| Step | Delivers |
|---|---|
| **1. Phase 1, then go live** | Apps as rows (plus migration safety reading them); per-app roles, capabilities, `can()`; per-app access ("you don't have access to…"); Ostiarch: People × Apps grid, Apps & their roles, Log, basic My account; Admins scoped to their apps; VehicleComparo's `/admin` retires; the "who is asking stays inside the foundation" check (§6.7). |
| **2. Phase 2: two-step sign-in** | The authenticator app (TOTP); **required for admins**, as a built-in database rule (not yet the Rules tab); 2a-ii provider-account linking; adding a second sign-in in My account; **Security events** (below). |
| **3. A clean install release** | Others install their own copy in their own GitHub: a configurable domain (`WORKSHOP_DOMAIN`, `src/cookie.ts`); a configurable app list and seed rows (`0007`'s seeds); owners not hard-wired (`OWNERS`, `src/db/roles.ts`); a one-command first owner; an example app; a limited "checker" login for preflight's live checks and the outsider probe (S12). **Plus Task 3's deferred revokes:** 0001–0006's `current_email`, `my_member`, `member_directory` and `leave_guest_list` are callable by `service_role` under stock Supabase defaults. **Plus a note on Ruling C3:** `service_role` keeps its guest-list writes, and those writes bypass the change log, so a self-installer knows. |
| **4. Labels, then foundation 1.0** | Classification labels; an app-data audit log; the full S1–S18 security baseline; `docs/company-ready.md`. |
| **5. Phase 3: groups** | Groups, app parts, grants, the square's panel. |
| **6. Microsoft, then email** | The Microsoft button, its phrasebook, and the privacy pages (everything that changes that day is listed under this table); then general email sign-in. |
| **7. Later** | The Rules tab (ABAC); admin and user page layout work (including person-first and app-first views, §9); the four roadmap additions in §7.1 (account request, create account, domain whitelist, guests); **a visual redesign across Ostiarch** (owner, 20 Dec 2026): the layouts stay, and the look becomes beautiful and modern. The direction is still open: the Claude app's minimalism, Palimpath's academic style, Palingaea's modern style, or a clean corporate look. Design only: nothing about how Ostiarch works changes. |

**What changes when the Microsoft button is built (step 6).** All of it is live before Microsoft is switched on in Supabase, and before any page offers it. Since foundation 0.9.0, Google is the one provider that counts.

What keeps the button from coming alone:
- **Ostiarch:** `test/counted-providers.test.ts` fails if its login page offers a provider that doesn't count.
- **Palimpath and Palingaea:** the list in `app/login/LoginButton.tsx` says which buttons can appear. It names Google, and a test in each app holds it.
- **Supabase's own switch:** no test can hold a hand on it. Palimpath's preflight goes red afterwards. Microsoft is switched on last, after every row below. The looks that need a real Microsoft sign-in are done on a test project first.

| What | Change |
|---|---|
| **The list** | `COUNTED_PROVIDERS` in `src/db/claims.ts` becomes `['google', 'azure']`. `test/counted-providers.test.ts` is then red until the session rule, the hook and Ostiarch's button follow |
| **The session rule** | The marked line in `db/signin/chokepoints.sql` becomes `('google', 'azure')`. It goes live by hand, as step L1 of "Foundation 0.9.0: going live" in [`database.md`](database.md) did, with an undo ready to paste |
| **A guest whose two addresses differ** | The SQL needs no other change: it then compares Google's and Microsoft's addresses together. **Decide first** what happens to a guest whose two addresses differ. The rule makes them nobody. §5.9 wants a second sign-in per person, so that needs its own design |
| **Is the address verified?** | Supabase's guide says how Microsoft's addresses are verified, and recommends the `xms_edov` claim: <https://supabase.com/docs/guides/auth/social-login/auth-azure>. Confirm it with a real sign-in, and decide which Microsoft tenants (organizations) may sign in |
| **The hook** | A new migration with the same marked line. 0014 is never edited |
| **The checks** | The identity check's line `both bouncers refuse a listed address without a Google sign-in` no longer expects `azure` to be refused. It then says "Google or Microsoft". Palimpath's sign-in methods line follows the list by itself, and still wants `xms_edov` confirmed |
| **The tests** (`scripts/scratch-sign-in.ts`) | Test 8: another address becomes nobody, the same address is recognised, and Microsoft alone is recognised. Test 12: `azure` moves to test 11. Tests 5 to 7 gain a case with one Google and one Microsoft sign-in |
| **The snapshot's made-up member** | `addSnapshotWorld` in `src/checks/snapshot.ts` gives that member a Microsoft sign-in with a **different** address. Once Microsoft counts, that member is nobody, and the snapshot goes red. Give it the same address |
| **Look again** | Look 2 of "Before the day" in [`database.md`](database.md), for both providers, and look 4 with a Microsoft account |
| **The buttons** | Ostiarch gets one. In Palimpath and Palingaea, the list in `LoginButton.tsx` and its test. The switch in Supabase comes last |
| **The words** | The sign-in and "not invited" pages, and the privacy pages, name Google only today |

**Security events (phase 2; the owner asked, 11 Dec 2026).** The Log records *changes*. Failed and refused attempts are a separate record, shown as a **Security events** view beside the Log:
- what it records: a stranger refused by the sign-up hook; a signed-in person refused at an app's door ("no access"); a refused Ostiarch change (42501); a failed two-step code;
- passwords are never ours: Google and Microsoft keep their own failed-password records;
- **the wrinkle:** a refused change is rolled back, log line included. So refusals are recorded outside the refused transaction (for example, the hook and the doors record before refusing, and Ostiarch's server records a refusal after the database says no). Builder's choice, rehearsed on scratch;
- the same chained fingerprint as the Log; emails shown only as the Log's rules allow; strangers' attempted addresses kept only as long as the retention line in the data inventory says (to be set when built);
- design.md §10 listed this as "a security-event log (failed sign-ins, refused requests)", designed-later; this is where it lands.

Each phase gets its own plan, built on this design. Each ends with live steps in the usual phrasebook style.

### 7.1 The owner's roadmap additions (12 Dec 2026)

Four requests the owner added after phase 1 was built. All four sit in step 7 ("later") of the order above. Each is its own later plan. The order below is his; the timings are his estimates, written before the 12 Dec order put security and the clean install first.

| When | What | Security notes (Boswell's, for that plan) |
|---|---|---|
| **Soon-ish** | **Account request.** From an app's "not invited" page, a person asks to join that app. An Admin of that app accepts, denies, or **provisionally approves** for a higher Admin or the owner to confirm. The provisional path is §9's "restricted admins whose changes wait for approval". | The requester signs in with Google (or Microsoft) **first**, so the address is proven theirs. Requests are rate-limited, so the queue can't be flooded. Every request, answer and provisional approval is a Log line. The reply never says whether an address is already on the guest list (Review Focus 4). |
| **About 3 months** | **Create account.** Self sign-up, per app: fully open, or open only to whitelisted domains. | This reverses today's rule that strangers are refused at sign-up (the sign-up hook). So it is a **per-app switch, off by default**, with a default role for newcomers (never above Member). Before it is switched on: the privacy pages, Supabase's user limits, and abuse (fake sign-ups, spam). |
| **6+ months** | **Domain whitelist.** The owner whitelists whole domains for an app (useful when an organisation installs an app for its own people). | A domain counts only from a **verified identity**: the provider must vouch for the address, never a typed one. For Microsoft, check the tenant as well as the domain: an email domain alone can be claimed by another tenant (design.md G8, takeover safety). |
| **After the domain whitelist** | **Guests for domain-whitelisted apps.** Individual outside addresses added to such an app, with limited access. | A guest is an ordinary square with a limited role, so this needs no new power model. The grid marks guests apart from the domain's own people. Guests never inherit the domain rule. |


---

## 8. Privacy and compliance
- **New personal data:**
  - provider account IDs (phase 2);
  - the authenticator-app factor (phase 2; Supabase stores it, we store only "has one");
  - the change log (it names people by member ID).
  - Each gets its label and data-inventory line, and the privacy pages update in the same change.
- **Microsoft** is a new vendor and a new sign-in method, so it gets a vendor list entry and the privacy-pages tripwire.
- **The change log answers compliance question 5,** "can you prove who did what?" (design.md §11.1).
- **Deleting an account keeps the log truthful:** lines point at the former guest's tombstone ID.

---

## 9. Designed for, not built (and what keeps each possible)

| Later | What keeps it possible |
|---|---|
| **Janice:** a developer who owns and builds their own app here | apps are rows (§6.1); every power is per app; there's one platform owner above all; each app already has its own walled database area and login. Still to come: handing a developer their app's deploy login, a developer sign-up, and code deployment. |
| **Restricted admins** (firewall-style: some settings, not others) | admin powers are ordinary capabilities, so a restricted admin is a role with fewer ✔s. No new code. |
| **Approvals:** changes that wait for a yes | one change path (§6.5); a role flag "needs approval" plus a queue screen. 0.8.1's requests (§5.11) are the first such queue, for one role: Admin. For SlowLifeBuilder, the owner's long-held game idea, where admins of different parts of a game matter. |
| **Outside apps asking Ostiarch**, e.g. a friend's game | `can()` is the only question-asker (§6.3), so an outside API wraps it. |
| **Each app's settings**, starting with VehicleComparo's AI spending cap | the declaration file's `settings` section and a change path that takes kinds of change, both reserved in phase 1 (§5.10). |
| **Person-first and App-first views** | same facts, other views (§4.2). |
| **Share links** | design.md §8's reserved shape. |

---

## 10. Left to the builder
- How the TypeScript and SQL sides share one capability declaration (design.md §8.2 already leaves this open).
- The grid's component, and how it stays fast at a few hundred people. Expect about 80 for the colleague.
- The exact wording of "you don't have access" pages.
- How group-derived and direct roles combine when both exist. Boswell's suggestion: the higher rank wins, and the square shows both.
- How the migration from `members.role` to `role_assignments` is rehearsed on scratch, so that live access is provably identical before and after.

## 11. Calls Boswell made (for the owner to check)
1. One App owner per app, handed over rather than shared (§5.1).
2. Rules can only take access away, never give it (§6.3).
3. Ostiarch holds no master key and no service key; every change is a database function (§6.4).
4. "Add an app" doesn't create the database area; that stays a `db:roles` command (§6.1).
5. Migration safety's code-written owner list moves to the apps table in phase 1 (§6.1).
6. Grants with end dates expire by themselves (§5.5).
7. **The order after phase 1 (the owner's decision, 12 Dec 2026; replaces Boswell's "groups first").** Security first: two-step sign-in, required for admins, is phase 2, because phase 1 makes Admins real and an Admin's sign-in is now worth stealing. Then a clean install release, before groups, so others can install their own copy. Then labels and foundation 1.0, after the clean install (option B), so 1.0 describes the installable thing. Groups (phase 3) follow; the colleague's 80 users wait for them. The earlier call, groups first, lost because it put a bigger surface ahead of protecting the one being shipped.
8. Migration safety: the online commands and preflight read `foundation.apps`, while the offline gate keeps judging each app by its own policy. Bridges become one standard set per app (§6.1).
9. Apps declare their capabilities in a file in their own repository. It reaches the database through one narrow function that can add names but never give rights (§6.2a).
10. Per-app access is locked by the database: each app's row rules move to `can_use('<app>')`. So phase 1 has live steps in both apps (§6.2b).
11. `members.role` stays as a read-only copy until both apps move. No breaking release (§6.2).
12. Admins: they aren't told whether someone was already on the guest list; they see only people in their own apps; only the platform owner removes people from the guest list or sees yellow rows (§5.1).
13. The log is tamper-evident (a fingerprint chain), and the compliance pages state its honest limit (§5.6).
14. App settings are values in a foundation table, declared by each app with limits and a guarding capability, changed through the one change path. Phase 1 reserves only the declaration's `settings` section and change "kinds" (§5.10).
15. Only the foundation reads Supabase's sign-in system directly; a phase-1 check goes red when an app does, so a future move off Supabase changes the foundation's few functions and no app's rules (§6.7).
