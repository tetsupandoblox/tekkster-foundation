import type { ReactNode } from "react";
import type { Tone } from "@/lib/look";

// One app as a doorway: two dark glass panels, parted as far as the role allows, with that role's light behind them
// (app/globals.css, .door). Decoration only: the words next to it say the same, so screen readers skip it.
// Built from spans, so it may sit inside a button or a link. children: a mark standing in the light.
export default function Door({ tone, children }: { tone: Tone; children?: ReactNode }) {
  return (
    <span className={`door tone-${tone}`} aria-hidden="true">
      <span className="bloom" />
      <span className="opening">
        <span className="lit" />
        {children}
        <span className="pane left" />
        <span className="pane right" />
      </span>
      <span className="spill" />
    </span>
  );
}
