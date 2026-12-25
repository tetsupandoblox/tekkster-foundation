import { useId } from "react";
import { shapeFor } from "@/lib/launchpad";
import AppShape from "./AppShape";

// An app's mark. FIRST SKETCHES (24 Dec 2026): each app gets a designed logo later, and only this file changes then.
// Ostiarch: two doors parting. Palimpath: a path, with older paths showing through. Palingaea: a supercontinent cracking.
// Any other app keeps its plain shape. Decoration only: the app's name is always written beside it.
export default function AppMark({ appId }: { appId: string }) {
  const cut = `cut${useId().replace(/\W/g, "")}`;
  const drawn = appId === "foundation" ? (
    <path d="M9 7 33 18v44L9 73zM71 7 47 18v44l24 11z" fill="currentColor" />
  ) : appId === "palimpath" ? (
    <>
      <g fill="none" stroke="currentColor" strokeWidth="7" strokeLinecap="round">
        <path d="M10 60C10 32 46 46 46 12" opacity=".28" /><path d="M22 66C22 38 58 52 58 18" opacity=".55" /><path d="M34 72C34 44 70 58 70 26" />
      </g>
      <circle cx="70" cy="11" r="6" fill="currentColor" />
    </>
  ) : appId === "palingaea" ? (
    <>
      <defs><mask id={cut}><rect width="80" height="80" fill="#fff" /><path d="M10 46c12-8 18 2 32-6M34 40c4 10-2 16 4 32" fill="none" stroke="#000" strokeWidth="4" /></mask></defs>
      <circle cx="40" cy="40" r="34" fill="none" stroke="currentColor" strokeWidth="5" />
      <path d="M46 14C26 13 15 27 17 43c2 15 15 25 30 22 9-2 13-8 10-14-3-6-12-2-15-8-3-7 4-10 11-10 8 0 11-6 8-11-3-5-8-8-15-8Z" fill="currentColor" mask={`url(#${cut})`} />
    </>
  ) : null;
  if (!drawn) return <span className="mark"><AppShape shape={shapeFor(appId)} /></span>;
  return <span className="mark"><svg viewBox="0 0 80 80" aria-hidden="true" focusable="false">{drawn}</svg></span>;
}
