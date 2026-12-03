"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import { setHistorical, setHistoricalBase } from "@/app/(app)/orders/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { money } from "@/lib/orders/constants";

// Historical orders (Gabriel, Dec 3 2026): no client list; the base price per line comes from the base list in force on the
// order date and can be corrected by hand (admin, specialist, the bd of the account) with a reason. No margin here.
export type BaseRow = {
  order_line_id: string; model: string; storage_gb: number; qty: number; unit_price_usd: number; base_price_usd: number | null;
  base_source: string | null; base_version: number | null; base_valid_from: string | null;
};
export type BaseChange = { id: string; line_label: string; before_usd: number | null; after_usd: number | null; reason: string; when: string; who: string };

export function HistoricalBases({ orderId, rows, changes, canEdit }: { orderId: string; rows: BaseRow[]; changes: BaseChange[]; canEdit: boolean }) {
  return (
    <div className="grid gap-3" data-testid="historical-bases">
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[560px] text-sm" data-tabular>
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Line</th>
              <th className="px-3 py-2 text-right font-medium">Qty</th>
              <th className="px-3 py-2 text-right font-medium">Sold at (invoice)</th>
              <th className="px-3 py-2 text-right font-medium">Base price</th>
              <th className="px-3 py-2 text-left font-medium">From</th>
            </tr>
          </thead>
          <tbody>{rows.map((r) => <Row key={r.order_line_id} orderId={orderId} r={r} canEdit={canEdit} />)}</tbody>
        </table>
      </div>
      {changes.length ? (
        <div className="grid gap-1" data-testid="base-changes">
          <p className="text-xs font-medium text-muted-foreground">Changes to base prices</p>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[560px] text-xs" data-tabular>
              <thead className="bg-muted/50 text-muted-foreground">
                <tr><th className="px-3 py-1.5 text-left font-medium">When (your time)</th><th className="px-3 py-1.5 text-left font-medium">Who</th>
                  <th className="px-3 py-1.5 text-left font-medium">Line</th><th className="px-3 py-1.5 text-right font-medium">Before → After</th>
                  <th className="px-3 py-1.5 text-left font-medium">Why</th></tr>
              </thead>
              <tbody>
                {changes.map((c) => (
                  <tr key={c.id} className="border-t">
                    <td className="px-3 py-1.5 whitespace-nowrap">{c.when}</td><td className="px-3 py-1.5">{c.who}</td><td className="px-3 py-1.5">{c.line_label}</td>
                    <td className="px-3 py-1.5 text-right whitespace-nowrap">{c.before_usd === null ? "none" : money(c.before_usd)} → {c.after_usd === null ? "none" : money(c.after_usd)}</td>
                    <td className="px-3 py-1.5">{c.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Row({ orderId, r, canEdit }: { orderId: string; r: BaseRow; canEdit: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState(r.base_price_usd === null ? "" : String(r.base_price_usd));
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const from = r.base_source === "typed" ? "Corrected by hand"
    : r.base_source === "base_at_date" ? `Base v${r.base_version}${r.base_valid_from ? ` (from ${r.base_valid_from})` : ""}`
    : r.base_source === "list" ? "Client list" : "No data";
  return (
    <tr className="border-t align-top" data-testid="base-row">
      <td className="px-3 py-2">{r.model} {r.storage_gb}GB
        {open ? (
          <span className="mt-1 flex flex-wrap items-center gap-2">
            <Input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" className="h-8 w-28 text-right" aria-label="Base price US$" autoFocus />
            <Input value={reason} onChange={(e) => setReason(e.target.value)} className="h-8 w-64" aria-label="Why" placeholder="Why? e.g. base list sent on 12 Oct" />
            <Button size="xs" disabled={busy} onClick={() => start(async () => {
              const res = await setHistoricalBase(orderId, r.order_line_id, price, reason);
              if (res.error) { setError(res.error); return; }
              setOpen(false); setReason(""); setError(""); router.refresh();
            })} data-testid="save-base">Save</Button>
            <Button size="xs" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          </span>
        ) : null}
        {error ? <span className="block text-xs text-destructive" role="alert">{error}</span> : null}
      </td>
      <td className="px-3 py-2 text-right">{r.qty}</td>
      <td className="px-3 py-2 text-right">{money(r.unit_price_usd)}</td>
      <td className="px-3 py-2 text-right" data-testid="base-price">{r.base_price_usd === null ? <span className="text-amber-700">No data</span> : money(r.base_price_usd)}</td>
      <td className="px-3 py-2">
        <span className="text-xs text-muted-foreground">{from}</span>
        {canEdit && !open ? <Button size="xs" variant="ghost" onClick={() => setOpen(true)} data-testid="edit-base" aria-label={`Correct the base price of ${r.model} ${r.storage_gb}GB`}><Pencil className="size-3" /></Button> : null}
      </td>
    </tr>
  );
}

/** Mark / unmark as historical (admin + account specialist). */
export function HistoricalToggle({ orderId, historical }: { orderId: string; historical: boolean }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState("");
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="outline" disabled={busy} data-testid="toggle-historical"
        onClick={() => {
          if (!historical && !confirm("Mark as historical? The lines stop being linked to the client's price list (prices stay); base prices come from the base list of the order date.")) return;
          start(async () => { const r = await setHistorical(orderId, !historical); setError(r.error ?? ""); router.refresh(); });
        }}>{historical ? "Unmark as historical" : "Mark as historical"}</Button>
      {error ? <span className="text-xs text-destructive" role="alert">{error}</span> : null}
    </span>
  );
}
