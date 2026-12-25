import Link from "next/link";
import AppMark from "@/components/AppMark";
import Door from "@/components/Door";
import LoginButton from "./LoginButton";

// What we say for each reason code. Fixed wording only: text from the address bar is never shown,
// so a crafted link can't put its own words on this page.
const REASONS: Record<string, string> = {
  "guest-list": "Sign-in was refused because this Google account isn't on the guest list.",
  failed: "Google sign-in didn't complete. Try again; if it keeps happening, tell the person who invited you.",
  left: "You've left the guest list. Your roles are removed. To come back, ask to be invited again.",
  other: "Sign-in was refused before it finished. If you were invited, tell the person who invited you.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ reason?: string | string[] }> }) {
  const { reason } = await searchParams;
  return (
    <main className="welcome">
      <Door tone="none"><AppMark appId="foundation" /></Door>
      <h1>Ostiarch</h1>
      <p>The guest list and roles for the apps on this site. Invited people only.</p>
      {typeof reason === "string" && Object.hasOwn(REASONS, reason) && <p className="error">{REASONS[reason]}</p>}
      <LoginButton />
      <p className="muted">Sign in with the Google account you were invited with.</p>
      <p><Link href="/privacy">Privacy</Link></p>
    </main>
  );
}
