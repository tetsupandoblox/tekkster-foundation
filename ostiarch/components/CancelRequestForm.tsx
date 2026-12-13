"use client";
import { useActionState } from "react";
import { cancelRequest } from "@/app/account/actions";
import type { ChangeState } from "@/lib/change-state";

// Cancel a waiting Admin request (0.8.1). One click, no confirm: nothing is lost, and they can ask again.
// Only the app and the request's id go to the server; the database finds it as the caller's own request, or refuses.
// If it refuses (already answered, say), its own words are shown here.
export default function CancelRequestForm({ appId, requestId }: { appId: string; requestId: number }) {
  const [state, act, pending] = useActionState<ChangeState>(async () => cancelRequest(appId, requestId), { error: null });
  return (
    <form action={act}>
      {state.error && <p className="error" role="alert">{state.error}</p>}
      <button disabled={pending}>{pending ? "Cancelling request\u2026" : "Cancel request"}</button>
    </form>
  );
}
