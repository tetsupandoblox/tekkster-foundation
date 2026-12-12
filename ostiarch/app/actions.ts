"use server";
import { revalidatePath } from "next/cache";
import { OstiarchError, requestChange } from "@/lib/ostiarch";

export type ChangeState = { error: string | null; done?: boolean };

const fail = (e: unknown): ChangeState =>
  ({ error: e instanceof OstiarchError ? e.message : "Something went wrong. Nothing was changed." });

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
