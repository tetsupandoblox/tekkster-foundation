"use client";
import { useMemo, useState } from "react";
import { squareTitle, viewRows, type GridRow, type GridView } from "@/lib/grid";
import SquarePanel from "./SquarePanel";
import WhitelistForm from "./WhitelistForm";

export type Role = { role: string; label: string };
export type AppCol = { id: string; name: string };

// People down the side, apps across the top. Sort and filter state lives here, in the page only
// (nothing goes into the address bar or storage, so no name or email can leak that way).
export default function PeopleGrid(props: { rows: GridRow[]; apps: AppCol[]; rolesByApp: Record<string, Role[]> }) {
  const { rows, apps, rolesByApp } = props;
  const [view, setView] = useState<GridView>({ sort: { column: "name", dir: "asc" }, filters: {} });
  const [picked, setPicked] = useState<{ memberId: string; appId: string } | null>(null);
  const shown = useMemo(() => viewRows(rows, view), [rows, view]);
  const setFilters = (f: Partial<GridView["filters"]>) => setView((v) => ({ ...v, filters: { ...v.filters, ...f } }));
  const sortBy = (column: string) => setView((v) => ({ ...v, sort: { column, dir: v.sort.column === column && v.sort.dir === "asc" ? "desc" : "asc" } }));
  const arrow = (c: string) => (view.sort.column === c ? (view.sort.dir === "asc" ? " ▲" : " ▼") : "");
  const ariaSort = (c: string) => (view.sort.column === c ? (view.sort.dir === "asc" ? "ascending" : "descending") : "none");

  // Person filter: one menu with the three choices; "name contains" has its own box.
  const personMode = view.filters.noRoles ? "none" : view.filters.hasRoleIn ? `in:${view.filters.hasRoleIn}` : "all";
  const onPersonMode = (v: string) => setFilters({ noRoles: v === "none" || undefined, hasRoleIn: v.startsWith("in:") ? v.slice(3) : undefined });

  const panelPerson = picked && rows.find((r) => r.memberId === picked.memberId);
  const panelApp = picked && apps.find((a) => a.id === picked.appId);

  return (
    <>
      <div className="row toolbar">
        <WhitelistForm apps={apps} rolesByApp={rolesByApp} />
        <span className="muted" aria-live="polite">{shown.length} of {rows.length} people</span>
      </div>
      <div className="gridwrap">
        <table className="people">
          <thead>
            <tr>
              <th className="person" aria-sort={ariaSort("name")}><button className="link" onClick={() => sortBy("name")}>Person{arrow("name")}</button></th>
              {apps.map((a) => (
                <th key={a.id} aria-sort={ariaSort(a.id)}><button className="link" onClick={() => sortBy(a.id)}>{a.name}{arrow(a.id)}</button></th>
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
                  <select aria-label={`${a.name}: role`} value={view.filters.byColumn?.[a.id]?.[0] ?? ""}
                    onChange={(e) => setFilters({ byColumn: { ...view.filters.byColumn, [a.id]: e.target.value ? [e.target.value] : [] } })}>
                    <option value="">Any role</option>
                    {(rolesByApp[a.id] ?? []).map((r) => <option key={r.role} value={r.role}>{r.label}</option>)}
                  </select>
                </th>
              ))}
              <th />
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
                  return (
                    <td key={a.id}>
                      <button className="square" title={s ? squareTitle(s) : undefined}
                        aria-label={s ? `${r.name}, ${a.name}: ${squareTitle(s)}` : `${r.name}, ${a.name}: no role. Give a role`}
                        onClick={() => setPicked({ memberId: r.memberId, appId: a.id })}>
                        {s ? s.label : "·"}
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
      {panelPerson && panelApp && (
        <SquarePanel key={`${picked.memberId}:${picked.appId}`} person={panelPerson} appId={panelApp.id} appName={panelApp.name}
          roles={rolesByApp[panelApp.id] ?? []} onClose={() => setPicked(null)} />
      )}
    </>
  );
}
