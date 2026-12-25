"use client";
import { useActionState, useState } from "react";
import { abstainRequest, decideRequest } from "@/app/actions";
import type { ChangeState } from "@/lib/change-state";
import type { RequestRow } from "@/lib/ostiarch-core";
import { refusalLine, requestView } from "@/lib/requests";
import When from "./When";

// The Requests block on People & Roles (0.8.1): every waiting request for Admin that the viewer could decide, above
// the grid. Which buttons show is the database's answer (lib/requests.ts requestView); the database judges again on
// every click. The note is plain text only: React escapes it, and nothing here draws raw HTML (F13).
// The latest refusal lives here, above the list, not in its row (fix round 1). Every answer refreshes the page, accepted
// or refused (app/actions.ts), so a stale row ("Already answered", "No longer needed") goes away with that refresh;
// a refusal kept in the row would vanish with it, unread. The block stays mounted, so the words stay.
export default function RequestsBlock({ rows }: { rows: RequestRow[] }) {
  const [refusal, setRefusal] = useState<string | null>(null);
  if (rows.length === 0 && refusal === null) return null;
  return (
    <section aria-labelledby="requests-heading">
      <h2 id="requests-heading">Requests</h2>
      {refusal !== null && <p className="error" role="alert">{refusal}</p>}
      {rows.length > 0 && (
        <ul className="requests">
          {rows.map((r) => <RequestItem key={`${r.app}:${r.id}`} row={r} onAnswered={setRefusal} />)}
        </ul>
      )}
    </section>
  );
}

type Answer = "approve" | "decline" | "abstain";

// One request. Approve and Decline ask first, inline, as StepDownForm does; Abstain sends at once.
// Each answer hands the block its outcome: the database's own words when refused (shown above the list, naming whose
// request), or null when accepted (clearing an older refusal). The confirm closes either way.
function RequestItem({ row, onAnswered }: { row: RequestRow; onAnswered: (refusal: string | null) => void }) {
  const v = requestView(row);
  const [confirming, setConfirming] = useState<"approve" | "decline" | null>(null);
  const [, answer, pending] = useActionState<ChangeState, Answer>(
    async (_prev, a) => {
      const result = a === "abstain" ? await abstainRequest(row.app, row.id) : await decideRequest(row.app, row.id, a);
      onAnswered(result.error === null ? null : refusalLine(v, result.error));
      setConfirming(null);
      return result;
    },
    { error: null },
  );
  return (
    <li className="glass">
      <div>
        <p><strong>{v.who}</strong> asked to be Admin of <strong>{v.app}</strong></p>
        {v.note !== null && <p className="note">{v.note}</p>}
        <p className="muted">asked <When iso={v.askedAt} withTime={false} /></p>
        {v.abstainedText !== null && <p className="muted">{v.abstainedText}</p>}
      </div>
      <div className="answers">
        {v.youAbstained && <p className="muted">You abstained</p>}
        {confirming === null ? (
          v.buttons.length > 0 && (
            <div className="row">
              {v.onYou && <strong>It&apos;s on you</strong>}
              {v.buttons.includes("approve") && <button type="button" className="primary" onClick={() => setConfirming("approve")} disabled={pending}>Approve</button>}
              {v.buttons.includes("decline") && <button type="button" className="danger" onClick={() => setConfirming("decline")} disabled={pending}>Decline</button>}
              {v.buttons.includes("abstain") && (
                <form action={() => answer("abstain")}>
                  <button disabled={pending}>{pending ? "Abstaining\u2026" : "Abstain"}</button>
                </form>
              )}
            </div>
          )
        ) : (
          <form action={() => answer(confirming)}>
            <p>
              <strong>{confirming === "approve" ? `Make ${v.who} Admin of ${v.app}?` : `Decline ${v.who}'s request to be Admin of ${v.app}?`}</strong>
            </p>
            <div className="row">
              <button className={confirming === "approve" ? "primary" : "danger"} disabled={pending}>
                {pending ? (confirming === "approve" ? "Approving\u2026" : "Declining\u2026") : confirming === "approve" ? "Yes, approve" : "Yes, decline"}
              </button>
              <button type="button" onClick={() => setConfirming(null)} disabled={pending}>Cancel</button>
            </div>
          </form>
        )}
      </div>
    </li>
  );
}
