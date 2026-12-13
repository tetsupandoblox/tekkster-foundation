"use client";
import { useEffect } from "react";

// Both apps' "⌂ Your apps" links still point at /account#your-apps, which meant the launch pad.
// The hash never reaches the server, so the move to Apps (/) happens here, in the browser. Draws nothing.
export default function YourAppsRedirect() {
  useEffect(() => {
    if (window.location.hash === "#your-apps") window.location.replace("/");
  }, []);
  return null;
}
