# Migration safety: one gate for every app, and a database that refuses

**Design document · 9 December 2026 · The owner and Boswell**

**Status:** builder-checked 9 Dec (its answers are folded in, §12); awaiting the owner's approval.

**Part of:** foundation hardening (the owner, 9 Dec: *"Foundation has to be the most right and properly done of everything"*). This is the first of its projects. Classification labels, the security baseline and the audit log follow, each with its own design.

---

## 1. What this is, and why

Every app in the workshop shares **one** Supabase database. Each app changes its part of that database with *migrations*: numbered SQL files, applied once each, in order.

Today a migration can reach **anything** in the database: the shared guest list (`foundation.members`, with everyone's email), the sign-in records, and other apps' tables. Two things are supposed to stop that. Neither is good enough.

| App | Its gate today | The problem |
|---|---|---|
| **Palimpath** | An old, simple copy of the foundation's fence | It misses data changes, grants and other schemas. In the 9 Dec review, six of seven hostile test migrations got through (delete, truncate, grant on the guest list; a materialized view; an extension). |
| **VehicleComparo** | **None** | Nothing reads its migrations before they reach the shared database. |
| **The foundation** | A thorough fence | It only knows how to guard the foundation's own schema. |

And every migration runs as the **master** database account, which may do anything. So even a perfect gate is only a reader of text. SQL built at run time (`execute format(...)`) is invisible to any reader.

**This design fixes both layers:**
- **B. One gate for every app.** The foundation's thorough fence learns to guard any app. Each app declares which schemas are its own. Everything else is refused.
- **C. The database itself refuses.** Each app's migrations log in as that app's own limited database user, which owns only that app's schemas. Whatever the SQL says, Postgres says no outside them. (One exception on Supabase, extensions: §5.9.)

**The principle: two independent locks.** The gate catches mistakes early, with a readable reason. The database catches whatever the gate misses. Neither trusts the other.

---

## 2. Goals, non-goals, anti-goals

### Goals
1. No migration from any app can read or change another app's data, the guest list, or sign-in records, **even if its SQL is hostile or built at run time.**
2. Every app uses the **same** runner and gate, from the foundation. A new app gets all of it by installing the foundation.
3. A migration file that was already applied can never be silently edited (fingerprints, S17 in the foundation design).
4. The live change is rehearsed fully on the scratch database first, and every privileged function behaves exactly as before.
5. Nothing the database or the apps do for visitors changes. This is invisible to everyone using the apps.

### Non-goals (for now)
- Moving VehicleComparo's tables out of `public` into their own schema. That stays step 6 of the foundation design.
- Moving the guest-list rules VehicleComparo wrote into the foundation's own schema, or rewriting them as `can()`. That stays step 2b (§5.3 explains the interim).
- Forced row rules (S14) and the no-login function owner for *every* function (S15). They come with the security baseline. This design does S15 for migration-created objects only, as a side effect of who runs migrations.
- A limited account for the live **checks** (preflight). They keep using the master account, because they need to act as visitors (`set role authenticated`). See §9.

### Anti-goals: failure even if it technically works
- **A function that silently returns nothing.** Today the privileged functions are owned by master, which skips row rules. A limited owner doesn't. A function that quietly starts returning zero rows would *look* safe while breaking the app. Every one is checked for identical answers before and after (§7).
- **A gate that cries wolf.** If the gate refuses ordinary, correct migrations, people learn to work around it. Its rules must allow every migration both apps have legitimately written.
- **A new secret that leaves the laptop.** The new passwords live only in git-ignored `.env.local` files on the laptop. Never on Vercel, never in GitHub, never in a CI runner.
- **A live step that can't be undone.** Every live change in §8 has a written undo, rehearsed.

---

## 3. Constraints (already decided)

- **No new secrets outside the laptop** (foundation design §15.1).
- **The master account stays**, as the break-glass account and for the live checks. It is just no longer what migrations run as.
- **Scratch first.** Anything touching the live database is rehearsed on `tekkster-scratch` (made-up data only), then done live with a phrasebook and the owner's explicit "go".
- **One live step at a time.** VehicleComparo's rule (more than one file waiting → refuse unless told the last one) becomes everyone's.
- **The foundation repository is public.** Nothing in it names a work document, a person, or a project secret.
- **Postgres 17** on both live and scratch (checked 9 Dec).

---

## 4. Approaches considered

### For B (the gate)
- **Patch Palimpath's own gate.** Rejected: two gates to keep in step, and VehicleComparo stays unguarded. That's the quick fix plus a roadmap item the owner has asked us not to do.
- **✅ Generalise the foundation's fence (chosen).** One reader, one set of rules, tested once, used by every app.

### For C (the database lock)
- **C1. Log in as master, then switch to a limited role.** No new password. **Rejected after a test on scratch, 9 Dec:** the limited role could switch straight back to master (`set role postgres` succeeded), because the session had logged in as master. So C1 still rests on the gate.
- **✅ C2. Each app's migrations log in as their own user (the owner's choice, 9 Dec).** Proven on scratch the same day, logged in as a real separate user. Refused were:
  - switching to master, directly and through SQL built at run time (`execute 'set role postgres'`);
  - `set session authorization`;
  - creating in `public` or in another schema;
  - reading `auth.users`;
  - creating a role;
  - creating a new schema.

  `reset role` only drops it back to itself, which has even less.

