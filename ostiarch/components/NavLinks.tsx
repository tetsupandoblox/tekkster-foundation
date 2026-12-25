"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import Lens from "./Lens";
import { currentTab, type Tab } from "@/lib/tabs";

// The tabs SiteHeader chose for this person (lib/tabs.ts). This part only marks the current one, by its path.
export default function NavLinks({ tabs }: { tabs: Tab[] }) {
  const current = currentTab(tabs, usePathname());
  return (
    <nav aria-label="Main" className="glass">
      <Lens follow>
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} aria-current={t.href === current ? "page" : undefined}>{t.label}</Link>
      ))}
      </Lens>
    </nav>
  );
}
