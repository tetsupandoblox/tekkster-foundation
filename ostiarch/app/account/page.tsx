import Link from "next/link";
import { OstiarchError, myAccount, type MyAccount } from "@/lib/ostiarch";
import { HAND_OVER_FIRST, placeActions, requestStatusWords, type PlaceAction } from "@/lib/account";
import StepDownForm from "@/components/StepDownForm";
import LeaveAppForm from "@/components/LeaveAppForm";
import RequestAdminForm from "@/components/RequestAdminForm";
import CancelRequestForm from "@/components/CancelRequestForm";
import AppMark from "@/components/AppMark";
import { toneFor } from "@/lib/look";
import When from "@/components/When";
import YourAppsRedirect from "@/components/YourAppsRedirect";
import LeaveForm from "./LeaveForm";

export const metadata = { title: "My account - Ostiarch" };

// One action in a row's last column (lib/account.ts placeActions says which, in order).
function PlaceActionView({ action, app }: { action: PlaceAction; app: MyAccount["apps"][number] }) {
  switch (action.kind) {
    case "step_down":
      return <StepDownForm appId={app.id} appName={app.name} />;
    case "leave_app":
      return <LeaveAppForm appId={app.id} appName={app.name} />;
    case "hand_over_first": {
      // The one sentence (HAND_OVER_FIRST), with its "App settings" as the link to that app's settings.
      const [before, after] = HAND_OVER_FIRST.split("App settings");
      return <span>{before}<Link href={action.href}>App settings</Link>{after}</span>;
    }
    case "platform_owner_row":
      return <>{action.text}</>;
    case "request_admin":
      return <RequestAdminForm appId={app.id} />;
    case "request_status":
      // The status line's words (lib/account.ts requestStatusWords), each time drawn by <When> in the viewer's zone.
      return (
        <>
          <span>{requestStatusWords(action.request).map((w, i) => (typeof w === "string" ? w : <When key={i} iso={w.iso} withTime={w.withTime} />))}</span>
          {action.request.status === "waiting" && <CancelRequestForm appId={app.id} requestId={action.request.id} />}
        </>
      );
  }
}

// The last column of a row: what this person may do about their place in the app.
function PlaceActionsCell({ app, isPlatformOwner, now }: { app: MyAccount["apps"][number]; isPlatformOwner: boolean; now: Date }) {
  const actions = placeActions(app, isPlatformOwner, now);
  if (actions.length === 0) return null;
  return <div className="row">{actions.map((a) => <PlaceActionView key={a.kind} action={a} app={app} />)}</div>;
}

export default async function AccountPage() {
  let me;
  try { me = await myAccount(); }
  catch (e) { return <main><YourAppsRedirect /><h1>My account</h1><p className="error">{e instanceof OstiarchError ? e.message : "Could not load your account."}</p></main>; }
  if (!me) return <main><YourAppsRedirect /><h1>My account</h1><p>You are not on the guest list.</p></main>;
  const now = new Date();
  return (
    <main>
      <YourAppsRedirect />
      <h1>My account</h1>
      <p className="me"><strong>{me.name}</strong><br /><span className="muted">{me.email}</span></p>
      <h2>Your place in each app</h2>
      {me.apps.length === 0 ? <p className="muted">You&apos;re not in any app now.</p> : (
        <div className="glass places"><table>
          <thead><tr><th>App</th><th>Your role</th><th></th></tr></thead>
          <tbody>{me.apps.map((a) => (
            <tr key={a.id}><td><span className="withmark"><AppMark appId={a.id} />{a.name}</span></td><td><span className={`bar tone-${toneFor(a.role)}`} aria-hidden="true" />{a.role_label ?? "Platform owner"}</td><td><PlaceActionsCell app={a} isPlatformOwner={me.is_platform_owner} now={now} /></td></tr>
          ))}</tbody>
        </table></div>
      )}
      <h2>Leave</h2>
      <LeaveForm />
      <form action="/auth/signout" method="post"><button>Sign out</button></form>
    </main>
  );
}
