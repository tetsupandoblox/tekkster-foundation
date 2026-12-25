"use client";
import { useState, useTransition } from "react";
import { setCapability } from "@/app/actions";
import { mayTickOn } from "@/lib/grid";
import { toneFor } from "@/lib/look";
import type { AppRoleRow } from "@/lib/ostiarch-core";

// Capabilities down, roles across; a tick means granted. Editable only when the database says this person may manage roles
// (hiding the boxes is a convenience: the database refuses anyway and its words are shown). The App owner column never changes.
// In Ostiarch itself only the platform owner ticks a box on (lib/grid.ts, mayTickOn); anyone else may only untick.
export default function CapabilityTable(props: { appId: string; rows: AppRoleRow[]; canEdit: boolean; isPlatformOwner: boolean }) {
  const { appId, rows, canEdit, isPlatformOwner } = props;
  const tickOn = mayTickOn(appId, isPlatformOwner);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const roles: { role: string; label: string; rank: number }[] = [];
  const caps: { capability: string; label: string }[] = [];
  const granted = new Set<string>();
  for (const r of rows) {
    if (!roles.some((x) => x.role === r.role)) roles.push({ role: r.role, label: r.label, rank: r.rank });
    if (!caps.some((x) => x.capability === r.capability)) caps.push({ capability: r.capability, label: r.capability_label });
    if (r.granted) granted.add(`${r.role}:${r.capability}`);
  }
  const toggle = (role: string, capability: string, on: boolean) =>
    start(async () => {
      const res = await setCapability(appId, role, capability, on);
      setError(res.error);
    });
  return (
    <>
      <div className="glass capsbox"><table className="caps">
        <caption className="muted">{canEdit ? (tickOn ? "Tick a box to give that role the capability. The App owner always holds every capability." : "In Ostiarch, only the platform owner ticks a box on. You can untick one to take that capability away. The App owner always holds every capability.") : "You can see these, but only someone who may manage roles in this app changes them (out of the box, the App owner)."}</caption>
        <thead>
          <tr><th scope="col">Capability</th>{roles.map((r) => <th key={r.role} scope="col">{r.label}</th>)}</tr>
        </thead>
        <tbody>
          {caps.map((c) => (
            <tr key={c.capability}>
              <th scope="row">{c.label}<br /><span className="muted">{c.capability}</span></th>
              {roles.map((r) => {
                const on = granted.has(`${r.role}:${c.capability}`);
                const fixed = r.role === "app_owner";
                return (
                  <td key={r.role} className={`tick tone-${toneFor(r.role, r.rank)}`}>
                    {canEdit && !fixed && (on || tickOn) ? (
                      <input type="checkbox" checked={on} disabled={pending} aria-label={`${r.label}: ${c.label}`} onChange={(e) => toggle(r.role, c.capability, e.target.checked)} />
                    ) : (
                      <span role="img" className={on ? "fixed on" : "fixed"} aria-label={`${r.label}: ${c.label}: ${on ? "granted" : "not granted"}`}></span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table></div>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
