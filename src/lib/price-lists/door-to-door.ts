// Door-to-door prices in EUR for EU clients (Gabriel, Nov 18 2026), or in GBP for the UK (Dec 1 2026: a set-up has a currency;
// every *_eur amount below is in THAT currency — the field names stayed). Pure: unit-tested in door-to-door.test.ts.
// Per unit:  LOCAL = round((client USD price + shipping if it is in USD) ÷ rate)
//                    + bracket fee (by that LOCAL amount) + fixed fee + shipping if it is in the local currency
// The rate is the official EUR→USD (or GBP→USD) rate minus the company's spread (its bank's intermediation fee), editable before producing.
// Order-size charges (small orders, per-shipment fee) are not in the unit price: they print as notes under the list.

export type D2DCurrency = "EUR" | "GBP";
export const D2D_CURRENCIES: D2DCurrency[] = ["EUR", "GBP"];
export const curSymbol = (c: "USD" | D2DCurrency) => (c === "EUR" ? "€" : c === "GBP" ? "£" : "$");
export type D2DBracket = { up_to: number | null; eur: number };   // up_to inclusive; null = "and above" (amounts in the set-up's currency)
export type D2DConfig = {
  enabled: boolean;
  currency: D2DCurrency;             // the client pays in this currency (EUR for the EU, GBP for the UK)
  brackets: D2DBracket[];
  fixed_eur: number;                 // per unit, any price
  ship_amount: number;               // shipping Hong Kong → destination, per unit
  ship_currency: D2DCurrency | "USD"; // USD, or the set-up's own currency
  small_under: number | null;        // orders under N pcs …
  small_eur: number;                 // … pay this much more per unit
  shipment_eur: number;              // per shipment (e.g. customs clearance), any size
  fx_spread: number;                 // taken off the official rate (1.13 → 1.12 = 0.01)
};

export const EMPTY_D2D: D2DConfig = {
  enabled: false, currency: "EUR", brackets: [], fixed_eur: 0, ship_amount: 0, ship_currency: "EUR", small_under: null, small_eur: 0, shipment_eur: 0, fx_spread: 0,
};

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const num = (v: unknown, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

/** Reads a stored set-up (jsonb) safely: missing or bad values become 0 / empty. */
export function parseD2D(v: unknown): D2DConfig | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const brackets = (Array.isArray(o.brackets) ? o.brackets : [])
    .map((b) => ({ up_to: (b as D2DBracket).up_to === null || (b as D2DBracket).up_to === undefined || String((b as D2DBracket).up_to) === "" ? null : num((b as D2DBracket).up_to), eur: num((b as D2DBracket).eur) }))
    .sort((a, b) => (a.up_to ?? Infinity) - (b.up_to ?? Infinity));
  const currency: D2DCurrency = o.currency === "GBP" ? "GBP" : "EUR";   // set-ups before Dec 1 2026 are EUR
  return {
    enabled: o.enabled === true, currency, brackets, fixed_eur: num(o.fixed_eur), ship_amount: num(o.ship_amount),
    ship_currency: o.ship_currency === "USD" ? "USD" : currency,
    small_under: o.small_under === null || o.small_under === undefined || String(o.small_under) === "" ? null : Math.round(num(o.small_under)),
    small_eur: num(o.small_eur), shipment_eur: num(o.shipment_eur), fx_spread: num(o.fx_spread),
  };
}

/** The bracket fee for an amount in the set-up's currency: the first bracket whose upper limit (inclusive) is ≥ the amount; null limit = above. */
export function bracketFee(eur: number, brackets: D2DBracket[]): number {
  for (const b of brackets) if (b.up_to === null || eur <= b.up_to) return b.eur;
  return 0;
}

/** A rate to USD the screens accept (EUR ≈ 1.1, GBP ≈ 1.3). */
export const validRate = (r: number) => Number.isFinite(r) && r > 0.5 && r < 2.5;

/** The rate used: official EUR→USD (GBP→USD) minus the company's spread, 4 decimals. */
export const effectiveRate = (official: number, spread: number) => Math.round((official - spread) * 10000) / 10000;

/** One door-to-door unit price in the set-up's currency (EUR / GBP) from the client's USD list price. */
export function d2dUnitPrice(usd: number, cfg: D2DConfig, rate: number): number {
  if (!(rate > 0)) throw new Error("rate must be positive");
  const usdIn = usd + (cfg.ship_currency === "USD" ? cfg.ship_amount : 0);
  const local = r2(usdIn / rate);
  return r2(local + bracketFee(local, cfg.brackets) + cfg.fixed_eur + (cfg.ship_currency !== "USD" ? cfg.ship_amount : 0));
}

const fmt = (n: number, c: D2DCurrency) => `${curSymbol(c)}${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Lines printed under a door-to-door list (client-facing: never the company's name). */
export function d2dNotes(cfg: D2DConfig, rate: number, rateDate: string | null): string[] {
  const c = cfg.currency;
  const out = [`Door-to-door prices in ${c}: shipping from Hong Kong and import handling included.`,
    `Exchange rate used: 1 ${c} = ${rate.toFixed(4)} USD${rateDate ? ` (${rateDate})` : ""}.`];
  if (cfg.small_under && cfg.small_eur) out.push(`Orders under ${cfg.small_under} pcs: +${fmt(cfg.small_eur, c)} per unit.`);
  if (cfg.shipment_eur) out.push(`Customs clearance: +${fmt(cfg.shipment_eur, c)} per shipment.`);
  return out;
}
