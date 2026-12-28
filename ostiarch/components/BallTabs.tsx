"use client";
import { useEffect, useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { barPath, hop, REST } from "@/lib/ball";

// The bar of tabs (the owner's choice, 27 Dec 2026): its edge makes room for a small light over the current tab, and the
// two travel together to the next one (lib/ball.ts). It marks nothing by itself: the current tab already says so
// (aria-current, and stronger letters), so it is hidden from screen readers and never takes a click.
// Someone who asked for less motion gets it moved at once. Without JavaScript the bar is a plain pill (globals.css).
const CURRENT = '[aria-current="page"]';

export default function BallTabs({ children }: { children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  const edge = useRef<SVGPathElement>(null);
  const ball = useRef<HTMLSpanElement>(null);
  const trace = useRef<HTMLSpanElement>(null);
  const move = useRef<((tab: Element | null, jump?: boolean) => void) | null>(null);

  useLayoutEffect(() => {
    const el = row.current!, still = matchMedia("(prefers-reduced-motion: reduce)");
    let now: { x: number; lift: number } | null = null, goal = 0, run = 0;
    const put = (x: number, lift: number, squash: number) => {
      const top = parseFloat(getComputedStyle(el).paddingTop) || 0;
      // Half a line further in on every side (the path is moved by .6px in globals.css), so the row never cuts the line.
      edge.current!.setAttribute("d", barPath(el.offsetWidth - 1.2, el.offsetHeight - 0.6, top, x - 0.6));
      ball.current!.style.transform = `translate(${x}px, ${top + REST - lift}px) scale(${1 + squash}, ${1 - squash})`;
      now = { x, lift };
    };
    move.current = (tab, jump = false) => {
      const there = tab instanceof HTMLElement && tab.offsetWidth > 0;
      // A page that belongs to no tab: no ball, and an even edge.
      el.dataset.ball = there ? "on" : "off";
      if (!there) { cancelAnimationFrame(run); run = 0; now = null; return; }
      const x = tab.offsetLeft + tab.offsetWidth / 2;
      if (jump || still.matches || now === null) { cancelAnimationFrame(run); run = 0; goal = x; put(x, 0, 0); return; }
      if (x === goal) return;
      const start = now, from = performance.now();
      if (!run) {
        trace.current!.style.transform = ball.current!.style.transform;
        trace.current!.animate([{ opacity: 0.3 }, { opacity: 0.2, offset: 0.4 }, { opacity: 0 }], 1100);
      }
      goal = x;
      cancelAnimationFrame(run);
      const step = (t: number) => {
        const p = hop(start, goal, Math.max(0, t - from));
        put(p.x, p.lift, p.squash);
        run = p.done ? 0 : requestAnimationFrame(step);
      };
      run = requestAnimationFrame(step);
    };
    // Letters that arrive late, or a window that changes: put it right at once.
    const settle = new ResizeObserver(() => move.current!(el.querySelector(CURRENT), true));
    settle.observe(el);
    return () => { settle.disconnect(); cancelAnimationFrame(run); };
  }, []);

  // After every render the current tab may be another one: hop to it, and on a phone bring it into view.
  useEffect(() => {
    const tab = row.current!.querySelector<HTMLElement>(CURRENT), box = row.current!.parentElement;
    move.current?.(tab);
    if (tab && box && box.scrollWidth > box.clientWidth) box.scrollLeft = tab.offsetLeft - (box.clientWidth - tab.offsetWidth) / 2;
  });

  // It sets out at the click and doesn't wait for the page. A click that opens a new window leaves it where it is.
  const click = (e: MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const tab = (e.target as Element).closest("a");
    if (tab) move.current?.(tab);
  };

  return (
    <div ref={row} className="balltabs" onClick={click}>
      <svg aria-hidden="true" focusable="false"><path ref={edge} /></svg>
      {children}
      <span ref={trace} className="ball trace" aria-hidden="true" />
      <span ref={ball} className="ball" aria-hidden="true" />
    </div>
  );
}
