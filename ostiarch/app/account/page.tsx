import Link from "next/link";
import { OstiarchError, myAccount } from "@/lib/ostiarch";
import { placeAction } from "@/lib/account";
import YourAppsRedirect from "@/components/YourAppsRedirect";
import LeaveForm from "./LeaveForm";

export const metadata = { title: "My account - Ostiarch" };

// Task 4 (0.8.0) fills this in with the "Step down to Member" button. Until then it draws nothing.
function StepDownSlot(_props: { appId: string; appName: string }) {
  return null;
}

// The last column of a row: what this person may do about their place in the app (lib/account.ts).
function PlaceActionCell({ id, name, role }: { id: string; name: string; role?: string | null }) {
  const action = placeAction(role);
  switch (action.kind) {
    case "step_down":
      return <StepDownSlot appId={id} appName={name} />;
    case "hand_over_first":
      return <>To step down, hand the app over first (<Link href={`/settings?app=${encodeURIComponent(id)}`}>App settings</Link>).</>;
    case "none":
      return null;
  }
}

export default async function AccountPage() {
  let me;
  try { me = await myAccount(); }
  catch (e) { return <main><YourAppsRedirect /><h1>My account</h1><p className="error">{e instanceof OstiarchError ? e.message : "Could not load your account."}</p></main>; }
  if (!me) return <main><YourAppsRedirect /><h1>My account</h1><p>You are not on the guest list.</p></main>;
  return (
    <main>
      <YourAppsRedirect />
      <h1>My account</h1>
      <p><strong>{me.name}</strong><br /><span className="muted">{me.email}</span></p>
      <h2>Your place in each app</h2>
      {me.apps.length === 0 ? <p className="muted">None yet.</p> : (
        <table>
          <thead><tr><th>App</th><th>Your role</th><th></th></tr></thead>
          <tbody>{me.apps.map((a) => (
            <tr key={a.id}><td>{a.name}</td><td>{a.role_label ?? "Platform owner"}</td><td><PlaceActionCell id={a.id} name={a.name} role={a.role} /></td></tr>
          ))}</tbody>
        </table>
      )}
      <h2>Leave</h2>
      <LeaveForm />
      <form action="/auth/signout" method="post"><button>Sign out</button></form>
    </main>
  );
}
