import { OstiarchError, myAccount } from "@/lib/ostiarch";
import { safeLink } from "@/lib/links";
import LeaveForm from "./LeaveForm";

export const metadata = { title: "My account - Ostiarch" };

// An app's name as one clear launch link, drawn like a button ("Open Palimpath ↗"), when its address is a safe one
// (lib/links.ts, as on the App settings tab). Plain markup, same tab: this is the launch pad, the old Palimpath /apps page's job.
// No safe address: the name alone, as plain text.
const appLink = (address: string | null, name: string) => {
  const href = safeLink(address);
  return href ? <a href={href} className="open">Open {name} ↗</a> : name;
};

export default async function AccountPage() {
  let me;
  try { me = await myAccount(); }
  catch (e) { return <main><h1>My account</h1><p className="error">{e instanceof OstiarchError ? e.message : "Could not load your account."}</p></main>; }
  if (!me) return <main><h1>My account</h1><p>You are not on the guest list.</p></main>;
  return (
    <main>
      <h1>My account</h1>
      <p><strong>{me.name}</strong><br /><span className="muted">{me.email}</span></p>
      <h2 id="your-apps">Your apps</h2>
      {me.apps.length === 0 ? <p className="muted">None yet.</p> : (
        <table>
          <thead><tr><th>App</th><th>Your role</th></tr></thead>
          <tbody>{me.apps.map((a) => (
            <tr key={a.id}><td>{appLink(a.address, a.name)}</td><td>{a.role_label ?? "Platform owner"}</td></tr>
          ))}</tbody>
        </table>
      )}
      <h2>Leave</h2>
      <LeaveForm />
      <form action="/auth/signout" method="post"><button>Sign out</button></form>
    </main>
  );
}
