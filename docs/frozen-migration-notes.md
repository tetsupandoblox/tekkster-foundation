# Notes on comments inside applied migrations

**Why this file exists:** the files in `db/migrations/` are applied to the live database. The runner records a fingerprint of each applied file and refuses to run if one changes. So an out-of-date comment inside one of them can never be edited.

Instead, the correction lives here. Each note names the file and line, says what the comment says, and says what is true today.

These are comments only. None of them changes what the migration did.

---

## 0001_identity.sql

**Line 50** says the guest list's key "stays the email until the stamps move to member IDs (the next plan)".

Today the key is the member ID. 0003 moved it (`members_pkey` became `primary key (id)`), and the stamps moved to member IDs in 0003 and 0004.

## 0007_apps_roles_capabilities.sql

**Line 10** (the header list) says a guest-list row may be read by "an Admin of an app the person has a role in".

The real rule is capability-based, as section 7 of the same file says (`may_read_member`). The reader needs **manage_people** in an app the person has a role in. Out of the box only the App owner and Admin roles have it. A custom role with manage_people ticked qualifies too. An Admin whose manage_people tick was removed does not.

## 0009_ostiarch_reads.sql

**Lines 13 to 15** say "every use" of `caller_member_id()`, `is_platform_owner()` and `can()` below "is wrapped in coalesce(…, false)".

One use is not wrapped: `my_account()` filters on `m.id = foundation.caller_member_id()`. That is still safe. A null there matches no row, so a caller with no sign-in gets nothing back. The promise in the comment (a null can never let a row through) holds; the word "every" does not.

## 0010_app_addresses.sql

**Lines 2 and 3** say 0007 gave every app an address column "and no change kind could fill it".

0008's `add_app` change already set the address of a **new** app. What no change kind could do was set or change the address of an app that already existed, such as the three seed apps. 0010's `set_app_address` added that.
