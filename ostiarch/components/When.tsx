"use client";
import { whenText } from "@/lib/when";
import { useKnownZone } from "./useViewerZone";

// A time in the viewer's own zone (0.8.1, F1), through the shared hooks in useViewerZone.ts: the zone is unknown on the
// server's render, then React renders again at once with the browser's zone, so the text really changes (fix round 1:
// merely silencing the hydration warning would leave the server's text in place under React 19).
// Until the zone is known (Task 6, owner's decision): with zoneName the time shows in UTC, labelled "UTC", which is true;
// without a label it shows a neutral placeholder, never a UTC day that may be the wrong day (lib/when.ts whenText).
// The machine-readable instant stays in dateTime throughout.
// zoneName adds the zone's short name ("13 Dec 2026, 14:05 PST").
export default function When({ iso, withTime = false, zoneName = false }: { iso: string; withTime?: boolean; zoneName?: boolean }) {
  const zone = useKnownZone();
  return <time dateTime={iso}>{whenText(iso, zone, withTime, zoneName)}</time>;
}
