"use client";
import { useEffect, useRef, type MouseEvent } from "react";
import type { Card } from "@/lib/launchpad";
import type { Tone } from "@/lib/look";
import AppMark from "./AppMark";
import Door from "./Door";

// One doorway on the launch pad. With a safe address the whole card is one plain link, same tab.
// Without one its door stays shut, it says "No address yet", and it is not a link.
// A plain click also floods the screen with the door's light while the browser is already loading the app: the click is
// never held back, so the walk-through costs no time.
// The light and the word under the name are the person's own role there (myPlace).
export default function AppCard({ card, place: { tone, label } }: { card: Card; place: { tone: Tone; label: string } }) {
  const flood = useRef<HTMLSpanElement>(null);
  const playing = useRef<Animation | null>(null);
  // Coming back with the browser's Back button may restore this page as it was left: clear the light.
  useEffect(() => {
    const clear = () => playing.current?.cancel();
    addEventListener("pageshow", clear);
    return () => removeEventListener("pageshow", clear);
  }, []);
  const walkThrough = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const r = e.currentTarget.querySelector(".opening")!.getBoundingClientRect();
    const at = `${r.left + r.width / 2}px ${r.top + r.height / 2}px`;
    playing.current = flood.current!.animate([
      { opacity: 0, clipPath: `circle(40px at ${at})` },
      { opacity: 1, offset: 0.1 },
      { opacity: 1, clipPath: `circle(150vmax at ${at})`, offset: 0.4 },
      { opacity: 1, clipPath: `circle(150vmax at ${at})`, offset: 0.7 },
      { opacity: 0, clipPath: `circle(150vmax at ${at})` },
    ], { duration: 1600, easing: "ease-in-out" });
  };
  const body = (
    <>
      <Door tone={tone}><AppMark appId={card.id} /></Door>
      <h2>{card.name}</h2>
      <p className="myrole">{label}</p>
      {card.tagline && <p className="tagline">{card.tagline}</p>}
    </>
  );
  if (card.href) return <a className="appcard" href={card.href} onClick={walkThrough}>{body}<span ref={flood} className={`flood tone-${tone}`} aria-hidden="true" /></a>;
  return (
    <div className="appcard" aria-disabled="true">
      {body}
      <p className="noaddress">No address yet</p>
    </div>
  );
}
