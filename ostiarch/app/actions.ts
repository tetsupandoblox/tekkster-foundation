"use server";
import { revalidatePath } from "next/cache";
import { OstiarchError, requestChange } from "@/lib/ostiarch";

export type ChangeState = { error: string | null; done?: boolean };

// Only OstiarchError text (the database's own refusal words, which name no address) goes back to the person.
// Any other exception becomes a generic line on purpose: its message could carry an email (a driver error echoing
// the row, say). So the server log gets a non-identifying marker only (the error's name and code, never its message),
// which keeps a failure from being invisible without ever writing a person's details down.
const fail = (e: unknown): ChangeState => {
  if (e instanceof OstiarchError) return { error: e.message };
  const code = typeof (e as { code?: unknown })?.code === "string" ? (e as { code: string }).code.slice(0, 20) : "none";
  console.error(`ostiarch action failed: ${e instanceof Error ? e.name : typeof e} (code ${code})`);
  return { error: "Something went wrong. Nothing was changed." };
};

// Give someone a role in an app, or (role null) take their square away. kind "set_role" {member, role}.
// The database decides; its own words come back if it refuses. The grid is then re-read from the server.
export async function setRole(app: string, member: string, role: string | null): Promise<ChangeState> {
  try { await requestChange("set_role", app, { member, role }); }
  catch (e) { return fail(e); }
  revalidatePath("/");
  return { error: null, done: true };
}

// Put someone on the guest list with a first role in an app. kind "whitelist" {email, name, role}.
export async function whitelist(app: string, email: string, name: string, role: string): Promise<ChangeState> {
  try { await requestChange("whitelist", app, { email, name, role }); }
  catch (e) { return fail(e); }
  revalidatePath("/");
  return { error: null, done: true };
}
