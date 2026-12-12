"use client";
import { useState, useTransition } from "react";
import { whitelist } from "@/app/actions";
import type { Role } from "./PeopleGrid";

// "+ Whitelist": email, name, app and role. The email is typed here and sent once; it is never kept in the page address.
export default function WhitelistForm(props: { apps: { id: string; name: string }[]; rolesByApp: Record<string, Role[]> }) {
  const { apps, rolesByApp } = props;
  const [open, setOpen] = useState(false);
  const [app, setApp] = useState(apps[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const roles = (rolesByApp[app] ?? []).filter((r) => r.role !== "app_owner");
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
