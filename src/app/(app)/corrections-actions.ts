"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { notifyUsers } from "@/lib/notify";
import { adminClientAvailable, createAdminClient } from "@/lib/supabase/admin";

// Corrections (Atreyi's feedback, Gabriel Dec 3 2026): a submitted note or escalation is never rewritten — a correction is
// linked to it. The database checks the author / admin rule (corrections_check) and fills the account.
export type CorrectionState = { ok?: boolean; error?: string };

export async function addCorrection(target: "order_events" | "escalations", targetId: string, body: string): Promise<CorrectionState> {
  const user = await requireRole(["admin", "bd", "account_specialist"]);
  const text = body.trim().slice(0, 2000);
  if (!text) return { error: "Write the correction first." };
  const db = await createClient();
  const src = target === "order_events"
    ? await db.from("order_events").select("account_id, order_id").eq("id", targetId).maybeSingle()
    : await db.from("escalations").select("account_id, accounts(code)").eq("id", targetId).maybeSingle();
  if (!src.data) return { error: "Not found." };
  const { error } = await db.from("corrections").insert({ account_id: src.data.account_id, target_table: target, target_id: targetId, body: text });
  if (error) return { error: error.code === "42501" ? "Only the author or an admin adds a correction." : error.message };
  if (target === "order_events") {
    revalidatePath(`/orders/${(src.data as { order_id: string }).order_id}`);
  } else {
    revalidatePath("/dashboard/escalations");
    // the SD sees that the facts changed
    if (adminClientAvailable()) {
      const { data: admins } = await createAdminClient().from("profiles").select("user_id").eq("role", "admin").eq("active", true);
      const code = ((src.data as { accounts?: unknown }).accounts as { code: string } | null)?.code ?? "";
      await notifyUsers((admins ?? []).map((a) => a.user_id).filter((id) => id !== user.id),
        { kind: "escalation", title: `For the SD: correction to ${code}`, body: text.slice(0, 200), link: `/dashboard/escalations#e-${targetId}` });
    }
  }
  return { ok: true };
}
