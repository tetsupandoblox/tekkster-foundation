"use server";
import { revalidatePath } from "next/cache";
import { requestChange } from "@/lib/ostiarch";
import { fail, type ChangeState } from "@/lib/change-state";
import { abstainFor, decideFor } from "@/lib/requests";
import { handOverFor } from "@/lib/handover";

// Give someone a role in an app, or (role null) take their square away. kind "set_role" {member, role}.
// The database decides; its own words come back if it refuses. The grid is then re-read from the server.
export async function setRole(app: string, member: string, role: string | null): Promise<ChangeState> {
  try { await requestChange("set_role", app, { member, role }); }
  catch (e) { return fail(e); }
  revalidatePath("/people");
  return { error: null, done: true };
}

// Put someone on the guest list with a first role in an app. kind "whitelist" {email, name, role}.
export async function whitelist(app: string, email: string, name: string, role: string): Promise<ChangeState> {
  try { await requestChange("whitelist", app, { email, name, role }); }
  catch (e) { return fail(e); }
  revalidatePath("/people");
  return { error: null, done: true };
}

// Tick or untick one capability on a role. kind "role_capability" {role, capability, on}. Never the App owner's column (the database refuses it too).
export async function setCapability(app: string, role: string, capability: string, on: boolean): Promise<ChangeState> {
  try { await requestChange("role_capability", app, { role, capability, on }); }
  catch (e) { return fail(e); }
  revalidatePath("/settings");
  return { error: null, done: true };
}

// Add a role to an app. kind "new_role" {role, label, rank}.
export async function newRole(app: string, role: string, label: string, rank: number): Promise<ChangeState> {
  try { await requestChange("new_role", app, { role, label, rank }); }
  catch (e) { return fail(e); }
  revalidatePath("/settings");
  revalidatePath("/people");
  return { error: null, done: true };
}

// Add an app to the foundation (platform owner only; the database decides). kind "add_app" {id, name, address}.
export async function addApp(id: string, name: string, address: string): Promise<ChangeState> {
  try { await requestChange("add_app", null, { id, name, address: address.trim() === "" ? null : address.trim() }); }
  catch (e) { return fail(e); }
  revalidatePath("/settings");
  revalidatePath("/people");
  return { error: null, done: true };
}

// Set or clear an app's address (foundation 0.7.1). kind "set_app_address" {address}: an empty box clears it (null).
// Only the platform owner or that app's App owner; the database checks who, and what counts as an address, and says why.
export async function setAppAddress(app: string, address: string): Promise<ChangeState> {
  try { await requestChange("set_app_address", app, { address: address.trim() === "" ? null : address.trim() }); }
  catch (e) { return fail(e); }
  revalidatePath("/settings");
  revalidatePath("/account");
  revalidatePath("/"); // the Apps launch pad links each app's address
  return { error: null, done: true };
}

// Approve or Decline a waiting request for Admin (0.8.1): kind "decide_request" (lib/requests.ts decideFor). Only the app,
// the request's id and the decision come from the browser; who decides is the database's caller.
// The screens are refreshed whether the answer was accepted or refused: a refusal ("Already answered", "No longer
// needed") means the row is stale, so it must go. People & Roles, My account (the requester's status) and the layout
// (the tab's count) are all refreshed. The gate test keeps these calls at the top of the body (lib/answer-scan.ts).
export async function decideRequest(app: string, request: number, decision: "approve" | "decline"): Promise<ChangeState> {
  const result = await decideFor(app, request, decision, requestChange);
  revalidatePath("/people");
  revalidatePath("/account");
  revalidatePath("/", "layout");
  return result;
}

// Abstain from a waiting request (0.8.1): kind "abstain_request" (lib/requests.ts abstainFor). Final for the caller.
// Refreshed whether accepted or refused, as decideRequest is.
export async function abstainRequest(app: string, request: number): Promise<ChangeState> {
  const result = await abstainFor(app, request, requestChange);
  revalidatePath("/people");
  revalidatePath("/account");
  revalidatePath("/", "layout");
  return result;
}

// Hand an app over to someone already in it (0.8.1): kind "transfer_app_owner" {member} (lib/handover.ts handOverFor).
// Only the app and the receiver come from the browser; who hands over is the database's caller. Never for Ostiarch itself:
// the box isn't shown, and handOverFor refuses foundation before sending. The database would admit foundation's own
// App owner (0008), so that refusal is the guard, not the database.
// Refreshed whether accepted or refused: a refusal can mean the page was stale (handed over already, or the person left).
// App settings (the App owner line), People & Roles (the squares), My account (the roles) and the layout (the tab count,
// since the old App owner becomes Admin) are all refreshed.
export async function handOver(app: string, member: string): Promise<ChangeState> {
  const result = await handOverFor(app, member, requestChange);
  revalidatePath("/settings");
  revalidatePath("/people");
  revalidatePath("/account");
  revalidatePath("/", "layout");
  return result;
}
