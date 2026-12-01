import "server-only";

// Official EUR → USD and GBP → USD reference rates of the European Central Bank (free, no key) through Frankfurter
// (frankfurter.dev). Cached by Next for 6 hours. Returns null when it cannot be reached: the screen then asks for the rate by hand.
export type FxRate = { rate: number; date: string };

export async function getFxUsd(from: "EUR" | "GBP"): Promise<FxRate | null> {
  const urls = [`https://api.frankfurter.dev/v1/latest?base=${from}&symbols=USD`, `https://api.frankfurter.app/latest?from=${from}&to=USD`];
  for (const url of urls) {
    try {
      const r = await fetch(url, { next: { revalidate: 21600 }, signal: AbortSignal.timeout(4000) });
      if (!r.ok) continue;
      const j = (await r.json()) as { date?: string; rates?: { USD?: number } };
      const rate = Number(j.rates?.USD);
      if (rate > 0.5 && rate < 2.5 && j.date) return { rate, date: j.date };
    } catch { /* try the next one */ }
  }
  return null;
}

export const getEurUsd = () => getFxUsd("EUR");
