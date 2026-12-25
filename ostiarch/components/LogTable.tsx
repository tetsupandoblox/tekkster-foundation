"use client";
import { useMemo, useState } from "react";
import { viewLog, type LogColumn, type LogLine, type LogView } from "@/lib/log";
import When from "./When";
import { useViewerZone } from "./useViewerZone";

const COLS: { id: LogColumn; label: string }[] = [
  { id: "at", label: "When" }, { id: "who", label: "Who did it" }, { id: "what", label: "What" }, { id: "person", label: "Person" }, { id: "app", label: "App" },
];

// Sort and filter state lives in the page only: nothing goes into the address or storage.
// "When" is shown in the viewer's own zone, its short name included (<When>); sorting uses the ISO time, and the
// "on or after" filter compares the day in that same zone.
export default function LogTable({ lines }: { lines: LogLine[] }) {
  const [view, setView] = useState<LogView>({ sort: { column: "at", dir: "desc" }, filters: {} });
  // The date filter compares the day in the viewer's own zone, from the same hook as the When column, so they agree.
  const zone = useViewerZone();
  const shown = useMemo(() => viewLog(lines, view, zone), [lines, view, zone]);
  const sortBy = (column: LogColumn) => setView((v) => ({ ...v, sort: { column, dir: v.sort.column === column && v.sort.dir === "asc" ? "desc" : "asc" } }));
  const arrow = (c: LogColumn) => (view.sort.column === c ? (view.sort.dir === "asc" ? " ▲" : " ▼") : "");
  const ariaSort = (c: LogColumn) => (view.sort.column === c ? (view.sort.dir === "asc" ? "ascending" : "descending") : "none");
  return (
    <>
      <p className="muted" aria-live="polite">{shown.length} of {lines.length} lines</p>
      <div className="glass gridwrap">
        <table className="people">
          <thead>
            <tr>{COLS.map((c) => <th key={c.id} aria-sort={ariaSort(c.id)}><button className="link" onClick={() => sortBy(c.id)}>{c.label}{arrow(c.id)}</button></th>)}</tr>
            <tr className="filters">
              {COLS.map((c) => (
                <th key={c.id}>
                  {c.id === "at" ? (
                    <label className="datefilter">on or after <input type="date" aria-label="When: on or after" value={view.from ?? ""} onChange={(e) => setView((v) => ({ ...v, from: e.target.value || undefined }))} /></label>
                  ) : (
                    <input aria-label={`${c.label}: contains`} placeholder="contains…" value={view.filters[c.id] ?? ""}
                      onChange={(e) => setView((v) => ({ ...v, filters: { ...v.filters, [c.id]: e.target.value } }))} />
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((l) => (
              <tr key={l.id}>
                <td><When iso={l.at} withTime zoneName /></td><td>{l.who}</td><td>{l.what}</td><td>{l.person}</td><td>{l.app}</td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={5} className="muted">No lines match.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
