"use client";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { setRole } from "@/app/actions";
import type { Role } from "./PeopleGrid";
import { squareChoices, squareTitle, type GridRow } from "@/lib/grid";

// One person's square in one app: pick a role, or remove it. The list leaves out App owner (that is handed over,
// never set here), and in Ostiarch itself, roles with powers unless the viewer is the platform owner. Your own square
// offers only lower roles and no Remove (lib/grid.ts, squareChoices). It is a convenience: the database checks every
// change and its own words are shown if it refuses.
export default function SquarePanel(props: {
  person: GridRow; appId: string; appName: string; roles: Role[]; ranks: Record<string, number>; mine: boolean; isPlatformOwner: boolean; onClose: () => void;
}) {
  const { person, appId, appName, roles, ranks, mine, isPlatformOwner, onClose } = props;
  const current = person.squares[appId];
  const [choice, setChoice] = useState(current?.role ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (role: string | null) => start(async () => {
    const res = await setRole(appId, person.memberId, role);
    if (res.error) setError(res.error); else onClose();
  });
  const titleId = useId();
  const panel = useRef<HTMLElement>(null);
  const first = useRef<HTMLSelectElement>(null);
  // Focus moves in when the panel opens (the role picker, the first control).
  useEffect(() => { first.current?.focus(); }, []);
  // Escape closes (unless a save is running); Tab stays inside the panel while it is open.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" && !pending) { e.stopPropagation(); onClose(); return; }
    if (e.key !== "Tab" || !panel.current) return;
    const items = [...panel.current.querySelectorAll<HTMLElement>("select, button")].filter((el) => !(el as HTMLButtonElement).disabled);
    if (items.length === 0) return;
    const [a, z] = [items[0], items[items.length - 1]];
    if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
    else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
  };
  const { offered, canRemove, note } = squareChoices(roles, current, mine, ranks, appId, isPlatformOwner);
  return (
    <aside ref={panel} className="glass panel" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <h2 id={titleId}>{person.name} in {appName}</h2>
      <p className="muted">{current ? squareTitle(current) : "No role yet."}</p>
      {note && <p>{note}</p>}
      <label>Role{" "}
        <select ref={first} value={choice} onChange={(e) => setChoice(e.target.value)} disabled={pending || offered.length === 0}>
          {!current && <option value="" disabled>Choose a role…</option>}
          {offered.map((r) => <option key={r.role} value={r.role}>{r.label}</option>)}
        </select>
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="primary" disabled={pending || !choice || choice === current?.role} onClick={() => run(choice)}>
          {pending ? "Saving…" : "Save"}
        </button>
        {current && canRemove && <button className="danger" disabled={pending} onClick={() => run(null)}>Remove</button>}
        <button onClick={onClose} disabled={pending}>Cancel</button>
      </div>
    </aside>
  );
}
