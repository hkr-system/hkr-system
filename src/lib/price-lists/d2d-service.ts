import "server-only";
import type { createClient } from "@/lib/supabase/server";
import { d2dNotes, d2dUnitPrice, effectiveRate, parseD2D, validRate, type D2DConfig, type D2DCurrency } from "./door-to-door";
import { fmtDate, type OutMeta, type OutRow } from "./outputs";
import { getFxUsd, type FxRate } from "./fx";

type Db = Awaited<ReturnType<typeof createClient>>;
// currency: what the client pays in through that company (EUR, or GBP for the UK — Dec 1 2026); official = today's rate of it
export type D2DChoice = { id: string; name: string; currency: D2DCurrency; spread: number; official: FxRate | null; suggested: number | null };
export type D2DChoices = { eligible: boolean; companies: D2DChoice[] };

/** Every company with an active door-to-door set-up, with today's official rate of its currency − its spread. */
export async function loadD2DCompanies(db: Db): Promise<D2DChoice[]> {
  const [{ data: ims }, eur, gbp] = await Promise.all([db.from("intermediaries").select("id, name, d2d").order("name"), getFxUsd("EUR"), getFxUsd("GBP")]);
  return (ims ?? []).flatMap((i) => {
    const c = parseD2D(i.d2d);
    if (!c?.enabled) return [];
    const official = c.currency === "GBP" ? gbp : eur;
    return [{ id: i.id, name: i.name, currency: c.currency, spread: c.fx_spread, official, suggested: official ? effectiveRate(official.rate, c.fx_spread) : null }];
  });
}

/** For a client's price list: is it an EU client (the UK included), and which companies have a door-to-door set-up. */
export async function loadD2DChoices(db: Db, accountId: string | null): Promise<D2DChoices> {
  if (!accountId) return { eligible: false, companies: [] };
  const { data: acc } = await db.from("accounts").select("market").eq("id", accountId).maybeSingle();
  if (acc?.market !== "EU") return { eligible: false, companies: [] };
  return { eligible: true, companies: await loadD2DCompanies(db) };
}

/** The same list in EUR (or GBP), door to door via one company (its name is never put on the output). */
export async function d2dOutput(db: Db, viaId: string, rate: number, rows: OutRow[], meta: OutMeta)
  : Promise<{ rows: OutRow[]; meta: OutMeta; cfg: D2DConfig } | { error: string }> {
  if (!validRate(rate)) return { error: "Write a valid exchange rate to USD (e.g. 1.1200)." };
  const { data: im } = await db.from("intermediaries").select("d2d").eq("id", viaId).maybeSingle();
  const cfg = parseD2D(im?.d2d);
  if (!cfg?.enabled) return { error: "That company has no door-to-door set-up (Settings → Intermediaries & clearance)." };
  const today = new Date().toISOString().slice(0, 10);
  return {
    cfg,
    // the previous price goes through the same conversion, so ▼ / ▲ show the change of the list, not of the rate
    rows: rows.map((r) => ({
      ...r, price_usd: d2dUnitPrice(Number(r.price_usd), cfg, rate),
      ...(r.prev_price === undefined ? {} : { prev_price: r.prev_price === null ? null : d2dUnitPrice(Number(r.prev_price), cfg, rate) }),
    })),
    meta: { ...meta, currency: cfg.currency, terms: `${cfg.currency} · Door to door`, notes: d2dNotes(cfg, rate, fmtDate(today)) },
  };
}
