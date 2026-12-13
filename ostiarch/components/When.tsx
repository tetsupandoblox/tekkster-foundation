"use client";
import { formatWhen } from "@/lib/when";

// A time in the viewer's own zone (0.8.1, F1): the browser's zone, never the server's. The server's first render may
// differ (it knows only its own zone); suppressHydrationWarning lets the browser's text win without a warning.
// The machine-readable instant stays in dateTime. zoneName adds the zone's short name ("13 Dec 2026, 14:05 PST").
export default function When({ iso, withTime = false, zoneName = false }: { iso: string; withTime?: boolean; zoneName?: boolean }) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return <time dateTime={iso} suppressHydrationWarning>{formatWhen(iso, zone, withTime, zoneName)}</time>;
}
