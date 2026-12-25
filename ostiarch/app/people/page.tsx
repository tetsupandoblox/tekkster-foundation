// The People & Roles tab: the grid of people and their roles. Only for someone who manages an app (the door sends
// everyone else to Apps, at /).
// Everything shown is decided by the database for whoever is asking; this page only lays it out.
// Above the grid, the Requests block (0.8.1): waiting requests for Admin the viewer could decide, only when there are any.
import { OstiarchError, appRoles, apps, grid, myAccount, requests } from "@/lib/ostiarch";
import { toGridRows } from "@/lib/grid";
import type { RoleRanks } from "@/lib/grid";
import PeopleGrid, { type Role } from "@/components/PeopleGrid";
import RequestsBlock from "@/components/RequestsBlock";

export const metadata = { title: "People & Roles - Ostiarch" };
export const dynamic = "force-dynamic";

export default async function PeoplePage() {
  try {
    // My account gives the signed-in person's own address: their own row's squares then offer only stepping down.
    // The requests are read alongside; if that read fails, the grid still shows, with a line saying so.
    const [raw, appList, me, waiting] = await Promise.all([grid(), apps(), myAccount().catch(() => null), requests().catch(() => null)]);
    const roleLists = await Promise.all(appList.map((a) => appRoles(a.id)));
    const rolesByApp: Record<string, Role[]> = {};
    const ranks: RoleRanks = {};
    appList.forEach((a, i) => {
      ranks[a.id] = Object.fromEntries(roleLists[i].map((r) => [r.role, r.rank]));
      const seen = new Set<string>();
      // powers: the role holds some capability other than use; in Ostiarch itself only the platform owner is offered those.
      const powers = new Set(roleLists[i].filter((r) => r.granted && r.capability !== "use").map((r) => r.role));
      rolesByApp[a.id] = roleLists[i].flatMap((r) => (seen.has(r.role) ? [] : (seen.add(r.role), [{ role: r.role, label: r.label, powers: powers.has(r.role) }])));
    });
    return (
      <main className="wide fit">
        <h1>People &amp; Roles</h1>
        {waiting === null ? <p className="error">Could not load the requests.</p> : <RequestsBlock rows={waiting} />}
        <PeopleGrid rows={toGridRows(raw)} apps={appList.map((a) => ({ id: a.id, name: a.name }))} rolesByApp={rolesByApp} ranks={ranks} myEmail={me?.email ?? null} isPlatformOwner={me?.is_platform_owner === true} />
      </main>
    );
  } catch (e) {
    return <main><h1>People &amp; Roles</h1><p className="error">{e instanceof OstiarchError ? e.message : "Could not load the grid."}</p></main>;
  }
}
