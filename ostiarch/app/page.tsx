// The Apps tab: the launch pad, for every guest (0.8.0). One card per app the person is in (lib/launchpad.ts),
// with Ostiarch itself first for anyone who manages an app.
import { OstiarchError, apps, myAccount } from "@/lib/ostiarch";
import { launchCards } from "@/lib/launchpad";
import { toneFor } from "@/lib/look";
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
  // Each door's light is the person's own role there. The Ostiarch card shows only to someone who may come in.
  const roles = Object.fromEntries(me.apps.map((a) => [a.id, a.role]));
  return (
    <main className="wide">
      <h1>Apps</h1>
      {cards.length === 0 ? (
        <p className="muted">No apps yet. When someone adds you to an app, it will appear here.</p>
      ) : (
        <ul className="shelf">{cards.map((c) => <li key={c.id}><AppCard card={c} tone={toneFor(roles[c.id] ?? (c.id === "foundation" ? "member" : null))} /></li>)}</ul>
      )}
    </main>
  );
}
