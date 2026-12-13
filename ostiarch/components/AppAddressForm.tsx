"use client";
import { useState, useTransition } from "react";
import { setAppAddress } from "@/app/actions";

// An app's address, for the platform owner or that app's App owner (the App settings tab shows it to no one else; the database
// refuses anyone else regardless). One box and Save; an empty box clears the address. The database's words come back if it refuses.
export default function AppAddressForm({ appId, current }: { appId: string; current: string | null }) {
  const [value, setValue] = useState(current ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  return (
    <form className="row" onSubmit={(e) => {
      e.preventDefault();
      start(async () => {
        const res = await setAppAddress(appId, value);
        setError(res.error);
        setSaved(!res.error);
      });
    }}>
      <label>Address <input name="address" value={value} onChange={(e) => { setValue(e.target.value); setSaved(false); }}
        autoComplete="off" placeholder="https://…" size={36} maxLength={300} /></label>
      <button className="primary" disabled={pending}>{pending ? "Saving…" : "Save"}</button>
      {saved && <span className="muted" role="status">Saved.</span>}
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
