import { createServerSupabase } from "tekkster-foundation/supabase/server";
import { memberFor } from "tekkster-foundation/member";
import { apps, log, requests } from "@/lib/ostiarch";
import { toDecide } from "@/lib/requests";
import { visibleTabs } from "@/lib/tabs";
import AppMark from "./AppMark";
import NavLinks from "./NavLinks";

// One header. Only for someone on the guest list; everyone else sees just the name.
// The tabs follow what the person can do (lib/tabs.ts): a plain member sees only Apps and My account, and a manager's
// People & Roles tab counts the requests waiting on them.
// Each answer comes from the database for whoever is asking; an error hides that tab rather than show a dead end.
export default async function SiteHeader() {
  const supabase = await createServerSupabase();
  const { member } = await memberFor<{ id: string }>(supabase);
  let tabs = visibleTabs({ managesAnApp: false, readsALogLine: false });
  if (member) {
    const [managed, lines] = await Promise.all([apps().catch(() => []), log(1).catch(() => [])]);
    // The requests waiting on you (0.8.1) are asked for only by someone who manages an app; an error counts as none.
    const waiting = managed.length > 0 ? toDecide(await requests().catch(() => [])) : 0;
    tabs = visibleTabs({ managesAnApp: managed.length > 0, readsALogLine: lines.length > 0, requestsToDecide: waiting });
  }
  return (
    <header className="site">
      <strong><AppMark appId="foundation" />Ostiarch</strong>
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
