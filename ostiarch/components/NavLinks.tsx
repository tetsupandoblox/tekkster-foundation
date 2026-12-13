"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { currentTab, type Tab } from "@/lib/tabs";

// The tabs SiteHeader chose for this person (lib/tabs.ts). This part only marks the current one.
// "Your apps" and "My account" are the same page (/account), told apart by its #your-apps part. That part never reaches
// the server and Next's links don't announce it (no hashchange for a link click), so it is read here, in the browser:
// on load, on every hashchange (Back, Forward, a typed address), and when one of these tabs is clicked.
export default function NavLinks({ tabs }: { tabs: Tab[] }) {
  const path = usePathname();
  const [hash, setHash] = useState("");
  useEffect(() => {
    const read = () => setHash(window.location.hash);
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [path]);
  const current = currentTab(tabs, path, hash);
  return (
    <nav aria-label="Main">
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} aria-current={t.href === current ? "page" : undefined}
          onClick={() => setHash(t.href.includes("#") ? t.href.slice(t.href.indexOf("#")) : "")}>{t.label}</Link>
      ))}
    </nav>
  );
}
