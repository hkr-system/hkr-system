"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { isOutreachStatus, MAX_BLOCK, type OutreachStatus } from "@/lib/leads/outreach";

export type OutreachState = { ok?: boolean; error?: string };

const WORKERS = ["admin", "bd"] as const;
const UUID = /^[0-9a-f-]{36}$/;

function plain(message: string) {
  // database messages written for the user come through as they are
  return message.replace(/^.*?: /, (m) => (m.length > 40 ? "" : m));
}

export async function startOutreach(_prev: OutreachState, formData: FormData): Promise<OutreachState> {
  await requireRole(WORKERS);
  const region = String(formData.get("region") ?? "AUTO").toUpperCase();
  const sizeRaw = formData.get("size") === "other" ? formData.get("size_other") : formData.get("size");
  const size = Math.floor(Number(sizeRaw));
  if (!Number.isFinite(size) || size < 1 || size > MAX_BLOCK) return { error: `Choose how many leads (1 to ${MAX_BLOCK}).` };
  const db = await createClient();
  const { data, error } = await db.rpc("outreach_start", {
    p_region: region,
    p_size: size,
    p_message: String(formData.get("message") ?? ""),
    p_include_hot: formData.get("include_hot") === "on",
  });
  if (error || !data) return { error: plain(error?.message ?? "Could not start the session.") };
  revalidatePath("/leads/outreach");
  redirect(`/leads/outreach/${data}`);
}

export async function recordOutreach(
  item: string,
  result: "sent" | "call" | "sent_call" | "skipped" | "no_whatsapp",
  status: OutreachStatus | null,
  note: string,
): Promise<OutreachState> {
  await requireRole(WORKERS);
  if (!UUID.test(item)) return { error: "Unknown lead." };
  if (status !== null && !isOutreachStatus(status)) return { error: "Unknown status." };
  const db = await createClient();
  const args: { p_item: string; p_result: string; p_note: string; p_status?: OutreachStatus } = { p_item: item, p_result: result, p_note: note };
  if (status) args.p_status = status;
  const { error } = await db.rpc("outreach_record", args);
  // No revalidatePath: the work screen keeps its own state and must not reload between two leads.
  return error ? { error: plain(error.message) } : { ok: true };
}

export async function undoOutreach(item: string): Promise<OutreachState> {
  await requireRole(WORKERS);
  if (!UUID.test(item)) return { error: "Unknown lead." };
  const db = await createClient();
  const { error } = await db.rpc("outreach_undo", { p_item: item });
  return error ? { error: plain(error.message) } : { ok: true };
}

export async function pauseOutreach(session: string, paused: boolean): Promise<OutreachState> {
  await requireRole(WORKERS);
  if (!UUID.test(session)) return { error: "Unknown session." };
  const db = await createClient();
  const { error } = await db.rpc("outreach_pause", { p_session: session, p_paused: paused });
  return error ? { error: plain(error.message) } : { ok: true };
}

export async function saveOutreachMessage(session: string, message: string): Promise<OutreachState> {
  await requireRole(WORKERS);
  if (!UUID.test(session)) return { error: "Unknown session." };
  const db = await createClient();
  const { error } = await db.rpc("outreach_set_message", { p_session: session, p_message: message.slice(0, 20000) });
  return error ? { error: plain(error.message) } : { ok: true };
}

export async function finishOutreach(session: string): Promise<OutreachState> {
  await requireRole(WORKERS);
  if (!UUID.test(session)) return { error: "Unknown session." };
  const db = await createClient();
  const { error } = await db.rpc("outreach_finish", { p_session: session });
  if (error) return { error: plain(error.message) };
  revalidatePath("/leads", "layout");
  return { ok: true };
}

// Lead page: "Log broadcast" / "Log call" (with an optional status and note) and "Set status" alone.
export async function logLeadContact(_prev: OutreachState, formData: FormData): Promise<OutreachState> {
  await requireRole(WORKERS);
  const id = String(formData.get("id"));
  if (!UUID.test(id)) return { error: "Unknown lead." };
  const how = String(formData.get("how"));
  const statusRaw = String(formData.get("status") ?? "");
  const status = isOutreachStatus(statusRaw) ? statusRaw : null;
  const note = String(formData.get("note") ?? "").trim();
  const db = await createClient();
  if (how === "status") {
    if (!status) return { error: "Choose the status." };
    const { error } = await db.from("leads").update({ outreach_status: status }).eq("id", id);
    if (error) return { error: error.message };
    if (note) await db.from("lead_events").insert({ lead_id: id, kind: "note", body: note });
  } else if (how === "whatsapp" || how === "call") {
    const { error } = await db.from("lead_events").insert({
      lead_id: id,
      kind: "contact",
      channel: how,
      outcome: status,
      occurred_at: new Date().toISOString(),
      body: `${how === "whatsapp" ? "WhatsApp broadcast sent" : "Call made"}${note ? ` — ${note}` : ""}`,
    });
    if (error) return { error: error.message };
  } else {
    return { error: "Unknown action." };
  }
  revalidatePath("/leads", "layout");
  revalidatePath(`/leads/${id}`);
  return { ok: true };
}
