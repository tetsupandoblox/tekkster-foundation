"use client";
import { useActionState, useState } from "react";
import { leaveApp } from "@/app/account/actions";
import type { ChangeState } from "@/lib/change-state";

// "Leave this app" in one app (0.8.1). Two steps, like StepDownForm: the button, then a plain question with Cancel.
// Nothing is sent until "Yes, leave". Only the app goes to the server; who is leaving is read there.
// If the database refuses, its own words are shown here.
export default function LeaveAppForm({ appId, appName }: { appId: string; appName: string }) {
  const [asking, setAsking] = useState(false);
  const [state, act, pending] = useActionState<ChangeState>(async () => leaveApp(appId), { error: null });
  if (!asking) return <button className="danger" onClick={() => setAsking(true)}>Leave this app</button>;
  return (
    <form action={act}>
      <p><strong>Leave {appName}?</strong> You&apos;ll lose access to it. To come back, someone who manages people there would have to add you again.</p>
      {state.error && <p className="error" role="alert">{state.error}</p>}
      <div className="row">
        <button className="danger" disabled={pending}>{pending ? "Leaving\u2026" : "Yes, leave"}</button>
        <button type="button" onClick={() => setAsking(false)} disabled={pending}>Cancel</button>
      </div>
    </form>
  );
}
