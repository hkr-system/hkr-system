"use server";

import { requireSection } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { d2dUnitPrice, parseD2D, validRate } from "@/lib/price-lists/door-to-door";
import { offerKey } from "@/lib/whatsapp/offer";

// EU / UK offer: every base price (no margin) converted door to door via the chosen company at the rate (Nov 24 2026), in that
// company's currency — EUR for Europe, GBP for the UK (Dec 1 2026). The fees stay on the server.
export async function offerD2DPrices(viaId: string, rate: number, currency: "EUR" | "GBP", brand: "iphone" | "samsung" = "iphone"): Promise<{ prices?: Record<string, number>; error?: string }> {
  await requireSection("whatsapp", ["admin", "bd"]);
  if (!validRate(rate)) return { error: `Write a valid ${currency} → USD rate.` };
  if (!/^[0-9a-f-]{36}$/.test(viaId)) return { error: "Choose the route." };
  const db = await createClient();
  const [{ data: rows, error }, { data: im }] = await Promise.all([
    db.rpc("offer_base_prices", { p_brand: brand === "samsung" ? "samsung" : "iphone" }),
    db.from("intermediaries").select("d2d").eq("id", viaId).maybeSingle(),
  ]);
  if (error) return { error: error.message };
  const cfg = parseD2D(im?.d2d);
  if (!cfg?.enabled) return { error: "That company has no door-to-door set-up (Settings → Intermediaries & clearance)." };
  if (cfg.currency !== currency) return { error: `That company's door-to-door set-up is in ${cfg.currency}, not ${currency}.` };
  return { prices: Object.fromEntries((rows ?? []).map((r) => [offerKey(r), d2dUnitPrice(Number(r.price_usd), cfg, rate)])) };
}
