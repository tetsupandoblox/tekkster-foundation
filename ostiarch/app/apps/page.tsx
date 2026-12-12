// The Apps tab: the apps you manage on the left, the chosen app's capability table on the right.
// Which app is chosen is the ?app= id in the address (an app id, never a person). The database decides what is shown.
import { OstiarchError, appRoles, apps, logCheck } from "@/lib/ostiarch";
import CapabilityTable from "@/components/CapabilityTable";
import NewRoleForm from "@/components/NewRoleForm";
import AddAppForm from "@/components/AddAppForm";
import Link from "next/link";

export const metadata = { title: "Apps - Ostiarch" };
export const dynamic = "force-dynamic";

export default async function AppsPage({ searchParams }: { searchParams: Promise<{ app?: string }> }) {
  const { app: wanted } = await searchParams;
  try {
    const [list, owner] = await Promise.all([apps(), logCheck()]);
    const chosen = list.find((a) => a.id === wanted) ?? list[0];
    const rows = chosen ? await appRoles(chosen.id) : [];
    return (
      <main className="wide">
        <h1>Apps</h1>
        <div className="appsplit">
          <nav aria-label="Apps" className="applist">
            {list.map((a) => (
              <Link key={a.id} href={`/apps?app=${encodeURIComponent(a.id)}`} aria-current={chosen?.id === a.id ? "true" : undefined}>{a.name}</Link>
            ))}
            {list.length === 0 && <p className="muted">No apps to manage.</p>}
            {owner && <AddAppForm />}
          </nav>
          <section aria-label="Roles and capabilities">
            {chosen ? (
              <>
                <h2>{chosen.name}</h2>
                <p>
                  Address: {chosen.address ? <a href={chosen.address}>{chosen.address}</a> : <span className="muted">none</span>}<br />
                  App owner: {chosen.app_owner_name ?? <span className="muted">none</span>}
                </p>
                <CapabilityTable key={chosen.id} appId={chosen.id} rows={rows} canEdit={chosen.may_manage_roles} />
                {chosen.may_manage_roles && <div className="toolbar"><NewRoleForm key={chosen.id} appId={chosen.id} /></div>}
              </>
            ) : <p className="muted">Nothing to show.</p>}
          </section>
        </div>
      </main>
    );
  } catch (e) {
    return <main><h1>Apps</h1><p className="error">{e instanceof OstiarchError ? e.message : "Could not load the apps."}</p></main>;
  }
}
