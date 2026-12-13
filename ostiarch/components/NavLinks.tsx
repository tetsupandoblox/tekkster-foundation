"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Tab } from "@/lib/tabs";

// The tabs SiteHeader chose for this person (lib/tabs.ts). This part only marks the current one.
export default function NavLinks({ tabs }: { tabs: Tab[] }) {
  const path = usePathname();
  return (
    <nav aria-label="Main">
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} aria-current={path === t.href ? "page" : undefined}>{t.label}</Link>
      ))}
    </nav>
  );
}
