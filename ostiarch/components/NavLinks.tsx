"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

// ready: false until that tab's page exists (later tasks flip them).
const TABS = [
  { href: "/", label: "Grid", ready: true },
  { href: "/apps", label: "Apps", ready: false },
  { href: "/log", label: "Log", ready: false },
  { href: "/account", label: "My account", ready: true },
];

export default function NavLinks() {
  const path = usePathname();
  return (
    <nav aria-label="Main">
      {TABS.map((t) =>
        t.ready ? (
          <Link key={t.href} href={t.href} aria-current={path === t.href ? "page" : undefined}>{t.label}</Link>
        ) : (
          <span key={t.href} title="Not built yet">{t.label}</span>
        ),
      )}
    </nav>
  );
}
