// What every change action answers, and the one rule for turning a failure into words (shared by app/actions.ts
// and app/account/actions.ts). Not in a "use server" file, because those may export only async functions.
import { OstiarchError } from './ostiarch-core';

export type ChangeState = { error: string | null; done?: boolean };

// Only OstiarchError text (the database's own refusal words, which name no address) goes back to the person.
// Any other exception becomes a generic line on purpose: its message could carry an email (a driver error echoing
// the row, say). So the server log gets a non-identifying marker only (the error's name and code, never its message),
// which keeps a failure from being invisible without ever writing a person's details down.
export const fail = (e: unknown): ChangeState => {
  if (e instanceof OstiarchError) return { error: e.message };
  const code = typeof (e as { code?: unknown })?.code === "string" ? (e as { code: string }).code.slice(0, 20) : "none";
  console.error(`ostiarch action failed: ${e instanceof Error ? e.name : typeof e} (code ${code})`);
  return { error: "Something went wrong. Nothing was changed." };
};
