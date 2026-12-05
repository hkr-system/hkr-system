import "server-only";
import type { createClient } from "@/lib/supabase/server";
import type { Brand } from "@/lib/brands";
import { todayIn } from "@/lib/format";
import { loadD2DCompanies, type D2DChoices } from "./d2d-service";
import type { OutMeta, OutRow } from "./outputs";
import { introLines } from "./intro";

type Db = Awaited<ReturnType<typeof createClient>>;

// Price list for LEADS (Gabriel, Nov 24 2026): base × (1 + lead_list_extra_pct %), no RMA amortization, no client name.
// Read through rpc lead_price_list (security definer): admin + bd; the base rows stay admin-only.
export async function loadLeadListDoc(db: Db, brand: Brand): Promise<{ rows: OutRow[]; meta: OutMeta; baseVersion: number } | { error: string }> {
  const [{ data, error }, { data: intro }] = await Promise.all([
    db.rpc("lead_price_list", { p_brand: brand }),
    db.from("settings").select("value").eq("key", "lead_list_intro").maybeSingle(),
  ]);
  if (error) return { error: error.code === "42501" ? "You do not have access to the lead price list." : error.message };
  if (!data?.length) return { error: `No ${brand === "samsung" ? "Samsung" : "iPhone"} base list yet.` };
  return {
    baseVersion: data[0].base_version,
    // previous base × the same % → ▼ / ▲ on the outputs (Nov 24 2026); no previous base = no marks
    rows: data.map((r) => ({
      model: r.model, storage_gb: r.storage_gb, note: r.note, price_usd: Number(r.price_usd),
      ...(r.prev_version === null ? {} : { prev_price: r.prev_price_usd === null ? null : Number(r.prev_price_usd) }),
    })),
    meta: {
      title: `HK Refurbished Stock · ${brand === "samsung" ? "Samsung " : ""}Price list`,
      validFrom: todayIn("Asia/Hong_Kong"), validUntil: null, isBase: false,
      intro: introLines(intro?.value, brand),
    },
  };
}

/** Door-to-door choices for a lead list: every company with an active set-up (no client market to check). */
export async function loadLeadD2DChoices(db: Db): Promise<D2DChoices> {
  return { eligible: true, companies: await loadD2DCompanies(db) };
}

export const leadFileBase = (brand: Brand, date: string) => `HKR_PL${brand === "samsung" ? "-SAMSUNG" : ""}_${date}`;
