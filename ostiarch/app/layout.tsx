import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { Hanken_Grotesk } from "next/font/google";
import GlassLight from "@/components/GlassLight";
import SiteHeader from "@/components/SiteHeader";

export const metadata: Metadata = {
  title: "Ostiarch",
  description: "Who is on the guest list, and what each person may do in each app.",
  // Private site: every page asks search engines not to index it or follow its links.
  robots: { index: false, follow: false },
};

// The letters come from this site itself: Next downloads the font when it builds, so no visitor's browser asks Google.
const letters = Hanken_Grotesk({ subsets: ["latin", "latin-ext"], variable: "--letters" });

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={letters.variable}>
      <body>
        <GlassLight />
        <SiteHeader />
        {children}
      </body>
    </html>
  );
}
