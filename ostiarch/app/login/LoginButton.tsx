"use client";
import { useState } from "react";
import { createBrowserSupabase } from "tekkster-foundation/supabase/browser";

export default function LoginButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function logIn() {
    setBusy(true);
    setError(null);
    const { error } = await createBrowserSupabase().auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
        // Always show Google's account chooser, so switching accounts is easy.
        queryParams: { prompt: "select_account" },
      },
    });
    if (error) {
      setError(error.message);
      setBusy(false);
    }
  }

  return (
    <>
      <div className="row">
        <button className="primary" onClick={logIn} disabled={busy}>{busy ? "Opening Google…" : "Log in with Google"}</button>
      </div>
      {error && <p className="error">Couldn&apos;t start sign-in: {error}</p>}
    </>
  );
}
