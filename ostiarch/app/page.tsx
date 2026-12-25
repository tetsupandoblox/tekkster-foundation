// The Apps tab: the launch pad, for every guest (0.8.0). One card per app the person is in (lib/launchpad.ts),
// with Ostiarch itself first for anyone who manages an app.
import { OstiarchError, apps, myAccount } from "@/lib/ostiarch";
import { launchCards } from "@/lib/launchpad";
import { myPlace } from "@/lib/look";
import AppCard from "@/components/AppCard";

export const metadata = { title: "Apps - Ostiarch" };
export const dynamic = "force-dynamic";

export default async function AppsPage() {
  let me;
  try { me = await myAccount(); }
  catch (e) { return <main><h1>Apps</h1><p className="error">{e instanceof OstiarchError ? e.message : "Could not load your apps."}</p></main>; }
  if (!me) return <main><h1>Apps</h1><p>You are not on the guest list.</p></main>;
  // As the header decides the manager tabs: any app this person manages. An error counts as none (no Ostiarch card).
  const managesAnApp = (await apps().catch(() => [])).length > 0;
  const cards = launchCards(me, managesAnApp);
  return (
    <main className="wide">
      <h1>Apps</h1>
      {cards.length === 0 ? (
        <p className="muted">No apps yet. When someone adds you to an app, it will appear here.</p>
      ) : (
        <ul className="shelf">{cards.map((c) => <li key={c.id}><AppCard card={c} place={myPlace(me, c.id)} /></li>)}</ul>
      )}
    </main>
  );
}