- **The one thing the database does not refuse, on Supabase: extensions** (found by the login proof, 10 Dec 2026). Supabase's `supautils` add-on carries out `create`, `alter` and `drop extension` for its list of about 70 "privileged" extensions as its own superuser, for any login. So a deploy login could:
  - create such an extension, in its own schema or in another owner's;
  - move one (`alter extension pgcrypto set schema …`);
  - drop one, with `cascade` (on scratch, `drop extension pgcrypto cascade` removed a column default on a master-owned table).

  Extensions outside that list (`pageinspect`, for example) are refused as usual. The answer is in three layers (§5.9).

---

## 5. The design

### 5.1 Roles: two per app, plus two for the foundation

For each **owner of migrations** (each app, and the foundation itself):

| Role | Logs in? | Skips row rules? | What it is |
|---|---|---|---|
| `<name>_owner` | **No** | **No** | Owns the app's schemas and everything in them. Can't be logged into, so it can't be stolen. |
| `<name>_deploy` | **Yes**, with its own password | No | The only thing the runner logs in as. It holds no rights of its own: it may only **step into** `<name>_owner` (Postgres 16+: `inherit false, set true`). |

So today there are six roles:
- `foundation_owner` / `foundation_deploy`;
- `palimpath_owner` / `palimpath_deploy`;
- `vehiclecomparo_owner` / `vehiclecomparo_deploy`.

**Why two roles, not one:** the login carries no power until the runner deliberately steps in, and the step-in exists only inside the runner's transaction. It's the "capability only inside an explicit bracket" pattern.

**Master keeps the ability to step into every `_owner` role** (`grant … to postgres with set true, inherit false`). That's needed for the one-time handover and as break-glass. It doesn't weaken C2: migrations never log in as master.

### 5.2 What each owner owns, and the explicit bridges

| Owner | Owns | Explicitly granted (the bridges) |
|---|---|---|
| `foundation_owner` | Schema `foundation` and everything in it, **except the two sign-in chokepoints (§5.7)**. The `public` compatibility wrappers (§15.4 of the foundation design). The guest-list rules it adopts (§5.3). | `create` on schema `public` (for the wrappers only; the gate allows only the named wrappers). `execute` on the two sign-in chokepoints. **No rights on `auth` at all.** |
| `palimpath_owner` | Schemas `palimpath`, `palimpath_ops` | `usage` on `foundation`, and `execute` on the foundation functions Palimpath calls |
| `vehiclecomparo_owner` | Its tables, views, functions and sequences in `public`; schema `ops` | `create` on schema `public`. `usage` on `foundation`. `references` on `foundation.members` (its 10 member-ID foreign keys). `execute` on the foundation functions it calls. |

**Who grants the bridges** (corrected by the builder check):
- Bridges **onto foundation objects** (`usage` on `foundation`, `references` on the guest list, `execute` on its functions) are granted by the foundation's own migrations, running as `foundation_owner`. So the foundation decides who may reference or call it; an app can't grant itself anything.
- Bridges onto things **no owner role owns** (`create` on schema `public`) are granted by `db:roles`, as master, because only master can.
- Each bridge is listed in one place, and checked (§7).

**Exactly which rights each role needs** is measured on the rehearsal, not guessed: anything missing shows up as a failed behaviour check, and is added as a named bridge. The table above is the expected shape.

### 5.3 The guest-list rules VehicleComparo wrote (Boswell's call)

Found 9 Dec: VehicleComparo's own functions guard the shared guest list.
- Two are triggers **on** `foundation.members`: `check_one_owner` ("exactly one owner") and `guard_members` (who may change whom).
- `transfer_ownership`, `is_member`, `can_administer`, `can_manage_admins` and `my_member` (in `public`) decide guest-list questions. **Palimpath calls them too.**

Under C2 VehicleComparo's role can't touch the guest list. That's the point: one app shouldn't be able to rewrite the guest-list rules for every other app.

