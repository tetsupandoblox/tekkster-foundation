"use client";
import { useEffect } from "react";

// The bright spot on the rim of each glass panel follows the mouse (--x and --y, read by .glass in app/globals.css).
// It does nothing until the mouse moves, and at most once per frame. Draws nothing itself.
export default function GlassLight() {
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        for (const g of document.querySelectorAll<HTMLElement>(".glass")) {
          const r = g.getBoundingClientRect();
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
