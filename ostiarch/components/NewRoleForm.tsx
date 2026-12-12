"use client";
import { useState, useTransition } from "react";
import { newRole } from "@/app/actions";

// "+ New role": a key (lower case, digits, _), a label and a rank. The database checks all three and says why if it refuses.
export default function NewRoleForm({ appId }: { appId: string }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!open) return <button onClick={() => { setError(null); setOpen(true); }}>+ New role</button>;
  return (
    <form className="whitelist" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      start(async () => {
        const res = await newRole(appId, String(f.get("role") ?? ""), String(f.get("label") ?? ""), Number(f.get("rank")));
        if (res.error) setError(res.error); else { setError(null); setOpen(false); }
      });
    }}>
      <label>Role key <input name="role" required autoComplete="off" pattern="[a-z][a-z0-9_]*" title="lower case letters, digits and _" /></label>
      <label>Label <input name="label" required autoComplete="off" /></label>
      <label>Rank (higher = more power; Admin is 50, Member is 10) <input name="rank" type="number" required step={1} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="primary" disabled={pending}>{pending ? "Adding…" : "Add role"}</button>
        <button type="button" onClick={() => { setError(null); setOpen(false); }} disabled={pending}>Cancel</button>
      </div>
    </form>
  );
}