**The call:** the foundation **adopts** these functions as they are.
- Their owner becomes `foundation_owner`, and their text doesn't change.
- They stay in `public` with the same names, so neither app changes a line.
- VehicleComparo's migrations may no longer replace them; the gate lists them as foundation-owned.
- Step 2b later moves them properly into `foundation` and behind `can()`.

The adopted list is written into the foundation's gate as `ADOPTED_PUBLIC`, beside `PUBLIC_WRAPPERS`.

**VehicleComparo-only functions** (`can_edit_values`, `can_set_cap`, `log_value_change`, `stamp_author`, `guard_human_edits`, `spend_this_month`, `month_resets_at`, `keepalive`) go to `vehiclecomparo_owner`.

**`stamp_author` needs one change first** (found by the builder check). It finds the editor's member ID by reading the guest list directly (`where fm.email = public.current_email()`). Owned by `vehiclecomparo_owner`, that read would see **no rows**, with no error: every "created by" and "edited by" stamp on VehicleComparo's 7 stamped tables would quietly become empty. The fix:
- `stamp_author` calls the foundation's own "who am I" (`foundation.my_member()`, which already returns the member ID) instead of reading the table.
- That's one small VehicleComparo migration, applied **before** the handover, and checked to give identical stamps.
- Giving VehicleComparo's role read access to the guest list instead was rejected: it could then read every email, against *no one sees another person's email*.

`my_member` and `current_email` in `public` are already foundation wrappers (foundation 0001), so they are on `PUBLIC_WRAPPERS`, not `ADOPTED_PUBLIC`.

**Alternative rejected:** doing step 2b now. It's a real design of its own (roles as rows, capabilities). Doing it inside this project would mix a safety change with a behaviour change, and make both harder to prove.

### 5.4 The gate (B): one fence for every app

`foundationFence(dir)` becomes `fence(dir, policy)`:

```
policy = {
  own:        ['palimpath', 'palimpath_ops'],   // schemas this owner may change
  publicNames?: [...],                          // named objects in public it may change (foundation: wrappers + adopted; VehicleComparo: its own)
  ownsPublic?: boolean,                         // VehicleComparo only, until step 6: may create new objects in public
  reads:      ['foundation'],                   // the only other schemas it may name, and only as a reference (foreign keys, calls)
}
```

The foundation's own fence is just `fence(dir, { own: ['foundation'], publicNames: [...PUBLIC_WRAPPERS, ...ADOPTED_PUBLIC], reads: ['foundation_signin'] })`, so **every rule the foundation's fence has today applies to every app**:
- object statements: create, alter or drop of every kind;
- indexes, triggers, policies and rules, judged by the table they sit on;
- grants and revokes;
- data changes (insert, update, delete, truncate), including inside function and `do` bodies;
- no `cascade`;
- no `search_path` other than `''`;
- default privileges only in an owned schema.

**Palimpath names the foundation's own functions** (`foundation.is_member`, not `public.is_member`) in its migrations, so its policy needs no `public` names at all.

**New rules, for every owner:**
- No `create extension`, `create role`, `alter role`, or role membership grants. Extensions and roles are set up by hand, with a phrasebook.
- **No SQL run from a string** (added 10 Dec 2026, after the login proof; §5.9). Three rules:
  - every `execute` is refused, whatever follows it: a built string, a variable, or one plain literal. A literal adds nothing: what it holds can be written straight in the body, where the gate reads it. Only `grant` / `revoke execute on …` and a trigger's `execute function …(` are allowed;
  - the built-in functions that run a query given as text are refused anywhere in the file (`query_to_xml` and its family, `cursor_to_xml`, `table_to_xml` / `schema_to_xml` / `database_to_xml`, `ts_stat`, `ts_rewrite`, and any `dblink…`);
  - bodies in any language other than `sql` and `plpgsql` are refused (a `plv8` or `plpython` body runs SQL strings the gate never reads).

  No migration in the three repos used any of these.
