"use client";
import { useState, useTransition } from "react";
import { addApp } from "@/app/actions";

// "+ Add an app", shown to the platform owner only (the database refuses anyone else regardless).
export default function AddAppForm() {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!open) return <button onClick={() => { setError(null); setOpen(true); }}>+ Add an app</button>;
  return (
    <form className="whitelist" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      start(async () => {
        const res = await addApp(String(f.get("id") ?? ""), String(f.get("name") ?? ""), String(f.get("address") ?? ""));
        if (res.error) setError(res.error); else { setError(null); setOpen(false); }
      });
    }}>
      <p className="muted">This adds the app to Ostiarch, and you become its App owner. It does not create the app's database area: that is done separately, with <code>db:roles</code>.</p>
      <label>App id (lower case, digits, _) <input name="id" required autoComplete="off" pattern="[a-z][a-z0-9_]*" /></label>
      <label>Name <input name="name" required autoComplete="off" /></label>
      <label>Address (optional) <input name="address" type="url" autoComplete="off" /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="primary" disabled={pending}>{pending ? "Adding…" : "Add app"}</button>
        <button type="button" onClick={() => { setError(null); setOpen(false); }} disabled={pending}>Cancel</button>
      </div>
    </form>
  );
}
