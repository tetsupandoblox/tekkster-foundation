"use client";
import { useSyncExternalStore } from "react";

// The viewer's own time zone, for every time on screen and for the Log's date filter (0.8.1): one hook, so the When
// column and the "on or after" filter can never disagree.
// The server can't know the viewer's zone, so it renders in UTC (the Log labels it "UTC", so the first paint is still
// true). React hydrates with that server value, then at once renders again with the browser's zone. A plain
// suppressHydrationWarning would not do it: React 19 keeps the server's text and never writes the browser's.
export const serverZone = () => "UTC";
export const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
// A zone does not change while a page is open, so there is nothing to listen to.
const subscribe = () => () => {};

export function useViewerZone(): string {
  return useSyncExternalStore(subscribe, browserZone, serverZone);
}

// The browser's zone, or null until it is known (the server's pass and hydration). <When> uses this, so an unlabelled
// time shows a placeholder rather than a UTC day first (lib/when.ts whenText; owner's decision, Task 6).
export const unknownZone = (): string | null => null;

export function useKnownZone(): string | null {
  return useSyncExternalStore(subscribe, browserZone, unknownZone);
}
