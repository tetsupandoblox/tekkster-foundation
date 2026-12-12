"use client";
import { useActionState, useState } from "react";
import { leaveAccount, type LeaveState } from "./actions";

// Two steps: the link, then a plain question with Cancel. Nothing is changed until "Yes, delete my account".
export default function LeaveForm() {
  const [asking, setAsking] = useState(false);
  const [state, act, pending] = useActionState<LeaveState>(async () => leaveAccount(), { error: null });
  if (!asking) return <p><button className="danger" onClick={() => setAsking(true)}>Delete my account</button></p>;
  return (
    <form action={act}>
      <p><strong>Delete your account?</strong> You will be taken off the guest list and lose your roles in every app. An App owner must hand the app over first.</p>
      {state.error && <p className="error" role="alert">{state.error}</p>}
      <div className="row">
        <button className="danger" disabled={pending}>{pending ? "Deleting…" : "Yes, delete my account"}</button>
        <button type="button" onClick={() => setAsking(false)} disabled={pending}>Cancel</button>
      </div>
    </form>
  );
}
