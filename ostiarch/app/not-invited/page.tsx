import { createServerSupabase } from "tekkster-foundation/supabase/server";
import { memberFor } from "tekkster-foundation/member";

// A signed-in person who is not on the guest list (or was removed mid-session). They can only sign out.
export default async function NotInvitedPage() {
  const { email } = await memberFor<{ id: string }>(await createServerSupabase());
  return (
    <main>
      <h1>Not on the guest list</h1>
      <p>This Google account isn&apos;t on the guest list. Ask the person who invited you to add the exact Google address you signed in with.</p>
      {email && <p>You signed in as <strong>{email}</strong>.</p>}
      <form action="/auth/signout" method="post">
        <button>Sign out / try another account</button>
      </form>
    </main>
  );
}
