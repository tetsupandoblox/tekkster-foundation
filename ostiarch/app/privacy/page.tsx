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
      <p>Every change to the guest list or to a role is written to a log: who did it, what, to whom, and when. The log chains each line to the one before, so a line cannot be quietly altered. When a line has an email entry, the database removes it from what you see unless you are allowed to see that person&apos;s email (the same people as above). If you leave, your name in the log becomes &quot;Former guest&quot;.</p>
      <h2>Keys</h2>
      <p>Ostiarch holds no secret keys and no database address. It acts only as the person signed in, and the database decides what that person may do.</p>
      <h2>Leaving</h2>
      <p>On My account you can delete your account. It takes you off the guest list and removes your roles. An App owner has to hand the app to someone else first.</p>
    </main>
  );
}
