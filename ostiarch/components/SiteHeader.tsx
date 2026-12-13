import { createServerSupabase } from "tekkster-foundation/supabase/server";
import { memberFor } from "tekkster-foundation/member";
import { apps, log } from "@/lib/ostiarch";
import { visibleTabs } from "@/lib/tabs";
import NavLinks from "./NavLinks";

// One header. Only for someone on the guest list; everyone else sees just the name.
// The tabs follow what the person can do (lib/tabs.ts): a plain member sees only Your apps and My account (design §5.7).
// Each answer comes from the database for whoever is asking; an error hides that tab rather than show a dead end.
export default async function SiteHeader() {
  const supabase = await createServerSupabase();
  const { member } = await memberFor<{ id: string }>(supabase);
  let tabs = visibleTabs({ managesAnApp: false, readsALogLine: false });
  if (member) {
    const [managed, lines] = await Promise.all([apps().catch(() => []), log(1).catch(() => [])]);
    tabs = visibleTabs({ managesAnApp: managed.length > 0, readsALogLine: lines.length > 0 });
  }
  return (
    <header className="site">
      <strong>Ostiarch</strong>
      {member && (
        <>
          <NavLinks tabs={tabs} />
          <form className="inline" action="/auth/signout" method="post">
            <button>Sign out</button>
          </form>
        </>
      )}
    </header>
  );
}
