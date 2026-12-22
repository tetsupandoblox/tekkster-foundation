# Ostiarch notification bell: design

**Status:** design, written 20 December 2026 from a design conversation with the owner (Tetsu) and four rounds of clickable mockups. Not yet planned or built.
**Where it sits:** new phase 2 of the Ostiarch roadmap, built **together with Security events** (`docs/ostiarch-design.md`, "Security events"), so the bell launches with real content and security events have a home. **It builds after foundation 0.8.2** (the security fix release), because it adds new database doors.
**Builds on:** 0.8.1's requests record (`foundation.role_requests`, `foundation.request_abstentions`, `foundation.ostiarch_requests`), the single change path (`foundation.request_change`) and the fingerprinted Log (`foundation.change_log`, `foundation.verify_change_log`). Design for those: `docs/superpowers/specs/2026-12-13-ostiarch-0.8.1-leave-requests-handover-design.md`.

---

## 1. Why

**The problem.** Ostiarch is reaching the point where the owner won't sign in every week. Other admins of their own apps will work the same way, in spurts. Today, the only sign that something is waiting is a count on a tab ("People & Roles (2)"), which nobody sees unless they're already signed in. Planned Security events would record refused attempts, but nothing would tell anyone.

**What the owner wants.** A bell like the management consoles he has relied on for years (Fortinet, Palo Alto, QNAP, Plex, UniFi): a short list of things worth his attention, each linked to the page that fixes it, **with plain instructions for fixing it** (his addition). And email, because the bell alone goes unheard when nobody signs in.

**The two lessons it's built on** (the owner's own experience):
- **QNAP, what failed:** one alert fired on every new log entry, because "the log is full" was always true. More than 100 alerts a day. Routine activity (logins, network changes, failed passwords) shared the channel with emergencies. He missed an urgent security update and disks filling up.
- **UniFi, what works:** an email, then sign in, then the bell, and the bell's items are worth it: a network problem, a needed security update, **an abnormal peak** in login events (not each failed login), another user waiting for his approval, a user removed.

