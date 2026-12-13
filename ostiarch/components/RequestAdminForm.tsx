"use client";
import { useActionState, useState } from "react";
import { requestAdmin } from "@/app/account/actions";
import type { ChangeState } from "@/lib/change-state";
import { noteProblem } from "@/lib/requests";

// The open form: one labelled line for an optional note, "Send request" and Cancel. Nothing is sent until "Send request".
// - No maxLength on the box (F6): it counts UTF-16 units and would stop 280 emoji at 140. noteProblem counts code points
//   and its words show as they type, before anything is sent.
// - noteProblem checks the length only. Which characters a note may hold is the database's call alone (owner's option A):
//   if it refuses the note, its own words show here, as any refusal does.
// The note and the action's state live here, and this is drawn only while the form is open, so Cancel drops both:
// opening it again starts clean, with no old refusal (fix round 1).
function NoteForm({ appId, onClose }: { appId: string; onClose: () => void }) {
  const [note, setNote] = useState("");
  const [state, act, pending] = useActionState<ChangeState>(async () => requestAdmin(appId, note), { error: null });
  const problem = noteProblem(note);
  const boxId = `request-note-${appId}`;
  return (
    <form action={act}>
      <label htmlFor={boxId}>Why? (optional, up to 280 characters)</label>
      <input id={boxId} type="text" value={note} onChange={(e) => setNote(e.target.value)} disabled={pending} />
      {problem && <p className="error" role="alert">{problem}</p>}
      {state.error && <p className="error" role="alert">{state.error}</p>}
      <div className="row">
        <button disabled={pending || problem !== null}>{pending ? "Sending\u2026" : "Send request"}</button>
        <button type="button" onClick={onClose} disabled={pending}>Cancel</button>
      </div>
    </form>
  );
}

// "Request Admin rights" in one app (0.8.1). The button opens the form in place (NoteForm).
// Only the app and the note go to the server; who is asking is read there.
export default function RequestAdminForm({ appId }: { appId: string }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button onClick={() => setAsking(true)}>Request Admin rights</button>;
  return <NoteForm appId={appId} onClose={() => setAsking(false)} />;
}
