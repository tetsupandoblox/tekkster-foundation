"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { squareTitle, viaAdminLabel, type GridRow, type RoleRanks } from "@/lib/grid";
import { toneFor } from "@/lib/look";
import type { AppCol } from "./PeopleGrid";
import Door from "./Door";
import Lens from "./Lens";

// One person at a time: the people on the left, and on the right every app as a doorway, open as far as their role.
// It shows the same rows as the table and changes nothing itself: a door opens the same panel a square does (onOpen).
export default function PeopleDoors(props: {
  rows: GridRow[]; apps: AppCol[]; ranks: RoleRanks; platformId: string; chosen: string | null;
  onChoose: (memberId: string) => void; onOpen: (memberId: string, appId: string, opener: HTMLElement) => void;
}) {
  const { rows, apps, ranks, platformId, chosen, onChoose, onOpen } = props;
  const [find, setFind] = useState("");
  const sorted = useMemo(() => [...rows].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })), [rows]);
  const needle = find.trim().toLowerCase();
  const listed = sorted.filter((r) => r.name.toLowerCase().includes(needle));
  // The first person stays the first person: someone new who sorts earlier must not take the stage unasked, and when the
  // chosen person is gone, nobody else steps in (their doors would look like the ones just clicked).
  const [first] = useState<string | null>(() => sorted[0]?.memberId ?? null);
  const wanted = chosen ?? first;
  const person = wanted ? rows.find((r) => r.memberId === wanted) : sorted[0];
  // Their doors went with them, and the keyboard's place too: put it in the search box, unless it is somewhere already.
  const search = useRef<HTMLInputElement>(null);
  const gone = !person;
  useEffect(() => { if (gone && document.activeElement === document.body) search.current?.focus(); }, [gone]);
  if (rows.length === 0) return <p className="muted">No one is on the guest list yet.</p>;
  const count = (r: GridRow) => { const n = apps.filter((a) => r.squares[a.id]).length; return n === 0 ? "No roles yet" : `${n} of ${apps.length} apps`; };
  return (
    <div className="hall">
      <section className="glass people-list" aria-label="People">
        <input ref={search} type="search" aria-label="Find a person" placeholder="Find a person" value={find} onChange={(e) => setFind(e.target.value)} />
        <div className="scroller">
          <Lens bend>
            {listed.map((r) => (
              <button key={r.memberId} type="button" className="item" aria-pressed={r.memberId === person?.memberId} onClick={() => onChoose(r.memberId)}>
                <span className="who">{r.name}</span><span className="muted">{count(r)}</span>
              </button>
            ))}
          </Lens>
          {listed.length === 0 && <p className="muted">No one by that name.</p>}
        </div>
      </section>
      {!person ? <section className="stage"><p className="muted" role="status">Choose a person from the list.</p></section> : (
      <section className="stage" aria-labelledby="chosen-person">
        <div className="row nameline">
          <h2 id="chosen-person" className="name">{person.name}</h2>
          {person.email && <p className="muted">{person.email}</p>}
        </div>
        <ul className="doors">
          {apps.map((a) => {
            const s = person.squares[a.id];
            const via = !s && a.id === platformId ? viaAdminLabel(person, apps, platformId) : null;
            return (
              <li key={a.id}>
                <button type="button" className="doorway" title={s ? squareTitle(s) : undefined}
                  aria-label={s ? `${person.name}, ${a.name}: ${squareTitle(s)}. Change it` : via ? `${person.name}, ${a.name}: no role of their own; ${via}, derived from their role there. Give a role` : `${person.name}, ${a.name}: no role. Give a role`}
                  onClick={(e) => onOpen(person.memberId, a.id, e.currentTarget)}>
                  <Door tone={toneFor(s?.role, s ? ranks[a.id]?.[s.role] : undefined)} />
                  <span className="appname">{a.name}</span>
                  <span className={s ? "rolename" : "rolename muted"}>{s ? s.label : via ? <span className="via">{via}</span> : "No role"}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
      )}
    </div>
  );
}
