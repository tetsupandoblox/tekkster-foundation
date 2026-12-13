// The People & Roles tab: the grid of people and their roles. Only for someone who manages an app (the door sends
// everyone else to Apps, at /).
// Everything shown is decided by the database for whoever is asking; this page only lays it out.
import { OstiarchError, appRoles, apps, grid, myAccount } from "@/lib/ostiarch";
import { toGridRows } from "@/lib/grid";
import type { RoleRanks } from "@/lib/grid";
import PeopleGrid, { type Role } from "@/components/PeopleGrid";

export const metadata = { title: "People & Roles - Ostiarch" };
export const dynamic = "force-dynamic";

export default async function PeoplePage() {
  try {
    // My account gives the signed-in person's own address: their own row's squares then offer only stepping down.
    const [raw, appList, me] = await Promise.all([grid(), apps(), myAccount().catch(() => null)]);
    const roleLists = await Promise.all(appList.map((a) => appRoles(a.id)));
    const rolesByApp: Record<string, Role[]> = {};
    const ranks: RoleRanks = {};
    appList.forEach((a, i) => {
      ranks[a.id] = Object.fromEntries(roleLists[i].map((r) => [r.role, r.rank]));
      const seen = new Set<string>();
      rolesByApp[a.id] = roleLists[i].flatMap((r) => (seen.has(r.role) ? [] : (seen.add(r.role), [{ role: r.role, label: r.label }])));
    });
    return (
      <main className="wide">
        <h1>People &amp; Roles</h1>
        <PeopleGrid rows={toGridRows(raw)} apps={appList.map((a) => ({ id: a.id, name: a.name }))} rolesByApp={rolesByApp} ranks={ranks} myEmail={me?.email ?? null} />
      </main>
    );
  } catch (e) {
    return <main><h1>People &amp; Roles</h1><p className="error">{e instanceof OstiarchError ? e.message : "Could not load the grid."}</p></main>;
  }
}
