import { createServerSupabase } from "tekkster-foundation/supabase/server";
import { memberFor } from "tekkster-foundation/member";
import NavLinks from "./NavLinks";

// One header, with the four tabs. Only for someone on the guest list; everyone else sees just the name.
// A tab whose page is not built yet is shown but not a link, so nobody clicks into a dead end.
export default async function SiteHeader() {
  const supabase = await createServerSupabase();
  const { member } = await memberFor<{ id: string }>(supabase);
  return (
    <header className="site">
      <strong>Ostiarch</strong>
      {member && (
        <>
          <NavLinks />
          <form className="inline" action="/auth/signout" method="post">
            <button>Sign out</button>
          </form>
        </>
      )}
    </header>
  );
}