- No `set role`, `reset role`, `set session authorization`. The runner owns the bracket.
- No `security definer` function without `set search_path = ''` (S3, moved earlier because it's a static read).
- Naming a `reads` schema is allowed only as a *reference*: a foreign key target, a function call, a type. Never as the target of a change or a grant.
- **`reads` is an allow-list for naming** (added in Task 10's review round, 10 Dec 2026). A judged migration may name a schema-qualified object only if its schema is one the owner owns, one in its `reads`, or a system schema. Anything else is refused, naming the schema and the file. This covers every place a schema can be named: foreign keys, calls in bodies, `from` / `join` / views / `insert … select`, types, casts, a trigger's function, and a name inside a string that Postgres reads as one (`'s.t'::regclass`, `nextval('s.seq')`). Quoted and spaced names count too.
  - **The system set is `pg_catalog` only.** It holds Postgres's own built-ins, which every login can use and no migration can change. `auth`, `storage`, `extensions` and `information_schema` are deliberately not in it: each belongs to someone, so an owner that needs one declares it in its own `reads`, where a reviewer sees it.
  - **The foundation reads `foundation_signin`**, because since 0006 two of its functions call the master-owned chokepoints (§5.7). Palimpath and VehicleComparo read `foundation` only.
  - **What it can't tell:** `a.b` is either schema.object or table.column. It counts as a schema reference wherever only an object can stand (after `from`, `join`, `references`, `::` and the like; before `(` or `%`; in a from list; three-part names). Elsewhere it counts unless `a` is a name the file binds itself (an alias, a table's own name, a variable). `new`, `old` and `excluded` are never schemas. SQL built at run time stays invisible, as for every rule; the database lock is the second line.

**VehicleComparo's `public` problem.** VehicleComparo lives in `public`, which it shares with the foundation's wrappers. So it gets `ownsPublic: true`: it may create new objects in `public`, except any name on the foundation's two lists. This is weaker than a schema of its own, and it is written down as such. The database lock still holds, because `vehiclecomparo_owner` can't replace an object it doesn't own. Step 6 removes the exception.

**Files applied before the gate existed are not re-judged.** Their fingerprints are recorded once (§5.5), so they can never change, and the gate reads only the others.
- **How the gate knows which they are without a database** (it also runs in static builds): each repo commits a short manifest, `before-the-gate.json`, of filenames and SHA-256 fingerprints. The gate skips exactly those files, only while their bytes match. The runner also checks the manifest against the ledger.
- Today that's Palimpath's 2 files (its `0002` uses `cascade`) and VehicleComparo's 18. The foundation's own 5 pass its fence today, so it has none.
- **Why:** VehicleComparo's 0001 created what is now the foundation's guest list. That was correct history and must not block every future run.
- **Recorded, not hidden:** the runner prints "18 applied before the gate (fingerprinted)".

### 5.5 The runner: one, from the foundation

`applyAppMigrations(db, { dir, policy, ledger, until? })` replaces both apps' `scripts/migrate.ts`. It:
1. **Refuses to start if the gate fails**, before connecting.
2. **Logs in as the app's `_deploy` user** from a separately named variable (`MIGRATE_DATABASE_URL`). It **creates nothing outside a file's transaction**: the ledger schemas and tables (and their new columns) are made by `db:roles`, because a `_deploy` role can't create schemas. It **refuses** if that variable's user is `postgres`, or if the logged-in user isn't a `_deploy` role. So C2 can't be bypassed by pasting the master address.
3. **Checks fingerprints** (SHA-256 of each applied file, in the ledger). Any applied file whose bytes changed → refuse, naming it.
4. **Applies one live step at a time** (VehicleComparo's `--until` rule).
5. **For each file, in its own transaction:** step into `<name>_owner`, set an empty search path, run the file, record filename + fingerprint + who applied it + when, commit.
   - VehicleComparo's old runner didn't empty the search path. From now on its migrations name everything in full, as the other two already do.

The ledger stays where each app keeps it today (`palimpath_ops.applied_migrations`, `ops.applied_migrations`, `foundation.applied_migrations`). It gains a `fingerprint` column and an `applied_by` column. Existing rows get their fingerprints in the handover (§8), from the files as they are now. That's safe only because the handover first confirms the files on disk match what git has at the release tag.

**The ledger is the app's own, so a hijacked deploy login can lie in it.** It could record a migration that never ran (so the runner skips it), or delete a row (so the runner applies that file again). This is accepted: the effect stays inside that app's own migrations, and a forged fingerprint only makes the runner refuse.

The foundation's own runner (`npm run db:foundation`) does the same, logging in as `foundation_deploy` from `FOUNDATION_MIGRATE_DATABASE_URL`.

### 5.6 Where the passwords live

| Variable | In | Used by |
|---|---|---|
| `MIGRATE_DATABASE_URL` | each app's `.env.local` (its own deploy user) | that app's `npm run db:migrate` |
| `FOUNDATION_MIGRATE_DATABASE_URL` | each app's `.env.local` (the same value in both) | `npm run db:foundation`, run from any app |
| `SUPABASE_DB_URL` (master, unchanged) | each app's `.env.local` | preflight's live checks; `db:roles`; break-glass |

- **Laptop only.** Never on Vercel, never in GitHub, never printed. The existing secret scanner (S6) learns the new names.
- **Generated** by the setup script (§8), 32 random bytes each, shown once for the owner to paste. Rotation = rerun the setup script for one role.
- **Honest note:** the master address still sits beside them in the same files. C2 protects against a *migration's content*, not against someone who already has the laptop. That's what the master account's own strength, and the laptop's disk encryption, are for.

### 5.7 The sign-in records: two tiny chokepoints owned by master (the owner chose (A), 9 Dec)

**What the catalog showed, the same on scratch and on live (9 Dec):**
- Supabase's sign-in tables (`auth.users`, `auth.identities`) belong to Supabase's own sign-in service.
- Master may *read* them and pass that on. Master may *delete* from them, but **may not pass the delete right on**.
- **Row rules are switched on for both tables.** Master skips them. A limited owner wouldn't, and would silently see nothing.

So two foundation functions can't move to `foundation_owner`:
- **`current_email()`** reads your verified address from `auth.identities`. Under a limited owner it would see nothing. **Everyone would be locked out.**
- **Leaving** deletes the leaver's sign-in records. Under a limited owner it couldn't.

**The owner chose (A), 9 Dec.** "Master" here means the database's all-powerful account (`postgres`), not a person and not an app. Nobody acts by hand: the functions run automatically when someone signs in or leaves.

**(A) Chosen: two chokepoints, owned by master, as small and fixed as possible.**
- `foundation_signin.my_verified_email()`: read-only, and it takes **no input**. It returns only the caller's own verified address, from their own sign-in (`auth.uid()`), and only for a session that began with a provider that counts. So it can't be used to look anyone else up.
- `foundation_signin.forget_sign_in_records(member_id, email)`: deletes sign-in records **only in the transaction in which that member leaves the guest list, and only when the email is on no current guest's row**. It re-checks both itself, from the guest list, and never trusts its caller. For someone who left earlier it refuses. Its delete rules are the leaving rules of foundation 0005, moved in with two changes: the address is the checked argument, and `email_verified` is compared as text.
- They live in their **own small schema, `foundation_signin`, owned by master.** Why (found while planning): whoever owns a schema may delete anything inside it. Inside `foundation`, a hostile foundation migration could delete and replace them. It couldn't gain power that way, but it could lock everyone out.
- Only `foundation_owner` may run them. They are written by `db:roles`, not by migrations. Changing them is a hand-run phrasebook step.
- Everything else (the leaving rules, "who am I", the guest-list rules) is owned by `foundation_owner` and keeps evolving through ordinary foundation migrations.
- **Why it's safe:** even a hostile foundation migration couldn't delete a *current* guest's sign-in, or read anyone's email in bulk.

**(B) Rejected: keep the two whole functions owned by master.** as named exceptions. Simpler, but the leaving logic itself could then never change through a migration, and much more code runs with master's power.

**(C) Rejected: give `foundation_owner` the power to skip row rules.** It fixes reading, but not deleting. It also gives back the very power C2 takes away.

**This is a workaround for how Supabase sets up its sign-in tables** (the owner, 9 Dec: *"if we ever migrate, this would need to be re-addressed"*). On a database we controlled fully, the sign-in tables would grant `foundation_owner` exactly the rights it needs, and the chokepoints would fold back into ordinary foundation functions. §5.8 makes sure that is never forgotten.

### 5.8 Never forgotten: everything that exists because we're on Supabase

**The owner's worry, 9 Dec:** *"if we do a lot of development for the next 5 years, and then one day … decide to move … this action we take now … will be totally forgotten. Is there a way to make sure we always know that this was a workaround?"*

The 26 Nov **sunset register** already covers code that exists only because of a situation. But it relies on someone remembering to open it. So four layers, each sufficient alone:

1. **A tag at the spot.** `SUNSET(leaving-supabase)` in a comment beside every piece that exists because we're on Supabase, with one line on why.
2. **The register.** `docs/sunset-register.md` in the foundation (it has none yet; VehicleComparo's stays its own). Each entry: the condition, why the code exists, and the undo steps in order.
3. **A check that it never drifts** (in every build). Every tag has a register entry, and every entry names a file that still holds its tag. Either side missing → red. Sabotaged once each way.
4. **The move itself stops and says so.** The foundation's installer (`db:foundation`, and `db:roles`) checks that it is running on Supabase (the `auth` schema and Supabase's sign-in service account exist). On anything else it **refuses**, naming the register and the condition. A move to a new database must run the installer, so it can't skip the reminder.

**The full inventory goes under the same condition, not just §5.7's chokepoints.** Built as part of this project, by reading the foundation and both apps:
- the two sign-in chokepoints (§5.7);
- the sign-up hook and its grant to Supabase's sign-in service;
- the visitor roles (`authenticated`, `anon`, `service_role`) that every row rule names;
- how sign-in claims reach the database (`request.jwt.claims`, `auth.uid()`);
- `auth.users` / `auth.identities` as the record of who signed in;
- the pooler's user naming (`<role>.<project>`) in the deploy addresses;
- Supabase's database certificate.

**What stays deliberately out:** the apps' use of Supabase's JavaScript clients. They already go through the foundation's three client factories, the one door (foundation design §16), so the inventory names that door once.

### 5.9 Extensions on Supabase: the residual, in plain words (10 Dec 2026)

**What is left.** On Supabase, someone holding a stolen deploy password can still create, move or drop the platform's privileged extensions, by typing the SQL by hand. The database does not refuse it.

**The three layers:**
1. **The gate refuses it in migrations.** Written out (`create extension …`) it was always refused. Built at run time it is now refused too: every `execute`, the functions that run a string, and non-SQL bodies (§5.4).
2. **The extensions line catches it on the next preflight.** The migration-safety check's first line compares each extension's name, schema, owner and version with a recorded list. An added, missing, moved, re-owned or re-versioned extension turns it red, naming it.
   - For the live database the list is `db/extensions.json` in the foundation, read from live (read-only) and committed. It holds names, schemas, owners and versions only.
   - For scratch it is what that database had when the run opened it. Scratch keeps nothing, so the run's own start is the only honest record.
   - After a deliberate extension change, one command refreshes the list (`npm run db:extensions`, in the phrasebook). Then the foundation is released.
3. **It is written down** here and in the sunset register (entry 9).

**Why there is no database-side fix.** Two levers were tried or ruled out:
- An event trigger on `create`, `alter` and `drop extension`, owned by master. It never fired: `supautils` skips event triggers when it runs these as its superuser.
- The `supautils` settings that decide this. A customer cannot change them on hosted Supabase.

**Is it worse than before?** No. Until this project, every migration ran as master, which can do all of this anyway. It only breaks the promise "where the gate can't see, the database refuses", for extensions, on Supabase.

**Known limits of the line** (Task 11 review, 10 Dec 2026):
- It cannot see an extension **dropped and made again** with the same schema, owner and version. What the drop took with it (a column default, a function that used it) shows in other checks, not in this line. Recording each extension's internal ID would catch it, but a Supabase platform upgrade can give every extension a new ID, which would cry wolf; so it is left as a written limit.
- On scratch, the list is what the database had when the run opened it. A scratch database that already carried an unwanted extension at that moment is judged green. The live line is unaffected: it compares with the committed list.
- **A change of version only** (nothing added, dropped, moved or re-owned) is most likely Supabase updating its platform. The line stays red, but says so calmly and names the refresh command. Anything else keeps the alarm ("stop and tell Boswell"). There is no local switch to silence it.

**Moving off Supabase** removes the hole: a login without `create` on the database cannot make or drop extensions there. The line can then stay as a cheap tripwire, or go.

---

## 6. What each app changes

| | Palimpath | VehicleComparo |
|---|---|---|
| `scripts/migrate.ts` | Becomes three lines calling the foundation's runner | Same; `migrate-plan.ts` and its test retire (the rule moves into the foundation, with its test) |
| `scripts/db-checks.ts` | `schemaFence` retires; preflight calls the foundation's gate with Palimpath's policy | Preflight gains the gate (it has none today) |
| `.env.local` | Two new variables | Two new variables |
| Visitors | **No change** | **No change** |

---

## 7. How we know it worked (checks)

All in the house style: positive counts, and every check sabotaged once to prove it can fail.

**The gate (static, in every build):**
- A **hostile file set**, run against each app's policy: the 9 Dec review's seven attacks, plus every new rule's attack (extension, role, `set role`, unpinned definer, a change through a `reads` schema, `ownsPublic` replacing a wrapper). Each must be refused, with its reason.
- **Every legitimate migration both apps have written** (applied or not) passes the new rules, or is listed by name as "before the gate". That's the cry-wolf guard.

**The database lock (live and rehearsal, rolled back):**
- Logged in as each `_deploy` user, the attack list from the 9 Dec scratch probe is refused: master, run-time SQL, other schemas, the guest list, sign-in records, roles, schemas.
- The runner refuses a master address in `MIGRATE_DATABASE_URL`.
- On Supabase, seven extension attacks are not refused by the database (§5.9). The login proof then requires each to be **caught**: inside the same rolled-back step, the extensions line goes red naming that extension. Not refused and not caught is a fail.
- The migration-safety check's extensions line: the database's extensions are the recorded ones (§5.9). Green on live from the start (it does not wait for the live steps).

**Nothing changed for visitors (the anti-goal):**
- **Before-and-after answers for every privileged function, reads AND writes.** Before the handover, record each function's answers for a fixed set of made-up visitors (owner, admin, member, stranger, signed out). Also record what the triggers *do* on writes, each rolled back: the stamps, the guest-list guard, exactly-one-owner, leaving (sign-in records deleted, and only the leaver's), and the value history. After the handover, every answer and every effect must be identical. Run on the rehearsal with made-up guests; on live, inside rolled-back transactions, as the existing checks already do.
- **On live, inside the handover itself** (added by the final review, I2): `db:roles handover` asks every probe of the foundation and of both apps, before and after a trial handover, on the live database, in savepoints that are rolled back, before the real statements run. Any difference, any error, or a before-answer that says nothing, and the whole command rolls back, naming the probe. Details in §8 L3.
- Both apps' full preflights, and VehicleComparo's attack list (`preflight:sabotage`), green on the rehearsal and live.

**Ownership is what this design says:**
- Every object in `foundation`, `palimpath`, `palimpath_ops`, `ops` and app-owned `public` has the expected owner. Nothing that a migration creates is owned by `postgres`. Since the final review (M7): no object in `public` that is off the map is `postgres`'s (read from live 10 Dec 2026: all 32 objects in `public` are on the map; no Supabase object lives there).
- **Objects an owner role makes get no automatic grants.** Supabase's default grants (to `anon`, `authenticated` and `service_role`) are set for the role `postgres` only. A table, view or sequence that an owner role creates after the handover gets none of them: every new one must grant explicitly what the app needs, or the app (even the server, `service_role`) gets "permission denied". VehicleComparo already grants explicitly (its 0004 and 0009).
- Each `_owner` role: no login, no row-rule skipping, no superuser, no role creation. Each `_deploy` role: login, no rights of its own, may step into exactly one role.
- The bridges are exactly the listed ones: an unexpected grant goes red.
- **"New functions start locked" still holds.** Today that default is set for `postgres` only (VehicleComparo 0002/0004/0006, foundation 0001, Palimpath 0001). Defaults apply only to objects made by the role that set them, so `db:roles` sets the same defaults for each `_owner` role. A check makes a throwaway function as each owner, rolled back, and proves visitors can't run it.
- **Moved objects keep their grants** (Postgres keeps them through an owner change), including the sign-up hook's grant to Supabase's sign-in service. So the handover re-grants nothing; a check confirms the hook's grant.

---

## 8. The live step (a phrasebook, one "go" each)

The handover is one script, `npm run db:roles`, run by the owner with master, **rehearsed on scratch first**. It is idempotent: running it twice changes nothing.

0. **First, in an ordinary VehicleComparo release:** the `stamp_author` change (§5.3), applied and checked, the old way.
1. **Scratch rehearsal**, start to finish: install the foundation, both apps' migrations (with made-up data), record the before-answers, run the handover, run every check, run both apps' attack lists.
2. **Live, step L1: create the six roles and their passwords, the two chokepoints (§5.7), the ledger columns, and each owner's "start locked" defaults.** Nothing changes ownership yet, and nothing uses the chokepoints yet. Undo: drop them.
3. **Live, step L2: the foundation switches over to the chokepoints** (foundation migration 0006, applied the old way, still as master). Behaviour is identical; only the route changes. Undo: a migration pointing back.
4. **Live, step L3: hand over ownership and grant the bridges**, one transaction. Undo: hand ownership back to `postgres` (`db:roles undo`, rehearsed).
   - **A precondition, not an ordering** (final review I1): the handover's first statement refuses, with nothing written, unless 0006 has really run: both chokepoints exist, `foundation_owner` may run them, and the bodies of `current_email()` and `forget_sign_in()` call them. Run before L2, it would have locked every guest out of sign-in.
   - **The before-and-after answers, inside the same transaction** (final review I2). For the foundation, then each app (its probes are read from its own folder, named on the command line): in a savepoint, any real owner steps down to admin, the made-up world is built, the probes are asked, a trial handover runs (exactly the real statements), the probes are asked again, and everything in the savepoint is rolled back. Only when every suite answers identically does the real handover run and commit. On live, a difference names the probe but never shows its values (they hold real guests' data).
   - **Its cost (measured on scratch through the pooler, 10 Dec 2026; final re-review N1):** from the trial handover to the savepoint's rollback, every table it moves is locked against visitors (an owner change takes Postgres's strongest lock), and Supabase gives up on a waiting request after 8 seconds. Measured: foundation suite about 21 s free then 23 s held, VehicleComparo 10 s then 12 s, Palimpath 7 s then 7 s, about a minute and a half in all (each rehearsal handed over the foundation and one app, so live's windows are an estimated 1 to 3 s longer; and "free" is not lock-free: each foundation probe holds the guest list's strongest lock for about one round trip, and the step-down holds the real owner's row for the whole suite). Two changes got it there, both without changing a single answer: the made-up world's open rule on the guest list is made inside each probe's own savepoint (it had held the strongest lock on the guest list for the whole foundation suite, 122 s for 141 probes), and each probe is two round trips instead of about seven. Considered and not done: one round trip per probe (the previous probe's rollback sent with the next probe), which would roughly halve the held time but makes a failed rollback look like that probe's answer. Run L3 at a quiet hour.
   - **Isolation (final re-review N2):** db:roles runs as REPEATABLE READ, so the before and after answers see one picture of other people's data; a visitor's write in between is not a difference. The rare exception (a visitor writing the very row a probe writes, 40001) refuses, and running it again is safe.
   - **A partial map** (the rehearsals hand over the foundation and one app) needs only the suites of the apps it moves. The live map moves both apps, so the live handover needs both apps' folders.
   - Every live `db:roles` transaction sets `lock_timeout = '5s'`: if a long query holds a table, the command gives up and rolls back instead of making every visitor queue behind it. Run it again.
   - Constraints that wait until commit (the live guest list has one: the exactly-one-owner trigger, from VehicleComparo's 0008) are run just before the trial handover (`set constraints all immediate`) and put back to waiting after it. Postgres refuses to change a table's owner while checks are still queued ("pending trigger events"); the full VehicleComparo rehearsal found this on 10 Dec 2026.
5. **Live, step L4: fingerprint the ledgers** and switch both apps to the foundation's runner (each app's pin, then a run that applies nothing).
   - **Why this order:** every step leaves both apps fully working. Had the handover come before the switch, `current_email()` would have been owned by a role that can't read the sign-in tables: a lockout until the next step.
6. **Each step:** preflight both apps, then the owner's look at both live sites before the next.

---

## 9. Left open on purpose

- **The checks' own limited account.** Preflight's live checks keep master, because they need to act as visitors. A `checker` role that may only `set role authenticated / anon` is a natural follow-on. It belongs with the security baseline (S18).
- **Forced row rules (S14), and S15 for functions not created by migrations.** With the security baseline.
- **Moving VehicleComparo out of `public`** (step 6), and the adopted rules into `foundation` (step 2b).
- **How Microsoft and email sign-in interact with this:** they don't. Sign-in methods live in Supabase's `auth` schema, which no app migration may touch, and the foundation's bridges into `auth` are by table, not by provider. Nothing here makes adding them harder.

## 10. Left to the builder

- The exact rights each `_owner` needs, measured on the rehearsal (§5.2).
- How the before-and-after answers are recorded (a JSON file in the scratchpad, or a rolled-back temp table), as long as it's compared exactly.
- The setup script's output format, as long as passwords are shown once and never written to disk by it.

## 11. Calls Boswell made (for the owner to check)

1. **The foundation adopts VehicleComparo's guest-list rules** as they are (§5.3), rather than doing step 2b now.
2. **Files applied before the gate are fingerprinted, not re-judged** (§5.4).
3. **VehicleComparo keeps `public` for now**, with a named, weaker exception (§5.4), until step 6.
4. **Extensions and roles are never made by migrations**, only by hand with a phrasebook (§5.4).
5. **The live checks keep the master account** until the security baseline (§9).
6. **The foundation's deploy password sits in both apps' `.env.local`** (§5.6), because `db:foundation` runs from either.
7. **`stamp_author` asks the foundation "who am I"** instead of reading the guest list (§5.3), so VehicleComparo's role never needs to read emails.
8. **`db:roles` re-creates the "new functions start locked" defaults** for each owner role (§7).
9. **The installer refuses to run on anything but Supabase** until the register's `leaving-supabase` entries are dealt with (§5.8).

## 12. From the builder check (9 Dec)

A fresh reviewer read this as its builder. What it found, and where the answer now lives:
- **`stamp_author` would silently stop stamping** → §5.3 (call 7).
- **Master can't pass on the right to delete sign-in records, and the sign-in tables have row rules on** → §5.7 (the owner's decision).
- **The "start locked" defaults belong to `postgres` only** → §7 (call 8).
- **The gate can't ask the database which files were applied** → the committed manifest, §5.4.
- **`_deploy` roles can't create the ledger schemas** → `db:roles`, §5.5.
- **The master variable is `SUPABASE_DB_URL`**, not `DATABASE_URL` → §5.6.
- **VehicleComparo's runner never emptied the search path** → §5.5.
- **Already fine:** foreign keys need only `references`; moved objects keep their grants; no scheduled jobs or extensions are created by any migration; three functions in VehicleComparo's history no longer exist.
