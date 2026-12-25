import { useId } from "react";
import { shapeFor } from "@/lib/launchpad";
import AppShape from "./AppShape";

// An app's mark, for now (chosen by the owner, 25 Dec 2026). When an app gets its final logo, only this file and
// app/favicon.ico change.
// Ostiarch: arches within arches. Palimpath: a path, with older paths showing through. Palingaea: a globe of rock layers.
// Any other app keeps its plain shape. Decoration only: the app's name is always written beside it.
export default function AppMark({ appId }: { appId: string }) {
  const cut = `cut${useId().replace(/\W/g, "")}`;
  const drawn = appId === "foundation" ? (
    <g transform="scale(.8)">
      <g fill="none" stroke="currentColor" strokeWidth="6"><path d="M12 92V46a38 38 0 0 1 76 0v46" /><path d="M27 92V48a23 23 0 0 1 46 0v44" /></g>
      <path d="M42 92V50a8 8 0 0 1 16 0v42z" fill="currentColor" />
    </g>
  ) : appId === "palimpath" ? (
    <>
      <g fill="none" stroke="currentColor" strokeWidth="7" strokeLinecap="round">
        <path d="M10 60C10 32 46 46 46 12" opacity=".28" /><path d="M22 66C22 38 58 52 58 18" opacity=".55" /><path d="M34 72C34 44 70 58 70 26" />
      </g>
      <circle cx="70" cy="11" r="6" fill="currentColor" />
    </>
  ) : appId === "palingaea" ? (
    <g transform="scale(.8)">
      <clipPath id={cut}><circle cx="50" cy="50" r="43" /></clipPath>
      <g clipPath={`url(#${cut})`} fill="none" stroke="currentColor" strokeWidth="9">
        <path d="M8 16C22 11 34 21 48 16S78 11 92 16" opacity=".35" /><path d="M8 33C22 25 34 41 48 33S78 25 92 33" opacity=".55" />
        <path d="M8 50C22 39 34 61 48 50S78 39 92 50" opacity=".75" /><path d="M8 67C22 59 34 75 48 67S78 59 92 67" opacity=".9" />
        <path d="M8 84C22 79 34 89 48 84S78 79 92 84" />
      </g>
    </g>
  ) : null;
  if (!drawn) return <span className="mark"><AppShape shape={shapeFor(appId)} /></span>;
  return <span className="mark"><svg viewBox="0 0 80 80" aria-hidden="true" focusable="false">{drawn}</svg></span>;
}
