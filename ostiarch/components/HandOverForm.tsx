"use client";
import { useActionState, useState } from "react";
import { handOver } from "@/app/actions";
import { handOverConfirm } from "@/lib/handover";
import type { ChangeState } from "@/lib/change-state";

// The Hand over box on App settings (0.8.1), for the App owner or the platform owner, never for Ostiarch itself
// (the page decides with mayHandOver). Pick someone already in the app, press Hand over, then confirm in plain words.
// Nothing is sent until "Yes, hand it over". Only the app and the chosen person go to the server.
// If the database refuses, its own words are shown here, below the box.
export default function HandOverForm({ appId, appName, candidates, currentOwnerName, callerIsOwner }: {
  appId: string;
  appName: string;
  candidates: { id: string; name: string }[];
  currentOwnerName: string | null;
  callerIsOwner: boolean;
}) {
  const [member, setMember] = useState("");
  const [asking, setAsking] = useState(false);
  const [state, act, pending] = useActionState<ChangeState>(async () => handOver(appId, member), { error: null });
  const target = candidates.find((c) => c.id === member);
  return (
    <section aria-label="Hand over" className="handover">
      <h3>Hand over</h3>
      {candidates.length === 0 ? <p className="muted">Nobody else is in {appName} yet.</p> : !asking || !target ? (
        <div className="row">
          <label>To <select value={member} onChange={(e) => setMember(e.target.value)}>
            <option value="">Choose someone{"\u2026"}</option>
            {candidates.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>
          <button className="danger" disabled={!target} onClick={() => setAsking(true)}>Hand over</button>
        </div>
      ) : (
        <form action={act}>
          <p>{handOverConfirm({ appName, targetName: target.name, currentOwnerName, callerIsOwner })}</p>
          <div className="row">
            <button className="danger" disabled={pending}>{pending ? "Handing over\u2026" : "Yes, hand it over"}</button>
            <button type="button" onClick={() => setAsking(false)} disabled={pending}>Cancel</button>
          </div>
        </form>
      )}
      {/* Outside the confirm on purpose: a refusal refreshes the page, which may take the chosen person off the list. */}
      {state.error && <p className="error" role="alert">{state.error}</p>}
    </section>
  );
}
