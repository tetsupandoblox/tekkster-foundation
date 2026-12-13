"use client";
import { useActionState, useState } from "react";
import { stepDown } from "@/app/account/actions";
import type { ChangeState } from "@/lib/change-state";

// "Step down to Member" in one app. Two steps, like LeaveForm: the button, then a plain question with Cancel.
// Nothing is sent until "Yes, step down". Only the app goes to the server; who you are is read there.
// If the database refuses, its own words are shown here.
export default function StepDownForm({ appId, appName }: { appId: string; appName: string }) {
  const [asking, setAsking] = useState(false);
  const [state, act, pending] = useActionState<ChangeState>(async () => stepDown(appId), { error: null });
  if (!asking) return <button className="danger" onClick={() => setAsking(true)}>Step down to Member</button>;
  return (
    <form action={act}>
      <p><strong>Step down to Member in {appName}?</strong> You can&apos;t undo this yourself: someone who manages people there would have to give the role back.</p>
      {state.error && <p className="error" role="alert">{state.error}</p>}
      <div className="row">
        <button className="danger" disabled={pending}>{pending ? "Stepping down…" : "Yes, step down"}</button>
        <button type="button" onClick={() => setAsking(false)} disabled={pending}>Cancel</button>
      </div>
    </form>
  );
}
