"use client";
import { useEffect } from "react";
import { yourAppsTarget } from "@/lib/your-apps";

// Both apps' "⌂ Your apps" links still point at /account#your-apps, which meant the launch pad.
// The hash never reaches the server, so the move to Apps (/) happens here, in the browser. Draws nothing.
// The decision is lib/your-apps.ts (tested); app/account/page.tsx mounts this in every branch (your-apps.test.ts checks).
export default function YourAppsRedirect() {
  useEffect(() => {
    const target = yourAppsTarget(window.location.hash);
    if (target) window.location.replace(target);
  }, []);
  return null;
}
