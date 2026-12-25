"use client";
import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from "react";

// A piece of glass that rests on the current item of a list and glides to the one under the mouse.
// Each edge has its own spring, the leading ones stiffer, so the glass stretches as it travels.
// In Chrome-type browsers its rim also bends the letters beneath (an SVG filter as a backdrop); elsewhere it is plain
// glass. It marks nothing by itself: the current item already says so (aria-current or aria-pressed), so it is hidden
// from screen readers, and it never takes a click. bend: the rim bends what is beneath. follow: in a row that scrolls
// sideways (the tabs on a phone), bring the current item into view.
// Someone who asked for less motion gets it moved at once.
const CURRENT = '[aria-current="page"], [aria-current="true"], [aria-pressed="true"]';
type Edges = [number, number, number, number]; // left, top, right, bottom

// The bending map: at each point of the rim, red says how far to look sideways and green how far up or down.
function rimMap(w: number, h: number, radius: number): string {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) return "";
  const img = ctx.createImageData(w, h);
  const r = Math.min(radius, w / 2, h / 2);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const px = i - w / 2 + 0.5, py = j - h / 2 + 0.5;
    const qx = Math.abs(px) - w / 2 + r, qy = Math.abs(py) - h / 2 + r;
    const ox = Math.max(qx, 0), oy = Math.max(qy, 0), len = Math.hypot(ox, oy);
    const inside = len + Math.min(Math.max(qx, qy), 0) - r;
    const k = Math.max(0, 1 + inside / 11) ** 2;
    const nx = len ? (ox / len) * Math.sign(px) : qx > qy ? Math.sign(px) : 0;
    const ny = len ? (oy / len) * Math.sign(py) : qx > qy ? 0 : Math.sign(py);
    img.data.set([128 - nx * k * 120, 128 - ny * k * 120, 128, 255], (j * w + i) * 4);
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL();
}

export default function Lens({ children, bend = false, follow = false }: { children: ReactNode; bend?: boolean; follow?: boolean }) {
  const id = `bend${useId().replace(/\W/g, "")}`;
  const box = useRef<HTMLDivElement>(null);
  const glass = useRef<HTMLSpanElement>(null);
  const map = useRef<SVGFEImageElement>(null);
  const bending = useRef<SVGFEDisplacementMapElement>(null);
  const move = useRef<{ to: (el: Element | null, jump?: boolean) => void } | null>(null);

  useLayoutEffect(() => {
    const el = glass.current!, wrap = box.current!;
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    let now: Edges | null = null, v: Edges = [0, 0, 0, 0], goal: Edges = [0, 0, 0, 0], lead = [true, true, true, true], run = 0, last = 0, mapped = "";
    const put = (e: Edges) => {
      const w = e[2] - e[0], h = e[3] - e[1];
      el.style.transform = `translate(${e[0]}px, ${e[1]}px)`;
      el.style.width = `${w}px`; el.style.height = `${h}px`;
      map.current?.setAttribute("width", String(w)); map.current?.setAttribute("height", String(h));
    };
    const step = (t: number) => {
      const dt = Math.min(0.02, (t - (last || t - 16)) / 1000);
      last = t;
      let moving = false;
      const e = now!;
      for (let i = 0; i < 4; i++) {
        const [k, c] = lead[i] ? [430, 30] : [170, 21];
        for (let n = 0; n < 2; n++) { v[i] += ((goal[i] - e[i]) * k - v[i] * c) * dt / 2; e[i] += v[i] * dt / 2; }
        if (Math.abs(v[i]) > 2 || Math.abs(goal[i] - e[i]) > 0.2) moving = true;
      }
      if (!moving) { now = [...goal]; v = [0, 0, 0, 0]; last = 0; run = 0; put(now); return; }
      put(e);
      run = requestAnimationFrame(step);
    };
    const to = (item: Element | null, jump = false) => {
      if (!(item instanceof HTMLElement) || item.offsetWidth === 0) { cancelAnimationFrame(run); run = 0; last = 0; el.hidden = true; now = null; return; }
      el.hidden = false;
      const w = wrap.getBoundingClientRect(), b = item.getBoundingClientRect();
      const next: Edges = [b.left - w.left, b.top - w.top, b.right - w.left, b.bottom - w.top];
      const size = `${Math.round(b.width)}x${Math.round(b.height)}`;
      if (bend && mapped === "" && CSS.supports("backdrop-filter", "url(#a)") && "chrome" in window) {
        map.current?.setAttribute("href", rimMap(Math.round(b.width), Math.round(b.height), 22));
        el.style.setProperty("backdrop-filter", `url(#${id}) brightness(1.12)`);
        mapped = size;
      }
      // A low row has its letters close to the rim: bend less there, or the rim would show a second copy of them.
      bending.current?.setAttribute("scale", String(Math.min(30, Math.max(8, b.height - 38))));
      lead = next.map((x, i) => (i > 1) === (x > goal[i]));
      goal = next;
      if (jump || still.matches || now === null) {
        cancelAnimationFrame(run); run = 0; last = 0;
        now = [...next]; v = [0, 0, 0, 0]; put(now);
      } else if (!run) run = requestAnimationFrame(step);
    };
    move.current = { to };
    const home = () => to(wrap.querySelector(CURRENT));
    const over = (e: PointerEvent) => { if (e.pointerType === "mouse" && e.target instanceof Element) { const i = e.target.closest("a, button"); if (i && wrap.contains(i)) to(i); } };
    const settle = new ResizeObserver(() => to(wrap.querySelector(CURRENT), true));
    settle.observe(wrap);
    wrap.addEventListener("pointerover", over);
    wrap.addEventListener("pointerleave", home);
    return () => { settle.disconnect(); wrap.removeEventListener("pointerover", over); wrap.removeEventListener("pointerleave", home); cancelAnimationFrame(run); };
  }, [bend, id]);

  // After every render the current item may be another one: glide to it.
  useEffect(() => {
    const item = box.current?.querySelector<HTMLElement>(CURRENT) ?? null;
    move.current?.to(item);
    const row = box.current?.parentElement;
    if (follow && item && row && row.scrollWidth > row.clientWidth) row.scrollLeft = item.offsetLeft - (row.clientWidth - item.offsetWidth) / 2;
  });

  return (
    <div ref={box} className="lensbox">
      {children}
      <span ref={glass} className="lens" aria-hidden="true" hidden />
      {bend && (
        <svg className="lensfilter" width="0" height="0" aria-hidden="true" focusable="false">
          <filter id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
            <feImage ref={map} x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="m" />
            <feDisplacementMap ref={bending} in="SourceGraphic" in2="m" scale="30" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </svg>
      )}
    </div>
  );
}
