# The scratch database — a copy-paste phrasebook

**What it is:** a second, free Supabase project called `tekkster-scratch`. It's a test bench. The foundation's own tests run there, and so do rehearsals of big database changes, before anything touches the live database.

**Golden rule:** it only ever holds **made-up** test data. Never copy real guests into it.

**Commands that start with `!`** are typed into the Claude Code chat box, `!` included. The `!` runs the rest of the line on your Mac, and its result lands in the conversation.

## Create it (once, about 5 minutes)

**1. Make the project.**
Supabase dashboard → **New project** → name `tekkster-scratch` → **Free** plan → the same region as the live project (it's shown on the live project's dashboard) → click **Generate a password**, and save that password in your password manager.
*What this does:* creates an empty database, with nobody's data in it.

**2. Copy its address.**
In the new project: **Connect** (top bar) → **Session pooler** → copy the connection string. Replace `[YOUR-PASSWORD]` with the password from step 1, **square brackets included**. The brackets only mark the spot.
*Right:* `postgres.abcd…:MyPassw0rd@aws-…` · *Wrong:* `postgres.abcd…:[MyPassw0rd]@aws-…`
*What this does:* gives you the one line that lets scripts on your Mac reach the scratch database.

**3. Save the address on your Mac, and only there.**

```
! touch ~/tetsuapps/tekkster-foundation/.env.local && open -a TextEdit ~/tetsuapps/tekkster-foundation/.env.local
```

In TextEdit, type `SCRATCH_DATABASE_URL=` and paste the address straight after it, all on one line. Press ⌘S, then close. If TextEdit offers to add `.txt`, decline: the name must stay exactly `.env.local`.
*What this does:* keeps the address in a file git never uploads. The name is different from the live database's on purpose, so no command can mix them up.

**4. Check it.**

```
! cd ~/tetsuapps/tekkster-foundation && npm run scratch:ping
```

*Expected:* `✅ scratch database reached: Postgres …, 0 tables in public`.

*If it says something else:*
- `SCRATCH_DATABASE_URL is empty` → the file wasn't saved. Go back to TextEdit and press ⌘S.
- `password authentication failed` → the password in the address is wrong. Check for leftover brackets first. Otherwise reset the database password in the dashboard (Project Settings → Database), and paste that exact password into the file.

## Good to know

- **It naps.** A free project pauses after about a week without use. Wake it with Supabase dashboard → `tekkster-scratch` → **Restore**. The keep-awake ping is deliberately *not* pointed at it.
- **It refuses the live database.** If the address ever points at the live project, `scratch:ping` stops with *"this looks like the LIVE database"*.
- **Its address is a password.** Treat `.env.local` like any password: never share it, and never paste it into a chat.
