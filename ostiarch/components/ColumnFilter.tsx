"use client";
import { useRef } from "react";
import { NO_ROLE } from "@/lib/grid";
import type { Role } from "./PeopleGrid";

// An app column's filter: a small pop-up list of checkboxes (any number of roles, plus "No role").
// Nothing ticked means no filter. The pop-up is a native <details>, so it opens and closes from the keyboard too.
export default function ColumnFilter(props: { appName: string; roles: Role[]; chosen: string[]; onChange: (chosen: string[]) => void }) {
  const { appName, roles, chosen, onChange } = props;
  const box = useRef<HTMLDetailsElement>(null);
  const options = [...roles.map((r) => ({ value: r.role, label: r.label })), { value: NO_ROLE, label: "No role" }];
  const toggle = (v: string) => onChange(chosen.includes(v) ? chosen.filter((c) => c !== v) : [...chosen, v]);
  const summary = chosen.length === 0 ? "Any role" : chosen.length === 1 ? options.find((o) => o.value === chosen[0])?.label ?? "1 role" : `${chosen.length} roles`;
  return (
    <details ref={box} className="colfilter" onKeyDown={(e) => {
      if (e.key === "Escape" && box.current?.open) { box.current.open = false; box.current.querySelector("summary")?.focus(); }
    }}>
      <summary aria-label={`${appName}: filter by role (${summary})`}>{summary}</summary>
      <div className="colfilter-list" role="group" aria-label={`${appName}: roles to show`}>
        {options.map((o) => (
          <label key={o.value}><input type="checkbox" checked={chosen.includes(o.value)} onChange={() => toggle(o.value)} /> {o.label}</label>
        ))}
        {chosen.length > 0 && <button type="button" className="link" onClick={() => onChange([])}>Clear</button>}
      </div>
    </details>
  );
}
