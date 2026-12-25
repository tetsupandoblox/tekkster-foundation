// The App settings tab: the apps you manage on the left, the chosen app's capability table on the right.
// Which app is chosen is the ?app= id in the address (an app id, never a person). The database decides what is shown.
import { OstiarchError, appRoles, apps, grid, myAccount } from "@/lib/ostiarch";
import { mayEditAddress, safeLink } from "@/lib/links";
import AppMark from "@/components/AppMark";
import Lens from "@/components/Lens";
import CapabilityTable from "@/components/CapabilityTable";
import NewRoleForm from "@/components/NewRoleForm";
import AddAppForm from "@/components/AddAppForm";
import AppAddressForm from "@/components/AppAddressForm";
import HandOverForm from "@/components/HandOverForm";
import { toGridRows } from "@/lib/grid";
import { handOverCandidates, mayHandOver } from "@/lib/handover";
import Link from "next/link";

export const metadata = { title: "App settings - Ostiarch" };
export const dynamic = "force-dynamic";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ app?: string }> }) {
  const { app: wanted } = await searchParams;
  try {
    // The platform-owner flag and the caller's own roles only decide whether "+ Add an app" and the address box are shown
    // (the database refuses anyone else anyway), so if they can't be read the page still loads, without them.
    const [list, me] = await Promise.all([apps(), myAccount().catch(() => null)]);
    const owner = me?.is_platform_owner === true;
    const chosen = list.find((a) => a.id === wanted) ?? list[0];
    const rows = chosen ? await appRoles(chosen.id) : [];
    const link = safeLink(chosen?.address);
    const myRole = chosen ? me?.apps.find((a) => a.id === chosen.id)?.role : undefined;
    const editAddress = !!chosen && mayEditAddress(owner, myRole);
    // The Hand over box (0.8.1): never for Ostiarch itself. The grid (who is in the app) is read only when the box shows.
    // If it can't be read, the rest of the page still loads, with a line in place of the box.
    const handOver = !!chosen && mayHandOver(owner, chosen.id, myRole);
    const people = handOver ? await grid().then(toGridRows, () => null) : [];
    const currentOwnerName = chosen ? people?.find((r) => r.squares[chosen.id]?.role === "app_owner")?.name ?? null : null;
    return (
      <main className="wide">
        <h1>App settings</h1>
        <div className="appsplit">
          <div className="glass applist-column">
            <nav aria-label="Apps" className="applist">
              <Lens bend>
              {list.map((a) => (
                <Link key={a.id} href={`/settings?app=${encodeURIComponent(a.id)}`} aria-current={chosen?.id === a.id ? "true" : undefined}><AppMark appId={a.id} />{a.name}</Link>
              ))}
              </Lens>
              {list.length === 0 && <p className="muted">No apps to manage.</p>}
            </nav>
            {owner && <AddAppForm />}
          </div>
          <section aria-label="Roles and capabilities">
            {chosen ? (
              <>
                <div className="row apphead">
                  <h2 className="name">{chosen.name}</h2>
                  <p>Address: {chosen.address ? (link ? <a href={link}>{chosen.address}</a> : <span>{chosen.address}</span>) : <span className="muted">none</span>}</p>
                  <p>App owner: {chosen.app_owner_name ?? <span className="muted">none</span>}</p>
                </div>
                {(editAddress || handOver) && (
                  <div className="row apptools">
                    {editAddress && <AppAddressForm key={`${chosen.id}:${chosen.address ?? ""}`} appId={chosen.id} current={chosen.address} />}
                    {handOver && (people ? <HandOverForm key={`${chosen.id}:${currentOwnerName ?? ""}`} appId={chosen.id} appName={chosen.name}
                      candidates={handOverCandidates(people, chosen.id)} currentOwnerName={currentOwnerName} callerIsOwner={myRole === "app_owner"} />
                      : <p className="error">Could not load who is in {chosen.name}, so Hand over is not shown.</p>)}
                  </div>
                )}
                <CapabilityTable key={chosen.id} appId={chosen.id} rows={rows} canEdit={chosen.may_manage_roles} isPlatformOwner={owner} />
                {chosen.may_manage_roles && <div className="toolbar"><NewRoleForm key={chosen.id} appId={chosen.id} /></div>}
              </>
            ) : <p className="muted">Nothing to show.</p>}
          </section>
        </div>
      </main>
    );
  } catch (e) {
    return <main><h1>App settings</h1><p className="error">{e instanceof OstiarchError ? e.message : "Could not load the apps."}</p></main>;
  }
}
