"use client";
import { formatWhen } from "@/lib/when";
import { useViewerZone } from "./useViewerZone";

// A time in the viewer's own zone (0.8.1, F1), through the shared useViewerZone hook: the server's render is in UTC,
// then React renders again at once in the browser's zone, so the text really changes (fix round 1: merely silencing the
// hydration warning would leave the server's text in place under React 19). The machine-readable instant stays in dateTime.
// zoneName adds the zone's short name ("13 Dec 2026, 14:05 PST"; "... UTC" in the server's render).
export default function When({ iso, withTime = false, zoneName = false }: { iso: string; withTime?: boolean; zoneName?: boolean }) {
  const zone = useViewerZone();
  return <time dateTime={iso}>{formatWhen(iso, zone, withTime, zoneName)}</time>;
}
