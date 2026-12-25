"use client";
import { useMemo, useRef, useState } from "react";
import { isMe, squareTitle, viaAdminLabel, viewRows, type GridRow, type GridView, type RoleRanks } from "@/lib/grid";
import { toneFor } from "@/lib/look";
import ColumnFilter from "./ColumnFilter";
import Lens from "./Lens";
import PeopleDoors from "./PeopleDoors";
import SquarePanel from "./SquarePanel";
import WhitelistForm from "./WhitelistForm";

// powers: the role holds some capability other than use (lib/grid.ts, RoleChoice).
export type Role = { role: string; label: string; powers?: boolean };
export type AppCol = { id: string; name: string };
// The platform's own app: its hidden id stays "foundation" (shown as Ostiarch since foundation 0.7.1).
const PLATFORM_ID = "foundation";

// People down the side, apps across the top. Sort and filter state lives here, in the page only
// (nothing goes into the address bar or storage, so no name or email can leak that way).
// myEmail: the signed-in person's own address (from My account), so their own row's squares open in "step down only" mode.
// isPlatformOwner: whether they are the platform owner (also from My account): only they are offered roles with powers in Ostiarch.
export default function PeopleGrid(props: { rows: GridRow[]; apps: AppCol[]; rolesByApp: Record<string, Role[]>; ranks: RoleRanks; myEmail: string | null; isPlatformOwner: boolean }) {
  const { rows, apps, rolesByApp, ranks, myEmail, isPlatformOwner } = props;
  const [view, setView] = useState<GridView>({ sort: { column: "name", dir: "asc" }, filters: {} });
  // Two ways to look at the same people: one person's doors, or everyone in a table.
  const [show, setShow] = useState<"doors" | "table">("doors");
  const [chosen, setChosen] = useState<string | null>(null);
  const [picked, setPicked] = useState<{ memberId: string; appId: string } | null>(null);
  const shown = useMemo(() => viewRows(rows, view, ranks), [rows, view, ranks]);
  const setFilters = (f: Partial<GridView["filters"]>) => setView((v) => ({ ...v, filters: { ...v.filters, ...f } }));
  const sortBy = (column: string) => setView((v) => ({ ...v, sort: { column, dir: v.sort.column === column && v.sort.dir === "asc" ? "desc" : "asc" } }));
  const arrow = (c: string) => (view.sort.column === c ? (view.sort.dir === "asc" ? " ▲" : " ▼") : "");
  const ariaSort = (c: string) => (view.sort.column === c ? (view.sort.dir === "asc" ? "ascending" : "descending") : "none");

  // Person filter: one menu with the three choices; "name contains" has its own box.
  const personMode = view.filters.noRoles ? "none" : view.filters.hasRoleIn ? `in:${view.filters.hasRoleIn}` : "all";
  const onPersonMode = (v: string) => setFilters({ noRoles: v === "none" || undefined, hasRoleIn: v.startsWith("in:") ? v.slice(3) : undefined });

  // The square that opened the panel gets focus back when the panel closes.
  const opener = useRef<HTMLElement | null>(null);
  const closePanel = () => {
    setPicked(null);
    const el = opener.current;
    opener.current = null;
    if (el?.isConnected) requestAnimationFrame(() => el.focus());
  };

  const openPanel = (memberId: string, appId: string, from: HTMLElement) => { opener.current = from; setPicked({ memberId, appId }); };

  // Another person on the stage closes the panel: it must never be about somebody other than the person shown.
  const choose = (memberId: string) => { opener.current = null; setPicked(null); setChosen(memberId); };

  const panelPerson = picked && rows.find((r) => r.memberId === picked.memberId);
  const panelApp = picked && apps.find((a) => a.id === picked.appId);

  return (
    <>
      <div className="row toolbar">
        <WhitelistForm apps={apps} rolesByApp={rolesByApp} isPlatformOwner={isPlatformOwner} />
        <div className="glass switch" role="group" aria-label="How to show people">
          <Lens>
            <button type="button" aria-pressed={show === "doors"} onClick={() => setShow("doors")}>One person</button>
            <button type="button" aria-pressed={show === "table"} onClick={() => setShow("table")}>Everyone</button>
          </Lens>
        </div>
        <span className="muted" aria-live="polite">{show === "table" ? `${shown.length} of ${rows.length} people` : `${rows.length} ${rows.length === 1 ? "person" : "people"}`}</span>
      </div>
      {show === "doors" ? (
        <PeopleDoors rows={rows} apps={apps} ranks={ranks} platformId={PLATFORM_ID} chosen={chosen} onChoose={choose} onOpen={openPanel} />
      ) : (
      <div className="glass gridwrap">
        <table className="people">
          <thead>
            <tr>
              <th className="person" aria-sort={ariaSort("name")}><button className="link" onClick={() => sortBy("name")}>Person{arrow("name")}</button></th>
              {apps.map((a) => (
                <th key={a.id} aria-sort={ariaSort(a.id)}><button className="link" title={a.name} onClick={() => sortBy(a.id)}>{a.name}{arrow(a.id)}</button></th>
              ))}
              <th aria-sort={ariaSort("whitelisted")}><button className="link" onClick={() => sortBy("whitelisted")}>Whitelisted{arrow("whitelisted")}</button></th>
            </tr>
            <tr className="filters">
              <th className="person">
                <input aria-label="Person: name contains" placeholder="name contains…" value={view.filters.name ?? ""} onChange={(e) => setFilters({ name: e.target.value })} />
                <select aria-label="Person: roles" value={personMode} onChange={(e) => onPersonMode(e.target.value)}>
                  <option value="all">Everyone</option>
                  <option value="none">No roles yet</option>
                  {apps.map((a) => <option key={a.id} value={`in:${a.id}`}>Has a role in {a.name}</option>)}
                </select>
              </th>
              {apps.map((a) => (
                <th key={a.id}>
                  <ColumnFilter appName={a.name} roles={rolesByApp[a.id] ?? []} chosen={view.filters.byColumn?.[a.id] ?? []}
                    onChange={(chosen) => setFilters({ byColumn: { ...view.filters.byColumn, [a.id]: chosen } })} />
                </th>
              ))}
              <th>
                <label className="datefilter">on or after <input type="date" aria-label="Whitelisted on or after" value={view.filters.whitelistedFrom ?? ""}
                  onChange={(e) => setFilters({ whitelistedFrom: e.target.value || undefined })} /></label>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.memberId} className={Object.keys(r.squares).length === 0 ? "nosquares" : undefined}>
                <th scope="row" className="person">
                  {r.name}
                  {r.email && <><br /><span className="muted">{r.email}</span></>}
                </th>
                {apps.map((a) => {
                  const s = r.squares[a.id];
                  // In the platform's column only: "Member · via <App> <its role>", shown and never stored (lib/grid.ts viaAdminLabel).
                  // A label, not a square: the button still opens the normal panel, to give a real role.
                  const via = !s && a.id === PLATFORM_ID ? viaAdminLabel(r, apps, PLATFORM_ID) : null;
                  return (
                    <td key={a.id}>
                      <button className="square" title={s ? squareTitle(s) : via ? `${via} (shown, not a role of their own here)` : undefined}
                        aria-label={s ? `${r.name}, ${a.name}: ${squareTitle(s)}` : via ? `${r.name}, ${a.name}: no role of their own; ${via}, derived from their role there. Give a role`
                          : `${r.name}, ${a.name}: no role. Give a role`}
                        onClick={(e) => openPanel(r.memberId, a.id, e.currentTarget)}>
                        {s && <span className={`bar tone-${toneFor(s.role, ranks[a.id]?.[s.role])}`} aria-hidden="true" />}
                        {s ? s.label : via ? <span className="via">{via}<span className="sr-only"> (derived, not a role of their own)</span></span> : "·"}
                      </button>
                    </td>
                  );
                })}
                <td>{r.whitelistedAt.slice(0, 10)}</td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={apps.length + 2} className="muted">No one matches these filters.</td></tr>}
          </tbody>
        </table>
      </div>
      )}
      {panelPerson && panelApp && (
        <SquarePanel key={`${picked.memberId}:${picked.appId}`} person={panelPerson} appId={panelApp.id} appName={panelApp.name}
          roles={rolesByApp[panelApp.id] ?? []} ranks={ranks[panelApp.id] ?? {}} mine={isMe(panelPerson.email, myEmail)} isPlatformOwner={isPlatformOwner} onClose={closePanel} />
      )}
    </>
  );
}
