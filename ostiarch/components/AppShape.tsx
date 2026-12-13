import type { Shape } from "@/lib/launchpad";

// An app's small mark on the launch pad: a plain shape in the one accent colour (lib/launchpad.ts picks it by app id).
// Decoration only: the card's name says which app it is, so screen readers skip it.
const PATHS: Record<Shape, React.ReactNode> = {
  triangle: <polygon points="20,5 36,34 4,34" />,
  circle: <circle cx="20" cy="20" r="15" />,
  square: <rect x="6" y="6" width="28" height="28" rx="3" />,
  diamond: <polygon points="20,3 37,20 20,37 3,20" />,
};

export default function AppShape({ shape }: { shape: Shape }) {
  return (
    <svg className="shape" viewBox="0 0 40 40" width="40" height="40" aria-hidden="true" focusable="false">
      {PATHS[shape]}
    </svg>
  );
}
