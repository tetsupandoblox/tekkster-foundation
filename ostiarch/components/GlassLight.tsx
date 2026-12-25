"use client";
import { useEffect } from "react";

// The bright spot on the rim of each glass panel follows the mouse (--x and --y, read by .glass in app/globals.css).
// It does nothing until the mouse moves, and at most once per frame. Draws nothing itself.
export default function GlassLight() {
  useEffect(() => {
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || frame || still.matches) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        // The big tables show no rim, so they are left alone. Measure everything first, then write.
        const panes = [...document.querySelectorAll<HTMLElement>(".glass:not(.gridwrap)")].map((g) => ({ g, r: g.getBoundingClientRect() }));
        for (const { g, r } of panes) {
          g.style.setProperty("--x", `${e.clientX - r.left}px`);
          g.style.setProperty("--y", `${e.clientY - r.top}px`);
        }
      });
    };
    addEventListener("pointermove", onMove, { passive: true });
    return () => { removeEventListener("pointermove", onMove); cancelAnimationFrame(frame); };
  }, []);
  return null;
}
