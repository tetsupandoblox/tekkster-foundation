export const metadata = { title: "Privacy - Ostiarch" };

// Public page. Keep it ACCURATE: update it whenever what Ostiarch shows or keeps changes.
export default function PrivacyPage() {
  return (
    <main>
      <h1>Privacy, in plain English</h1>
      <p><strong>The short version:</strong> Ostiarch is the guest list and roles for the apps on this site. It shows each person only what they need.</p>
      <h2>Who sees what</h2>
      <ul>
        <li><strong>Your email</strong> is seen by you, and by the people who manage you: the platform owner, and an Admin of any app you have a role in. Everyone else sees your name.</li>
        <li><strong>Your name and roles</strong> are seen by the people who manage the apps you use.</li>
      </ul>
      <h2>The log</h2>
      <p>Every change to the guest list or to a role is written to a log: who did it, what, to whom, and when. The log chains each line to the one before, so a line cannot be quietly altered. When a line has an email entry, the database removes it from what you see unless you are allowed to see that person&apos;s email (the same people as above).</p>
      <h2>Keys</h2>
      <p>Ostiarch holds no key to the database&apos;s data, and no database address. In everything you see and do here, it acts only as the person signed in, and the database decides what that person may do.</p>
      {/* SUNSET(supabase-paid): this paragraph goes with the daily keep-awake job (docs/sunset-register.md). */}
      <p>It does hold one password. The company that hosts this site uses it once a day to wake the database, so the database doesn&apos;t go to sleep. That password opens nothing else.</p>
      <h2>Leaving</h2>
      <p>On My account you can leave the guest list. It takes you off the guest list and removes your roles. An App owner has to hand the app to someone else first.</p>
      <p>If you leave, you lose access, but your name stays in the history of changes you were part of. It is shown as your name followed by &quot;(left)&quot;. Your email is not kept, and nobody else is shown it.</p>
    </main>
  );
}