**The design rule that follows (the owner's ranked lens, rule 4):** on a triage surface, precision beats recall. A bell that rings for everything gets ignored, and then its one important item is ignored with the rest.

---

## 2. Goals, non-goals, anti-goals

**Goals**
1. Admins and the owner learn promptly, by bell and email, about anything that needs them.
2. Every item says what it means, what to do, and links to where to do it.
3. A weekly report summarises everything, so a quiet period never hides anything.
4. Everything that matters about a notification (raised, reviewed, muted, decided, emailed) is part of the **engagement trace**: the fingerprinted, append-only Log.
5. The bell can receive items from the apps (for feedback, below), not only from Ostiarch.

**Non-goals (this design)**
- **A bell inside each app** (Palimpath, VehicleComparo). Later: built once in the foundation package, used by every app.
- **Feedback threads** ("My feedback" page with replies). Later.
- **Up/down monitoring.** It needs a watcher hosted outside Vercel: a down Ostiarch can't report itself. Speculative, far off.
- Per-person notification preferences beyond what §6.5 lists; escalation chains; SMS or push.

**Anti-goals (failure even if it "works")**
- **A flood.** Any design where one ongoing condition sends repeated bells or emails.
- **Routine activity in the bell.** Single logins, single refusals and ordinary changes belong in the Log and Security events, never the bell.
- **A notification about your own action.**
- **Anyone able to fake an item.** No person, app or app login can raise an alert, forge a severity, or write another person's marks.
- **A hidden alert.** No layout or state in which an unreviewed alert is out of sight.
- **Email that leaks.** No other person's name, email address or written text in any email.
- **A trace with gaps,** for instance because an outside service failed.

---

## 3. The three kinds of item

**Each kind is defined by how it ends.** That's why there are three, and why a fourth tab is unlikely: anything new ends in one of these three ways.

| Kind | Ends when | Examples |
|---|---|---|
| **FYI** | the person reads it | someone joined or left your app; your role changed; your request was decided |
| **To-do** | someone acts on it, with a recorded choice | a role request; later, feedback |
| **Alert** | the problem itself is gone (a *condition*, not an event) | an unusual number of refused sign-ins; the database nearing its size limit |

**Rules for every kind**
- **Never about your own action.** If you remove someone, you don't get the FYI.
- **To-dos can't be ignored.** Each one ends with a recorded choice. A request: Approve, Decline or Abstain (0.8.1, unchanged). Feedback (later): Mark handled, or Close: no action needed.
- **An alert rings once,** when its condition starts. While it lasts it stays **one item**, with a running count where that makes sense ("12 refused sign-ins in the last hour"). It **clears itself** when the condition ends. If the same condition starts again later, that's a new alert.
- **A spike gets the bell, not each attempt.** One refused sign-in goes into Security events only. A surge becomes one alert.

### 3.1 Read, reviewed, muted (decided)

| Mark | Meaning | Whose | Logged? |
|---|---|---|---|
| **Read** | I've opened it | **personal:** each person has their own; nobody else sees it | No (see §7) |
| **Reviewed** (alerts) | "I've looked at this, and I own it." Only by pressing **Mark reviewed**; opening an item never counts | **shared:** shown on the item as "Reviewed by Ted, Tue 9:52 pm" | Yes |
| **Muted** (alerts) | "Stop ringing about this for a while" | shared, shows who and until when | Yes |

**Both, kept separate (the owner's ruling):** one admin's review counts for everyone, so no one repeats the work. But each person keeps their own unread dot until they've opened it themselves, so nobody misses it.

**Muting (the owner's ruling, on a short leash):**
- alerts only; **never Critical**;
- **for a set time only:** 24 hours or 7 days, never "forever";
- logged with who and until when; **the weekly report still lists it** ("muted by Ted until Fri");
- when the time runs out and the condition is still true, it rings again.

### 3.2 Severity (alerts only)
Three levels: **Critical, Warning, Notice.** Each alert type has a fixed severity, set in the catalog (§5), not chosen at runtime.

---

### 3.3 Who receives, reviews and mutes (settled after the builder check)
- **"That app's admins"** = the people who may decide that app's requests under 0.8.1's rules (`foundation.may_decide`): the App owner and holders of the built-in Admin role, plus the platform owner.
- **The platform owner receives every alert for every app**, and one weekly report covering all apps.
- **Only that app's admins and the platform owner may mark an alert reviewed or mute it.**
- **An alert about a person's own account** (for example repeated wrong two-step codes) **can never be reviewed or muted by that account's holder.** **Why:** someone who has broken into the account could otherwise silence the alarm about themselves. They still receive it.

## 4. What people see

### 4.1 Colour: one job each (the owner's ruling)
- **Red** = an alert that's open and nobody has reviewed yet.
- **Amber** = a to-do is waiting. Amber belongs to to-dos and nothing else.
- **Grey** = only unread FYIs.
- **Alert severities stay in the red family**, so they never blur with amber or grey: Critical is a solid red label, Warning a red outline, **Notice plain red text with no box** (the owner's ruling after the best-practice review: grey keeps its one job, "only FYIs"). The severity word always shows.
- A reviewed alert that's still open stays listed, but no longer turns anything red. **Why:** "database at 82%" may stay open for weeks; a badge red for weeks numbs the eye (the owner's "colour sparingly" rule).

**The bell's badge shows one colour at a time:**
```
🔔 (red 2)    at least one unreviewed open alert; the number = unreviewed open alerts
🔔 (amber 1)  else, at least one to-do waiting for you; the number = to-dos waiting
🔔 (grey 3)   else, unread FYIs; the number = unread FYIs
🔔            nothing new: no badge
```
*(Builder's call: whether the number is the count for that colour only, or the total; the mockups showed the total. Pick one, say which, keep it consistent with the tab counts.)*

### 4.2 The dropdown (the owner chose tabs)
```
┌──────────────────────────────────────┐
│ Notifications              Mark read │  ← one line, never wraps
│ ⚠ 1 alert open                 Show  │  ← red strip: only while viewing another tab
│ Alerts (1) │ To-dos (1) │ FYI (2)    │  ← each name + count on one line, never wraps
│ ▌● Unusual number of refused sign-ins│
│ ▌  Palimpath · 12 in the last hour   │
│ ▌  How to fix →                      │
│        See all notifications         │
└──────────────────────────────────────┘
```
- **Three tabs:** Alerts, To-dos, FYI, each with its count. The Alerts count is red when non-zero; the To-dos count amber; FYI grey.
- **It opens on the most urgent tab that has something in it,** whichever tab was used last: Alerts if any unreviewed alert is open, else To-dos if any is waiting, else FYI.
- **The red strip** "⚠ N alert(s) open · Show" sits above the tabs on any other tab while an unreviewed alert is open. **Alerts can never hide.**
- **"Mark read" acts on the open tab only.** Reading never clears or reviews an alert.
- **An empty Alerts tab says "✓ All clear: no open alerts"**, so empty doesn't look broken.
- **Nothing wraps (the owner's catch):** a tab's name and count stay on one line; so does the header. This must hold on a phone-width screen; shorten labels before allowing a wrap.
- A blue dot marks an item unread by you.

### 4.3 The full page, `/notifications` (the owner chose side by side)
```
Notifications                                     Times in your zone (Pacific)
Alerts (1) │ To-dos (1) │ FYI (3)
[Open] [Cleared] [All apps ▾] [Any severity ▾] [Last 30 days ▾]
┌───────────────────────────────┬──────────────────────────────────────────────┐
│ ☐ Select · Mark read · Mark   │ WARNING ● open                               │
│   reviewed                    │ Unusual number of refused sign-ins           │
│▌● WARNING Unusual number of   │ Palimpath · 12 in the last hour (usual: 0–2) │
│   refused sign-ins · Palimpath│ WHAT IT MEANS  …plain words…                 │
│  NOTICE Database at 82% …     │ WHAT TO DO  1. … 2. … 3. …                   │
│   reviewed by you             │ [Open Security events →] [Mark reviewed]     │
│  CRITICAL Log fingerprint …   │ [Mute ▾ 24 h / 7 days]                       │
│   ✓ cleared 3 Dec             │ HISTORY  9:40 pm started · 9:52 pm grew to 12│
└───────────────────────────────┴──────────────────────────────────────────────┘
```
- **List on the left, the open item on the right:** the owner's eye-movement rule (reference left, detail right). The list doesn't jump when an item opens. **On a phone it becomes one list where a row opens in place.**
- **The same three tabs** as the dropdown, with the same counts and colours.
- **Filters:** Alerts tab: Open / Cleared, app, severity, date range. To-dos tab: Waiting / Done, app, date. FYI: app, date.
- **Bulk actions:** select rows, then Mark read; on Alerts also Mark reviewed.
- **The detail pane** shows: severity and state; the title; the app and the facts; **What it means**; **What to do** (numbered steps); the fix button(s); Mark reviewed and Mute (alerts); **History** (started, grew, reviewed, muted, cleared, with who and when).
- **Cleared alerts stay in History** (the Cleared filter), so "what happened on 3 Dec?" always has an answer.
- **Requests can be decided right here (the owner's ruling):** the To-dos detail pane for a role request shows Approve / Decline / Abstain, with 0.8.1's "It's on you" wording and rules. These buttons call the **same** change kinds as People & Roles (`decide_request`, `abstain_request`); there is no second decision path. Its "What to do" says: *"Approve or decline. If someone else should decide, Abstain passes it to them. A request can't be ignored: it waits until someone decides."*
- Times in the viewer's own zone, as 0.8.1 does.

### 4.4 Where the bell appears
In Ostiarch's top bar, on every Ostiarch page, for **everyone signed in to Ostiarch**. Admins get alerts and to-dos for their apps. Everyone gets FYIs about themselves (their role changed; their request was decided). People who aren't admins see a quieter bell: usually FYI only.

---

## 5. The catalog: what rings, for whom

Every item type is a fixed row in a catalog the builder defines once: its **kind**, **severity** (alerts), **who receives it**, its **title and facts template**, its **"What it means"**, its **"What to do" steps**, and its **fix link**. The words are written once per type, in the plain-language style of the phrasebook; they never contain another person's email address.

### 5.1 Alerts
| Alert | Severity | Who gets it | Clears when | Needs |
|---|---|---|---|---|
| Unusual number of refused sign-ins or door refusals at one app | Warning | that app's admins | the count falls back below the threshold for a full window | Security events |
| Repeated wrong two-step codes on one account | Warning | Owner, plus that person | below threshold for a full window | two-step sign-in |
| **The Log's fingerprint chain doesn't check out** (`verify_change_log` fails) | **Critical** | Owner | the check passes again | exists today |
| The database is nearing the free plan's size limit (e.g. 80% of 500 MB) | Notice at 80%, Warning at 90% | Owner | below the line | exists today (database size) |
| An admin has no two-step sign-in, once it's required | Warning | that admin, plus Owner | they set it up | two-step sign-in |
| ~~An app has nobody left who can decide its requests~~ | | | | **Dropped (builder check):** the platform owner is always a decider and can't abstain, so this almost never fires |
| Later: an app is running an older foundation than the database expects (the 14 Dec go-live lesson) | Warning | Owner | the app reports the right version | **a version report from each app: a new app door. Not in this phase** |
| Later: a new foundation release with security fixes is available | Warning | Owner (other installs) | the install upgrades | the clean install release |

**Thresholds** (my call, to be settled in the plan): fixed numbers per alert type, stored as install settings (for example, 10 refusals at one app within an hour), not "learned" baselines. A later version can make them editable on App settings.

**Example of the words, database size:**
> **What it means:** the database is at 82% of the free plan's 500 MB.
> **What to do:** 1. Open Supabase → Reports → Database to see which tables grew. 2. If it's expected growth, plan the paid upgrade. 3. If not, tell Boswell what you see.
> [Open Supabase reports →]

### 5.2 To-dos
- **A role request waiting for you** (exists: 0.8.1). **Read live from `foundation.role_requests` and the existing decider rules; never copied** into a bell table (the 13 Dec "one copy" principle: a request decided on People & Roles leaves the bell at the same moment).
- **Feedback from inside an app** (this phase builds the door and the Ostiarch side; see §6.6).
- Later: account requests (from the Ostiarch roadmap additions).

### 5.3 FYIs
- Someone joined or left an app you manage (not by your own action).
- **Your own role changed**, by someone else.
- **A request you made was decided** (Approved / Declined), and by whom.
- Another admin changed an app's settings, or decided a request you could also have decided.

---

## 6. Email

**Email is the doorbell, not the front door.** It says something is waiting and links to Ostiarch. Details show only after signing in.

### 6.1 The rules for every email
- **Each admin gets email only about their own apps.**
- **No other person's name or email address, and no text the recipient wasn't meant to receive,** in any email (sharpened 20 Dec; see the admin's reply line in §6.6). "1 request waiting in Palimpath", not "Ted asked…". Emails get forwarded, kept for years and read on shared screens.
- **Never a one-click action** (decided 13 Dec): mail scanners "click" links. The button opens Ostiarch; the person decides there.
- **One email per problem, never one per event.**
- Sent from Ostiarch's own address (for example `notices@tekkster.works`), never from a person's inbox. **No one sees another person's email address** (the 26 Nov rule).
- Sent to the recipient's own sign-in email address, read by a locked function only at send time.

### 6.2 When emails go out
| Kind | Email | When |
|---|---|---|
| **Alert** | Yes | **At once**, once per alert. A short "cleared" email for Critical and Warning (my call; Notice clears silently). |
| **To-do** | Yes | **At once, but bundled:** the first to-do sends immediately; any more for the same person within the next hour join **one** email at the end of that hour. A **reminder** if one is still waiting after 3 days (my call), then no more than weekly. |
| **FYI** | No | Bell only, plus the weekly report. |

### 6.3 The weekly report (the owner's addition)
Once a week, to every admin, covering their apps:
```
Subject: Ostiarch weekly report · 14–20 Dec · 1 alert still open

ALERTS (2)
  ● Still open · reviewed     Unusual number of refused sign-ins · Palimpath · since Tue
  ✓ Cleared                   A backup didn't run · Wed, fixed Thu
  ◌ Muted by an admin until Fri   Database at 82% of the free plan

TO-DOS (3)
  ○ Waiting 4 days            1 request in Palimpath
  ✓ Done                      2 requests in VehicleComparo

FYIs (5)
  2 people joined · 1 left · 2 role changes

[ Open Ostiarch ]
```
- **Alerts with whether each was reviewed; to-dos with whether each was resolved; FYIs as counts.**
- **Sent even in a quiet week:** "All quiet: no alerts, no to-dos." **Why:** it proves email still works. A silent inbox could mean "nothing happened" or "email broke".
- *(The report above says "muted by an admin" rather than a name, per §6.1.)*
- Day and time: my call, **Monday 8 am Pacific** until per-person time zones exist (a roadmap item).

### 6.4 The email service
**Resend** (my call: simple, Next.js-friendly, a free tier around 3,000 a month and 100 a day, **to be confirmed** when planned). Supabase's own email is for sign-in only.
- **A by-hand step for the owner:** DNS records at the domain registrar (SPF, DKIM), so mail isn't marked as spam. The plan gives copy boxes, phrasebook style.
- **The API key** lives only where the sending code runs (Supabase Vault, or the sending function's secrets), never in an app or the browser.

### 6.5 Turning email off
My call for this phase: **alert and to-do emails can't be turned off by an admin** (they're the point), and the weekly report is on for every admin. Per-person preferences are later.

### 6.6 The apps' door: feedback (phase 1 of feedback)
**The bell accepts items from apps from day one** (the owner's insight: a feedback mechanism means apps send items too, so the door is designed in now).
- **One new change kind through `request_change`,** for example `send_feedback`, logged like every other change.
- **An app may create only feedback to-dos, only from the signed-in person,** through their own session. Never an alert, never a severity.
- **"Its own app" means: the sender currently has access (`use`) to the app the feedback names** (settled after the builder check). Apps reach the database through the person's own session, so the database can't tell which app made the call, and doesn't need to: feedback about an app you use, sent from anywhere, is still your own voice. The sabotage test is therefore "a person sends feedback about an app they have no access to", and it must fail.
- **Flood protection per person** (for example, at most 5 a day), and bundling as §6.2.
- **The note rules from 0.8.1** apply to feedback text (one line of plain text, the database judges the characters, a length limit).
- **Who can read it:** the sender and that app's admins only, exactly like a request note.
- **The sender gets email:** "received", then "looked at" (when an admin presses Mark handled), **optionally with one line the admin writes to them** (the owner's ruling, 20 Dec). Guardrails: no admin name ("An admin of Palimpath wrote:"); Ostiarch warns the admin before sending, "This line will be emailed to them"; 0.8.1's note rules and a length limit apply. **Why it's allowed:** the rule exists to stop someone's words reaching people they weren't meant for; this line is written to its recipient, on purpose.
- **The admin ends it** with Mark handled or Close: no action needed. Both logged.
- **In the app:** a "Send feedback" item in the account menu (Palimpath first: bottom left, beside Sign out and the apps link). Built in that app's own session, after this phase lands.
- **Why private, not a public comments page:** the owner's Kickstarter / Indiegogo vs WordPress comparison. The pile-on comes from the audience, not the format. A private line between one person and the app's admins has no audience.

---

## 7. The engagement trace (the owner's requirement)

**The owner, 20 Dec:** the log of everything that happens in Ostiarch must be *"fully detailed and unchangeable,"* for compliance and audit trails, with no outside toolkit that could corrupt it through a bug or an update. **This is the main reason the bell lives in our own database (approach A, §9).**

| Goes into `foundation.change_log` | Stays personal (not logged) |
|---|---|
| an alert raised, grown (summarised, not every tick), cleared | read / unread |
| reviewed: by whom, when | which tab was open last |
| muted: by whom, until when | |
| a request decided from the bell (already logged by 0.8.1's kinds) | |
| feedback sent, handled or closed | |
| **an email: queued (to which member, which item type, when), then sent or failed (the service's answer)** | |

- **Why read/unread stays out:** an auditor asks "was the admin told, and did they act?" The email record and Reviewed answer that. Logging every glance would be noise, and close to surveillance. (My call; the owner may overrule.)
- **The outside service can't create gaps.** Ostiarch writes "email queued" into the Log **first**, in the database, then hands the message to the sender. The sender's answer (sent / failed) is logged when it comes back. If the service fails or changes, the Log still shows exactly what was attempted.
- **System actions need an actor.** Alerts are raised by scheduled checks, not a person. The Log must show them as the system, distinctly. They must not be possible to forge through `request_change` by any person or app (§2 anti-goals). Builder's choice of how; rehearsed on scratch.
- **Honest limit:** the Log is tamper-*evident*, not tamper-*proof*. "Unchangeable" needs the **daily anchor outside the database** (the compliance pack, already on the roadmap). **The bell closes a loop:** its Critical alert "Log fingerprint check failed" watches the Log, while the Log records the bell.

---

## 8. Constraints

- **Sequencing (settled after the builder check):** phase 2 runs as **two plans**: first **two-step sign-in** (its own plan), then **Security events + the bell** in one plan, so the bell launches with real content. **This plan is written after foundation 0.8.2 is live, against 0.8.2's code** (0.8.2 is the security release; it may change `request_change` and who may call what, and its fixes, including the per-row ownership rules, are public once it ships).
- **A dependency to keep in mind:** the free Supabase project sleeps after about a week without activity, and `pg_cron` doesn't run while it sleeps. A daily keep-awake job (Vercel cron, `0 15 * * *`, `/api/keepalive`) prevents that: VehicleComparo's until foundation 0.8.2, Ostiarch's own from then on. **If that job ever stops, every check stalls silently.** The **outside heartbeat** (§13.3) catches it within minutes; the weekly report is the second tripwire.
- **Everything the existing design requires still holds:** forced row rules on every new table; definer functions with an empty `search_path`; new change kinds only through `request_change`; nothing granted to `anon`; nothing an app login can reach beyond the feedback door.
- **Per-person data under the security report's per-row ownership rules:** a person's read and mute marks belong to them; feedback belongs to the sender and that app's admins.
- **Every new door gets a sabotage test** on scratch that puts the hole back and proves the check catches it. At least: a person tries to raise an alert; an app tries to send an alert or a Critical; an app sends feedback for another app; someone reads or writes another person's read marks; someone mutes a Critical; someone mutes "forever"; someone decides a request from the bell without being a decider; a feedback flood past the limit; an email body containing another person's name or address.
- **Scheduling:** condition checks run on Supabase's scheduler (`pg_cron`) every few minutes. **Why not Vercel's:** its free plan schedules at most once a day, too slow for "at once".
- **Live steps** in the usual phrasebook style, with the owner's go, one at a time.

---

## 9. Approaches considered

| Approach | What it means | Verdict |
|---|---|---|
| **A. Inside our own database** | Bell items in the foundation's own locked tables, written through the single change path and scheduled checks; to-dos read live from the requests record; the Log records it all | ✅ **Chosen** (owner, 20 Dec). Keeps the engagement trace whole; one copy of every rule; no third party holding names or who-did-what. **Cost:** we build bundling (about a day) and the weekly report (about two days) ourselves |
| **B. A ready-made notification service** (Knock, Novu) | Bell, digests, bundling and email as a service | ❌ Names and who-did-what sit with a third company; one more vendor and bill; outside the audit-ready Log; an update or bug there could leave gaps in the trace (the owner's deciding reason) |
| **C. Store nothing; work it all out live** | Compute the bell on every view | ❌ No read/unread, no reviewed history, no record of emails sent; fails the weekly report |

---

## 10. Left to the builder

- Table names and shapes; how alerts store their running count and history.
- How system actions are recorded as the system in the Log, and proven unforgeable.
- How the sending step reaches Resend (a Supabase Edge Function, or `pg_net` from the database), and where its key lives, provided §6.4 and §7 hold.
- The bundling and reminder mechanics, provided §6.2's behaviour holds.
- Whether the badge number is the count for its colour or the total (§4.1).
- Exact thresholds (§5.1), proposed in the plan for the owner's go.
- The catalog's final words, in the phrasebook's plain style.
- Phone layout details, provided nothing wraps (§4.2).

## 11. Decided by the owner in the conversation (20 Dec 2026)
Three kinds; QNAP's and UniFi's lessons; email with the bell, not after; at once but bundled; the weekly report (alerts with reviewed, to-dos with resolved, FYIs); reviewed shared and read personal; feedback as a private to-do in three phases; the bell's door for apps from day one; tabs for the dropdown, with nothing wrapping; side by side for the full page; red = unreviewed alert, amber = to-do; to-dos can't be ignored; requests decidable from the bell; muting on a short leash; approach A, for the engagement trace.

## 12. My calls (for the owner to check)
- "You're never told about your own actions."
- Names kept out of emails.
- The weekly report sent even when quiet; Monday 8 am Pacific.
- Severities in the red family; amber only for to-dos.
- Read/unread not logged.
- A "cleared" email for Critical and Warning only.
- The to-do reminder after 3 days.
- Alert and to-do emails can't be switched off in this phase.
- Fixed thresholds, not learned ones.
- Resend; `pg_cron`.
- The app-version alert and the security-update alert deferred (they need new doors).
- After the builder check: two plans for phase 2 (two-step first); "own app" = the sender has access; admins = the `may_decide` set; the platform owner gets everything; an account's holder can't review or mute alerts about their own account; the no-deciders alert dropped.

---

## 13. Industry best-practice review (20 Dec 2026)

**Asked for by the owner:** *"I might design in a really niche direction… or fail to take into consideration things that other professionals have spent decades perfecting."* A fresh reviewer compared this design with PagerDuty, Prometheus Alertmanager, the Google SRE book, GitHub / Linear / Jira notifications, WCAG 2.1 and current email-sender rules.

**Verdict: sound, not niche.** Already standard: actionable alerts only, with a **runbook** (our "What it means / What to do"); deduplication; rate-based (spike) alerting; auto-resolve with a quiet window (**hysteresis**); acknowledge vs resolve (our Reviewed vs Cleared); time-limited silences (our Mute); fixed severity per type; grouped sending (our bundling, Alertmanager's `group_wait`); the quiet-week report as a **dead-man's switch** (Alertmanager's "Watchdog"); email as a pointer; per-person read, shared review; the **outbox pattern** (log "queued" before sending); SPF and DKIM; routine logs kept out of alerts.
Sources: https://sre.google/sre-book/monitoring-distributed-systems/ · https://support.pagerduty.com/docs/incidents · https://prometheus.io/docs/alerting/latest/configuration/ · https://www.w3.org/WAI/WCAG21/Understanding/status-messages · https://docs.github.com/en/subscriptions-and-notifications/concepts/about-notifications · https://aws.amazon.com/blogs/messaging-and-targeting/an-overview-of-bulk-sender-changes-at-yahoo-gmail/

### 13.1 Adopted into the first version (Boswell's calls; none changes an owner ruling)
- **Flap control.** If a cleared condition returns within about 2 hours, **reopen the same alert** rather than raising a new one; hold the "cleared" email until it has stayed clear for that cool-down. (Replaces "if the same condition starts again later, that's a new alert" for returns inside the cool-down.)
- **A rise in severity wipes Reviewed and any Mute, and rings again** (e.g. database Notice at 80% → Warning at 90%).
- **Alert re-sends while unreviewed:** Critical after 24 hours, Warning after 3 days (then at most weekly). Notice: weekly report only.
- **Email delivery failures surface.** Retry a few times; then raise an alert, "An email to an admin failed" (it never emails about itself; it shows in the bell and the weekly report). Bounces count as failures. **A unique key per email** (an idempotency key; Resend supports it) so a retry never sends twice. *Builder to confirm:* if sending uses `pg_net`, its responses are kept only briefly (reportedly about 6 hours), so a reconciling check is needed for the sent/failed record to have no gaps.
- **Accessibility (WCAG):** the bell button's accessible name says what's waiting ("Notifications: 2 unreviewed alerts"), because colour can't be the only signal (1.4.1); count changes are announced politely (`role="status"`, 4.1.3); the dropdown follows the standard ARIA tabs pattern (arrow keys between tabs, Esc closes, focus returns to the bell); severity **words** always show.
- **DMARC** joins SPF and DKIM in the owner's DNS step (a starter `p=none` record).
- **"Send test email"** on My account (or App settings for admins): proves the setup on the day it's configured. Logged.
- **A "why you get this" footer** on every email ("You're an admin of Palimpath"). The weekly report reads like a digest, so it's the first email preference offered later.
- **The badge number is the count for the colour shown** (closes §4.1's open question), so "red 2" matches "Alerts (2)".
- **Exception to "never about your own action":** security changes to *your own account* (two-step sign-in turned off, a sign-in method added or removed) are always confirmed to you, by bell and email, in case someone else is using your session.
- **Alerts about your own account** (the §3.3 rule): you can review one **after a fresh two-step check**, which proves it's really you. Mute stays impossible for the holder.
- **Retention in the bell's own tables:** read FYIs 6 months; cleared alerts 1 year; done to-dos 1 year; plus an **Archive** action on FYIs. **The Log keeps everything regardless.** Numbers go into the data inventory's "kept for" lines.

### 13.2 Later
- A "why you're seeing this" line on each item (GitHub-style).
- Planned-maintenance silences (a scheduled mute for upgrade nights).

### 13.3 Decided by the owner after the review
- **Notice = red text, no box** (§4.1).
- **An outside heartbeat comes into this phase.** Ostiarch's scheduled checks ping a free outside "still alive" service (for example healthchecks.io) every few minutes; if the pings stop, it emails the owner. It holds no names and no trace data, so it doesn't conflict with keeping the engagement trace in our own database. It closes the week-long gap in §8's keep-awake dependency. The full up/down watcher for the websites stays far off. By-hand step: the owner creates the free account and pastes its ping address into a setting (copy boxes in the plan).
- The rest of §13.1, accepted.
