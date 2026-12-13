import type { Card } from "@/lib/launchpad";
import AppShape from "./AppShape";

// One card on the launch pad. With a safe address the whole card is one link, same tab.
// Without one it is greyed, says "No address yet", and is not a link.
export default function AppCard({ card }: { card: Card }) {
  const body = (
    <>
      <AppShape shape={card.shape} />
      <h2>{card.name}</h2>
      {card.tagline && <p className="tagline">{card.tagline}</p>}
    </>
  );
  if (card.href) return <a className="appcard" href={card.href}>{body}</a>;
  return (
    <div className="appcard" aria-disabled="true">
      {body}
      <p className="noaddress">No address yet</p>
    </div>
  );
}
