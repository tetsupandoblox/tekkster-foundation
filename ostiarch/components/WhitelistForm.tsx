"use client";
import { useState, useTransition } from "react";
import { whitelist } from "@/app/actions";
import { rolesToGive } from "@/lib/grid";
import type { Role } from "./PeopleGrid";

// "+ Whitelist": email, name, app and role. The email is typed here and sent once; it is never kept in the page address.
// It is also how an Admin adds someone already on the guest list (final review C1): a first role by member ID is refused
// unless the caller can already see that person, so typing the email is the way in.
// The roles offered are the ones the viewer may give (lib/grid.ts, rolesToGive): in Ostiarch itself, roles with powers
// only for the platform owner. A convenience: the database checks every change.
export default function WhitelistForm(props: { apps: { id: string; name: string }[]; rolesByApp: Record<string, Role[]>; isPlatformOwner: boolean }) {
  const { apps, rolesByApp, isPlatformOwner } = props;
  const [open, setOpen] = useState(false);
  const [app, setApp] = useState(apps[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const roles = rolesToGive(rolesByApp[app] ?? [], app, isPlatformOwner);
  if (!open) return <button onClick={() => setOpen(true)}>+ Whitelist</button>;
  return (
    <form className="whitelist" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      start(async () => {
        const res = await whitelist(app, String(f.get("email") ?? ""), String(f.get("name") ?? ""), String(f.get("role") ?? ""));
        if (res.error) setError(res.error); else { setError(null); setOpen(false); }
      });
    }}>
      <p className="muted">Already a guest of another app? Type their email here: they get the role in this app, and nothing else changes.</p>
      <label>Email <input name="email" type="email" required autoComplete="off" /></label>
      <label>Name <input name="name" required autoComplete="off" /></label>
      <label>App <select value={app} onChange={(e) => setApp(e.target.value)}>
        {apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select></label>
      <label>Role <select name="role" key={app} required defaultValue="">
        <option value="" disabled>Choose a role…</option>
        {roles.map((r) => <option key={r.role} value={r.role}>{r.label}</option>)}
      </select></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="primary" disabled={pending}>{pending ? "Adding…" : "Add to guest list"}</button>
        <button type="button" onClick={() => setOpen(false)} disabled={pending}>Cancel</button>
      </div>
    </form>
  );
}
