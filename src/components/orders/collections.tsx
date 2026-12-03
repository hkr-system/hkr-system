"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { confirmCollection, deleteCollection, recordCollection, type ActionState } from "@/app/(app)/orders/actions";
import { FileUpload } from "@/components/orders/file-upload";
import { NativeSelect } from "@/components/native-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PAYMENT_TYPE_LABEL, money } from "@/lib/orders/constants";

// Money collected by an intermediary (Gabriel, Dec 3 2026): the intermediary has it, HKR has NOT received it. Never counted as
// received; a confirmed deposit lets the order be Deposit paid; the intermediary's USD settlement is a normal payment.
export type Collection = {
  id: string; type: "deposit" | "balance" | "other"; intermediary_id: string; amount_usd: number; original_currency: string;
  original_amount: number | null; fx_rate: number | null; fx_date: string | null; fx_source: string | null; collected_on: string | null;
  reference: string | null; notes: string | null; proof_file_id: string | null; status: "awaiting_confirmation" | "confirmed";
  settled_payment_id: string | null; created_at: string;
};
export type Im = { id: string; name: string };

const fmt = (n: number, c: string) => `${c} ${new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)}`;

export function CollectionsTable({ rows, intermediaries, isAdmin, settledOn }: {
  rows: Collection[]; intermediaries: Im[]; isAdmin: boolean; settledOn: Record<string, string>;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState("");
  if (!rows.length) return null;
  const name = (id: string) => intermediaries.find((i) => i.id === id)?.name ?? "the intermediary";
  const held = rows.filter((r) => r.status === "confirmed" && !r.settled_payment_id).reduce((t, r) => t + Number(r.amount_usd), 0);
  const run = (fn: () => Promise<ActionState>) => start(async () => { const r = await fn(); setError(r.error ?? ""); router.refresh(); });
  return (
    <div className="overflow-x-auto rounded-lg border border-amber-200" data-testid="collections">
      <p className="bg-amber-50/70 px-3 py-2 text-sm font-medium text-amber-900">
        Collected by the intermediary — not received by HKR{held > 0 ? ` · held now ${money(held)}` : ""}
      </p>
      <table className="w-full min-w-[640px] text-sm" data-tabular>
        <thead className="bg-muted/50 text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 text-left font-medium">Collected on</th>
            <th className="px-3 py-2 text-left font-medium">What</th>
            <th className="px-3 py-2 text-right font-medium">Covers (USD)</th>
            <th className="px-3 py-2 text-right font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => {
            const ok = c.status === "confirmed";
            return (
              <tr key={c.id} className="border-t align-top" data-testid="collection-row">
                <td className="px-3 py-2 whitespace-nowrap">{c.collected_on ?? <span className="text-xs text-amber-700">Not known</span>}</td>
                <td className="px-3 py-2">
                  <span className="font-medium">{PAYMENT_TYPE_LABEL[c.type]}</span> <span className="text-xs text-muted-foreground">· collected by {name(c.intermediary_id)}{c.reference ? ` · ${c.reference}` : ""}</span>
                  {c.original_amount ? (
                    <span className="block text-xs text-muted-foreground" data-testid="collection-original">
                      Client paid {fmt(Number(c.original_amount), c.original_currency)}
                      {c.fx_rate ? ` · rate ${Number(c.fx_rate)} USD per ${c.original_currency}${c.fx_date ? ` (${c.fx_date})` : ""}${c.fx_source ? ` · ${c.fx_source}` : ""}` : ""} — reference only
                    </span>
                  ) : null}
                  {c.proof_file_id ? <a href={`/api/files/${c.proof_file_id}`} target="_blank" rel="noreferrer" className="text-xs underline">proof</a> : null}
                  {c.notes ? <span className="block text-xs text-muted-foreground">{c.notes}</span> : null}
                </td>
                <td className="px-3 py-2 text-right">{money(c.amount_usd)}</td>
                <td className="px-3 py-2 text-right">
                  <div className="flex flex-wrap items-center justify-end gap-1">
                    <span className={`text-xs font-medium ${c.settled_payment_id ? "text-emerald-700" : ok ? "text-amber-800" : "text-amber-700"}`} data-testid="collection-status">
                      {c.settled_payment_id ? `Settled to HKR${settledOn[c.settled_payment_id] ? ` (${settledOn[c.settled_payment_id]})` : ""}` : ok ? "Confirmed · held by the intermediary" : "Awaiting confirmation"}
                    </span>
                    {isAdmin && !ok ? <Button size="xs" disabled={busy} onClick={() => run(() => confirmCollection(c.id))} data-testid="confirm-collection">Confirm</Button> : null}
                    {isAdmin ? <Button size="xs" variant="ghost" disabled={busy} onClick={() => { if (confirm("Delete this record?")) run(() => deleteCollection(c.id)); }}>Delete</Button> : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {error ? <p className="px-3 py-2 text-xs text-destructive" role="alert">{error}</p> : null}
    </div>
  );
}

export function CollectionForm({ orderId, accountId, accountCode, orderNumber, intermediaries, defaultIntermediary, dueDeposit }: {
  orderId: string; accountId: string; accountCode: string; orderNumber: string; intermediaries: Im[]; defaultIntermediary: string | null; dueDeposit: number;
}) {
  const [state, action, pending] = useActionState<ActionState, FormData>(recordCollection, {});
  const [type, setType] = useState<"deposit" | "balance" | "other">(dueDeposit > 0 ? "deposit" : "balance");
  const [cur, setCur] = useState("EUR");
  const [proof, setProof] = useState<string | null>(null);
  return (
    <form action={action} className="grid gap-3 rounded-md border border-amber-200 bg-amber-50/40 p-3 sm:grid-cols-3" data-testid="collection-form">
      <p className="text-sm sm:col-span-3"><span className="font-medium">Collected by the intermediary</span> — the client paid the intermediary; HKR has not received it yet. It does not count as received. Our invoice stays in USD and must reach HKR complete.</p>
      <input type="hidden" name="order_id" value={orderId} />
      <input type="hidden" name="account_id" value={accountId} />
      <input type="hidden" name="proof_file_id" value={proof ?? ""} />
      <div className="grid gap-1.5"><Label>Intermediary that has the money</Label>
        <NativeSelect name="intermediary_id" defaultValue={defaultIntermediary ?? ""} required aria-label="Intermediary">
          <option value="">Choose…</option>
          {intermediaries.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
        </NativeSelect>
      </div>
      <div className="grid gap-1.5"><Label>Type</Label>
        <NativeSelect name="type" value={type} onChange={(e) => setType(e.target.value as typeof type)} aria-label="Collected type">
          {Object.entries(PAYMENT_TYPE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </NativeSelect>
        {type === "balance" ? <span className="text-xs text-amber-800">The goods ship only when the USD reach Hong Kong.</span> : null}
      </div>
      <div className="grid gap-1.5"><Label>Part of our invoice it covers (US$)</Label><Input name="amount_usd" inputMode="decimal" required aria-label="Covers USD" /></div>
      <div className="grid gap-1.5"><Label>Client paid (currency)</Label>
        <NativeSelect name="original_currency" value={cur} onChange={(e) => setCur(e.target.value)} aria-label="Client paid currency">
          <option value="EUR">EUR</option><option value="GBP">GBP</option><option value="USD">USD</option>
        </NativeSelect>
      </div>
      <div className="grid gap-1.5"><Label>Client paid (amount, {cur})</Label><Input name="original_amount" inputMode="decimal" aria-label="Client paid amount" /></div>
      <div className="grid gap-1.5"><Label>Rate given by the intermediary (1 {cur} = … USD)</Label><Input name="fx_rate" inputMode="decimal" aria-label="Intermediary rate" /></div>
      <div className="grid gap-1.5"><Label>Rate date</Label><Input type="date" name="fx_date" aria-label="Rate date" /></div>
      <div className="grid gap-1.5"><Label>Where the rate comes from</Label><Input name="fx_source" placeholder="e.g. ABC's note on our invoice" aria-label="Rate source" /></div>
      <div className="grid gap-1.5"><Label>Client paid the intermediary on</Label><Input type="date" name="collected_on" aria-label="Collected on" />
        <span className="text-xs text-muted-foreground">Empty if not known.</span></div>
      <div className="grid gap-1.5"><Label>Reference</Label><Input name="reference" /></div>
      <div className="grid gap-1.5 sm:col-span-2"><Label>Note</Label><Input name="notes" placeholder="e.g. ABC holds it until the balance" /></div>
      <div className="grid gap-1.5"><Label>Proof file</Label>
        {proof ? <span className="text-xs text-emerald-700">Proof attached ✓</span> : (
          <FileUpload accountId={accountId} accountCode={accountCode} orderId={orderId} orderNumber={orderNumber}
            kinds={[type === "balance" ? "PP-BAL" : "PP-DEP"]} label="Attach proof" onUploaded={(id) => setProof(id)} />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-3">
        <Button type="submit" size="sm" variant="outline" disabled={pending} data-testid="record-collection">Record as collected by the intermediary</Button>
        {state.error ? <span className="text-sm text-destructive" role="alert">{state.error}</span> : null}
        {state.message ? <span className="text-sm text-emerald-700">{state.message}</span> : null}
      </div>
    </form>
  );
}
