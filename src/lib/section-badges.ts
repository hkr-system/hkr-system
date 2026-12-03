import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import type { AppRole } from "@/lib/roles";
import type { SectionKey } from "@/lib/nav";
import { todayIn } from "@/lib/format";
import { isoWeekday, weekStart } from "@/lib/dashboard/dates";

// Red counters next to each menu item: live counts of pending work (not notifications), so a
// number disappears only when the work is done. RLS limits every count to what the user may see.
//   Sales    — admin: payments waiting for confirmation; others: orders needing action
//   WhatsApp — open chats whose last message is from the client (unanswered)
//   Leads    — unread "new lead" / "lead qualified" notices
//   RMAs     — admin: RMAs to approve + units to batch; specialist: RMAs to verify + units to batch;
//              bd: her clients' RMAs waiting (requested / to verify / to approve)
//   Price lists — admin: drafts to approve + lists due for refresh + approved lists not sent; specialist: due + not sent (SOP P7)
//   Dashboard — admin: escalations waiting for the SD; bd/specialist: Thursday updates still to send (from the update day on)
export async function sectionBadges(db: SupabaseClient<Database>, role: AppRole): Promise<Partial<Record<SectionKey, number>>> {
  const today = new Date().toISOString().slice(0, 10);
  const [orders, chats, leads, rmas, priceLists, dashboard] = await Promise.all([
    db.from("order_overview").select("status, payment_awaiting, deposit_confirmed, deposit_payable, balance_ok")
      .in("status", ["invoiced", "ready_to_ship"]).limit(1000)
      .then(async (r) => {
        if (role === "admin") {
          const [{ count }, { count: held }] = await Promise.all([
            db.from("payments").select("id", { count: "exact", head: true }).eq("status", "awaiting_confirmation"),
            db.from("intermediary_collections").select("id", { count: "exact", head: true }).eq("status", "awaiting_confirmation"),
          ]);
          return (count ?? 0) + (held ?? 0);
        }
        return (r.data ?? []).filter((o) => o.payment_awaiting
          || (o.status === "invoiced" && Number(o.deposit_payable) > 0 && Number(o.deposit_confirmed) <= 0)
          || (o.status === "ready_to_ship" && !o.balance_ok)).length;
      }),
    db.from("wa_conversations").select("last_inbound_at, last_outbound_at").neq("status", "resolved").not("last_inbound_at", "is", null).limit(2000)
      .then((r) => (r.data ?? []).filter((c) => !c.last_outbound_at || c.last_inbound_at! > c.last_outbound_at).length),
    db.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null).in("kind", ["new_lead", "lead_qualified"])
      .then((r) => r.count ?? 0),
    db.from("rma_overview").select("status, units_to_batch, intermediary_id").in("status", ["requested", "form_received", "verified", "approved", "awaiting_return", "credit_agreed"]).limit(2000)
      .then((r) => {
        const rows = r.data ?? [];
        const toBatch = rows.filter((x) => x.intermediary_id).reduce((t, x) => t + Number(x.units_to_batch ?? 0), 0);
        if (role === "admin") return rows.filter((x) => x.status === "verified").length + toBatch;
        if (role === "account_specialist") return rows.filter((x) => x.status === "form_received").length + toBatch;
        return rows.filter((x) => ["requested", "form_received", "verified"].includes(x.status!)).length;
      }),
    role === "bd" ? Promise.resolve(0)
      : db.from("price_lists").select("id, status, valid_until, accounts!inner(status)").in("status", ["draft", "approved"])
        .not("account_id", "is", null).neq("accounts.status", "closed").limit(2000)
        .then(async (r) => {
          const rows = r.data ?? [];
          const due = rows.filter((l) => l.status === "approved" && l.valid_until && l.valid_until <= today).length;
          // approved, still valid, never marked as sent to the client (Nov 19 2026)
          const valid = rows.filter((l) => l.status === "approved" && !(l.valid_until && l.valid_until <= today)).map((l) => l.id);
          const { data: sent } = valid.length ? await db.from("price_list_sends").select("price_list_id").in("price_list_id", valid) : { data: [] };
          const notSent = valid.filter((id) => !(sent ?? []).some((x) => x.price_list_id === id)).length;
          return due + notSent + (role === "admin" ? rows.filter((l) => l.status === "draft").length : 0);
        }),
    role === "admin"
      ? db.from("escalations").select("id", { count: "exact", head: true }).eq("status", "open").then((r) => r.count ?? 0)
      : thursdayToSend(db),
  ]);
  return { orders, whatsapp: chats, leads, rmas, "price-lists": priceLists, dashboard };
}

// Clients with an open order or RMA and no Thursday update logged this week (Hong Kong week), counted from the update day on.
async function thursdayToSend(db: SupabaseClient<Database>) {
  const today = todayIn("Asia/Hong_Kong");
  const { data: day } = await db.from("settings").select("value").eq("key", "thursday_weekday").maybeSingle();
  const updateDay = Number(day?.value) >= 1 && Number(day?.value) <= 7 ? Number(day?.value) : 4;
  if (isoWeekday(today) < updateDay) return 0;
  const [o, r, u] = await Promise.all([
    db.from("orders").select("account_id").in("status", ["invoiced", "deposit_paid", "in_preparation", "ready_to_ship", "balance_paid", "shipped"]).limit(5000),
    db.from("rmas").select("account_id").neq("status", "closed").limit(5000),
    db.from("client_updates").select("account_id").eq("kind", "thursday").eq("week_start", weekStart(today)).limit(5000),
  ]);
  const due = new Set([...(o.data ?? []), ...(r.data ?? [])].map((x) => x.account_id));
  for (const x of u.data ?? []) due.delete(x.account_id);
  return due.size;
}
