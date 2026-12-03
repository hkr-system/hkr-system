"use client";

import { usdtPart } from "@/lib/orders/calc";
import { useActionState, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  addOrderNote, confirmPayment, deletePayment, loadImeis, recordPayment, saveShipping, setOrderStatus, setPaymentValueDate, type ActionState,
} from "@/app/(app)/orders/actions";
import { parseImeis } from "@/lib/orders/imei";
import {
  DELIVERY_SETUP_LABEL, DIFFERENCE_REASONS, ORDER_STATUSES, ORDER_STATUS_LABEL, PAYMENT_DRIVEN, PAYMENT_METHOD_LABEL, PAYMENT_METHODS_ONE,
  PAYMENT_TYPE_LABEL, money, nextStatus, type DeliverySetup, type OrderStatus, type PaymentMethod,
} from "@/lib/orders/constants";
import { FileUpload } from "@/components/orders/file-upload";
import { CollectionForm, CollectionsTable, type Collection, type Im } from "@/components/orders/collections";
import { NativeSelect } from "@/components/native-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EditLock } from "@/components/edit-lock";

export function StatusControls({ orderId, status, isAdmin }: { orderId: string; status: OrderStatus; isAdmin: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const next = nextStatus(status);
  const run = (s: OrderStatus) => start(async () => {
    setError(null);
    const r = await setOrderStatus(orderId, s);
    if (r.error) setError(r.error);
    router.refresh();
  });
  const byPayment = next ? PAYMENT_DRIVEN.includes(next) : false;
  return (
    <div className="grid gap-2" data-testid="status-controls">
      <div className="flex flex-wrap items-center gap-2">
        {next && !byPayment ? (
          <Button size="sm" disabled={pending} onClick={() => run(next)} data-testid="advance">Mark {ORDER_STATUS_LABEL[next]}</Button>
        ) : null}
        {next && byPayment ? (
          <span className="text-xs text-muted-foreground">Moves to {ORDER_STATUS_LABEL[next]} when an admin confirms the {next === "deposit_paid" ? "deposit" : "balance"}.</span>
        ) : null}
        {isAdmin ? (
          <NativeSelect value="" onChange={(e) => e.target.value && run(e.target.value as OrderStatus)} className="w-auto" aria-label="Set status (admin)" disabled={pending}>
            <option value="">Set status (admin)…</option>
            {ORDER_STATUSES.filter((s) => s !== status).map((s) => <option key={s} value={s}>{ORDER_STATUS_LABEL[s]}</option>)}
          </NativeSelect>
        ) : null}
      </div>
      {error ? <p className="text-sm text-destructive" role="alert" data-testid="status-error">{error}</p> : null}
    </div>
  );
}

type Payment = {
  id: string; type: "deposit" | "balance" | "other"; amount: number; currency: "USD" | "EUR"; method: PaymentMethod; received_at: string | null; created_at: string;
  reference: string | null; expected_amount: number | null; difference: number | null; difference_reason: string | null;
  status: "awaiting_confirmation" | "confirmed"; proof_file_id: string | null; notes: string | null;
  received_usd?: number | null; usdt_covers_usd?: number | null; usdt_fee_usd?: number | null; usdt_fee_lost_usd?: number | null;
  paid_by_intermediary_id?: string | null;
};

/** The day a payment was recorded, Hong Kong date (yyyy-mm-dd). */
function recordedOn(iso: string) {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Hong_Kong" });
}

// Bank value date (Dec 3 2026): empty = "Not verified yet". The admin writes it from the statement; on a payment waiting for
// confirmation the date goes with "Confirm credit", on a confirmed one it is saved when the box loses focus.
function ValueDate({ payment, onConfirmDate }: { payment: Payment; onConfirmDate: (d: string | null) => void }) {
  const router = useRouter();
  const [v, setV] = useState(payment.received_at ?? "");
  const [busy, start] = useTransition();
  const save = () => {
    if ((v || null) === payment.received_at) return;
    if (payment.status !== "confirmed") { onConfirmDate(v || null); return; }
    start(async () => { await setPaymentValueDate(payment.id, v || null); router.refresh(); });
  };
  return (
    <span className="grid gap-0.5">
      <Input type="date" value={v} disabled={busy} onChange={(e) => { setV(e.target.value); if (payment.status !== "confirmed") onConfirmDate(e.target.value || null); }}
        onBlur={save} className="h-7 w-36 text-xs" aria-label="Bank value date (admin)" data-testid="value-date" />
      {!v ? <span className="text-xs font-medium text-amber-700">Not verified yet</span> : null}
    </span>
  );
}

export type Ledger = { date: string; label: string; total: number; note: string | null };

export function PaymentsPanel({ orderId, accountId, accountCode, orderNumber, payments, isAdmin, defaultMethod, payCurrency, dueDeposit, dueBalance, showForm = true, ledger, usdtFeePct = 0.85,
  collections = [], intermediaries = [], orderIntermediary = null }: {
  orderId: string; accountId: string; accountCode: string; orderNumber: string; payments: Payment[]; isAdmin: boolean;
  defaultMethod: PaymentMethod; payCurrency: "USD" | "EUR"; dueDeposit: number; dueBalance: number; showForm?: boolean; ledger?: Ledger;
  usdtFeePct?: number; collections?: Collection[]; intermediaries?: Im[]; orderIntermediary?: Im | null;
}) {
  // what happened (Dec 3 2026): money received by HKR, or collected by the intermediary (held, not received)
  const [mode, setMode] = useState<"received" | "collected">("received");
  const imName = (id: string | null | undefined) => (id ? intermediaries.find((i) => i.id === id)?.name ?? "intermediary" : null);
  const settledOn = Object.fromEntries(payments.filter((p) => p.paid_by_intermediary_id).map((p) => [p.id, p.received_at ?? recordedOn(p.created_at)]));
  // mixed order (part USDT, part wire): a USDT payment brings the part it covers + the fee (Gabriel, Nov 4 2026)
  const mixed = defaultMethod === "mixed";
  const [method, setMethod] = useState<"wire" | "usdt">(defaultMethod === "usdt" ? "usdt" : "wire");
  const [covers, setCovers] = useState("");
  const router = useRouter();
  const [state, action, pending] = useActionState<ActionState, FormData>(recordPayment, {});
  const [type, setType] = useState<"deposit" | "balance" | "other">(dueDeposit > 0 ? "deposit" : "balance");
  const [amount, setAmount] = useState("");
  const [proof, setProof] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const due = type === "deposit" ? dueDeposit : type === "balance" ? dueBalance : null;
  const usdtMixed = mixed && method === "usdt";
  const split = usdtMixed && covers && amount ? usdtPart(Number(amount), Number(covers), usdtFeePct) : null;
  const diff = due !== null && amount ? (split ? split.applied : Number(amount)) - due : null;
  const reasonLabel = (k: string | null) => DIFFERENCE_REASONS.find(([v]) => v === k)?.[1] ?? "";
  const valueDates = useRef<Record<string, string | null>>({});

  return (
    <div className="grid gap-4" data-testid="payments">
      {/* account statement (Gabriel, Nov 3 2026): charge, received, running balance; proofs waiting for an admin are
          listed apart and do not lower the balance until confirmed */}
      <div className="overflow-x-auto rounded-lg border" data-testid="payment-ledger">
        <table className="w-full min-w-[640px] text-sm" data-tabular>
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Value date</th>
              <th className="px-3 py-2 text-left font-medium">Description</th>
              <th className="px-3 py-2 text-right font-medium">Charge</th>
              <th className="px-3 py-2 text-right font-medium">Received</th>
              <th className="px-3 py-2 text-right font-medium">Balance</th>
              <th className="px-3 py-2 text-right font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {ledger ? (
              <tr className="border-t">
                <td className="px-3 py-2 whitespace-nowrap">{ledger.date}</td>
                <td className="px-3 py-2"><span className="font-medium">{ledger.label}</span>{ledger.note ? <span className="block text-xs text-muted-foreground">{ledger.note}</span> : null}</td>
                <td className="px-3 py-2 text-right">{money(ledger.total, payCurrency)}</td>
                <td className="px-3 py-2 text-right text-muted-foreground">—</td>
                <td className="px-3 py-2 text-right font-medium">{money(ledger.total, payCurrency)}</td>
                <td className="px-3 py-2" />
              </tr>
            ) : null}
            {(() => {
              const day = (p: Payment) => p.received_at ?? recordedOn(p.created_at);
              const sorted = [...payments].sort((a, b) => (a.status === b.status ? day(a).localeCompare(day(b)) : a.status === "confirmed" ? -1 : 1));
              // running balance after each confirmed payment
              const balances = sorted.reduce<number[]>((acc, p, i) => {
                const prev = i ? acc[i - 1] : ledger?.total ?? 0;
                acc.push(p.status === "confirmed" ? Math.round((prev - Number(p.amount)) * 100) / 100 : prev);
                return acc;
              }, []);
              return sorted.map((p, i) => {
                const ok = p.status === "confirmed";
                const bal = balances[i];
                return (
                  <tr key={p.id} className={`border-t ${ok ? "" : "bg-amber-50/50"}`} data-testid="payment-row">
                    <td className="px-3 py-2 whitespace-nowrap align-top" data-testid="payment-date">
                      {isAdmin ? <ValueDate payment={p} onConfirmDate={(d) => (valueDates.current[p.id] = d)} />
                        : p.received_at ?? <span className="text-xs font-medium text-amber-700">Not verified yet</span>}
                      <span className="block text-xs text-muted-foreground">recorded {recordedOn(p.created_at)}</span>
                    </td>
                    <td className="px-3 py-2 align-top">
                      <span className="font-medium">{PAYMENT_TYPE_LABEL[p.type]}</span>
                      <span className="text-xs text-muted-foreground"> · {PAYMENT_METHOD_LABEL[p.method]}{p.reference ? ` · ${p.reference}` : ""}</span>
                      {p.paid_by_intermediary_id ? <span className="block text-xs text-muted-foreground" data-testid="settlement">Settlement from {imName(p.paid_by_intermediary_id)}</span> : null}
                      {p.usdt_covers_usd != null ? (
                        <span className="block text-xs text-muted-foreground" data-testid="usdt-split">
                          Received {money(p.received_usd ?? p.amount, p.currency)} in USDT · covers {money(p.usdt_covers_usd, p.currency)} + fee {money(p.usdt_fee_usd ?? 0, p.currency)}
                          {Number(p.usdt_fee_lost_usd) > 0 ? <span className="text-destructive"> · fee not received {money(p.usdt_fee_lost_usd, p.currency)} = financial loss</span> : null}
                        </span>
                      ) : null}
                      {p.proof_file_id ? <a href={`/api/files/${p.proof_file_id}`} target="_blank" rel="noreferrer" className="ml-2 text-xs underline">proof</a> : null}
                      {p.difference !== null && Number(p.difference) !== 0 ? (
                        <span className={`block text-xs ${Number(p.difference) < 0 ? "text-destructive" : "text-amber-700"}`}>
                          difference vs due {money(p.difference, p.currency)}{p.difference_reason ? ` (${reasonLabel(p.difference_reason)})` : ""}
                        </span>
                      ) : null}
                      {p.notes ? <span className="block text-xs text-muted-foreground">{p.notes}</span> : null}
                    </td>
                    <td className="px-3 py-2 text-right align-top text-muted-foreground">—</td>
                    <td className={`px-3 py-2 text-right align-top ${ok ? "font-medium text-emerald-700" : "text-amber-800 italic"}`}>
                      {ok ? money(p.amount, p.currency) : `(${money(p.amount, p.currency)})`}
                    </td>
                    <td className="px-3 py-2 text-right align-top">{ok ? money(bal, payCurrency) : <span className="text-xs text-muted-foreground">not yet</span>}</td>
                    <td className="px-3 py-2 text-right align-top">
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        <span className={`text-xs font-medium ${ok ? "text-emerald-700" : "text-amber-700"}`}>{ok ? "Confirmed" : "Awaiting confirmation"}</span>
                        {isAdmin && !ok ? (
                          <Button size="xs" disabled={busy} data-testid="confirm-payment"
                            onClick={() => start(async () => { await confirmPayment(p.id, null, valueDates.current[p.id] ?? p.received_at); router.refresh(); })}>Confirm credit</Button>
                        ) : null}
                        {isAdmin ? (
                          <Button size="xs" variant="ghost" disabled={busy}
                            onClick={() => { if (confirm("Delete this payment record?")) start(async () => { await deletePayment(p.id); router.refresh(); }); }}>Delete</Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              });
            })()}
            {!payments.length ? <tr className="border-t"><td colSpan={6} className="px-3 py-3 text-muted-foreground">No payments recorded yet.</td></tr> : null}
          </tbody>
          {ledger ? (() => {
            const got = payments.filter((p) => p.status === "confirmed").reduce((t, p) => t + Number(p.amount), 0);
            const due = Math.max(0, Math.round((ledger.total - got) * 100) / 100);
            return (
              <tfoot className="border-t-2">
                <tr className="font-semibold">
                  <td className="px-3 py-2" colSpan={2}>{due > 0 ? `Balance still due${orderIntermediary ? ` (from ${orderIntermediary.name})` : ""}` : "Paid in full"}</td>
                  <td className="px-3 py-2 text-right">{money(ledger.total, payCurrency)}</td>
                  <td className="px-3 py-2 text-right text-emerald-700">{money(got, payCurrency)}</td>
                  <td className={`px-3 py-2 text-right ${due > 0 ? "text-red-700" : "text-emerald-700"}`} data-testid="ledger-due">{money(due, payCurrency)}</td>
                  <td className="px-3 py-2" />
                </tr>
              </tfoot>
            );
          })() : null}
        </table>
      </div>

      <CollectionsTable rows={collections} intermediaries={intermediaries} isAdmin={isAdmin} settledOn={settledOn} />

      {showForm && intermediaries.length ? (
        <div className="flex flex-wrap gap-2 text-sm" role="radiogroup" aria-label="What happened" data-testid="payment-mode">
          {([["received", "Payment received by HKR"], ["collected", "Collected by the intermediary (not received yet)"]] as const).map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={mode === k} onClick={() => setMode(k)}
              className={`rounded-full border px-3 py-1 ${mode === k ? "bg-foreground text-background" : ""}`}>{l}</button>
          ))}
        </div>
      ) : null}
      {showForm && mode === "collected" ? (
        <CollectionForm orderId={orderId} accountId={accountId} accountCode={accountCode} orderNumber={orderNumber}
          intermediaries={intermediaries} defaultIntermediary={orderIntermediary?.id ?? null} dueDeposit={dueDeposit} />
      ) : null}
      {showForm && mode === "received" ? <form action={action} className="grid gap-3 rounded-md bg-muted/40 p-3 sm:grid-cols-3" data-testid="payment-form">
        <p className="text-sm font-medium sm:col-span-3">Record a payment proof (SOP P3)</p>
        <input type="hidden" name="order_id" value={orderId} />
        <input type="hidden" name="account_id" value={accountId} />
        <input type="hidden" name="proof_file_id" value={proof ?? ""} />
        <div className="grid gap-1.5"><Label>Type</Label>
          <NativeSelect name="type" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            {Object.entries(PAYMENT_TYPE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </NativeSelect>
        </div>
        <div className="grid gap-1.5"><Label>Amount on the proof ({payCurrency})</Label>
          <Input name="amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
          {due !== null && !usdtMixed ? <span className="text-xs text-muted-foreground">Due: {money(due, payCurrency)}{diff !== null && Math.abs(diff) > 0.004 ? ` · difference ${money(diff, payCurrency)}` : ""}</span> : null}
        </div>
        <div className="grid gap-1.5"><Label>Method</Label>
          <NativeSelect name="method" value={method} onChange={(e) => setMethod(e.target.value as "wire" | "usdt")}>
            {PAYMENT_METHODS_ONE.map((k) => <option key={k} value={k}>{PAYMENT_METHOD_LABEL[k]}</option>)}
          </NativeSelect>
          {mixed ? <span className="text-xs text-muted-foreground">Mixed order: record the USDT part and the wire part as two payments.</span> : null}
        </div>
        {usdtMixed ? (
          <div className="grid gap-1.5 rounded-md border border-dashed bg-background p-2 sm:col-span-3" data-testid="usdt-covers">
            <Label>Part of the invoice this USDT payment covers (US$)</Label>
            <div className="flex flex-wrap items-center gap-3">
              <Input name="usdt_covers" inputMode="decimal" value={covers} onChange={(e) => setCovers(e.target.value)} className="w-36" placeholder={due ? String(due) : ""} required />
              {covers ? <span className="text-sm">Expected in USDT: <b data-testid="usdt-expected">{money(usdtPart(Number(covers), Number(covers), usdtFeePct).expected, payCurrency)}</b> ({money(Number(covers), payCurrency)} + {usdtFeePct} %)</span> : null}
            </div>
            {split ? (
              <span className={`text-xs ${split.feeLost > 0 ? "text-destructive" : "text-emerald-700"}`} data-testid="usdt-check">
                {split.feeLost > 0
                  ? `The fee did not arrive complete: ${money(split.feeLost, payCurrency)} will be a financial loss (not asked from the client).`
                  : "Complete: the part covered + the fee arrived."}
                {due !== null && split.applied < Number(covers) - 0.004 ? ` · ${money(Number(covers) - split.applied, payCurrency)} of the part covered is still due.` : ""}
              </span>
            ) : null}
          </div>
        ) : null}
        {orderIntermediary || collections.length ? (
          <div className="grid gap-1.5"><Label>Paid by</Label>
            <NativeSelect name="paid_by_intermediary_id" defaultValue={orderIntermediary?.id ?? ""} aria-label="Paid by">
              <option value="">The client, directly</option>
              {intermediaries.map((i) => <option key={i.id} value={i.id}>{i.name} (settlement)</option>)}
            </NativeSelect>
            <span className="text-xs text-muted-foreground">A settlement must cover what is still due in USD; any shortfall is owed by the intermediary.</span>
          </div>
        ) : null}
        <div className="grid gap-1.5"><Label>Bank value date (if known)</Label><Input type="date" name="received_at" defaultValue="" aria-label="Bank value date" />
          <span className="text-xs text-muted-foreground">Empty = “Not verified yet”; the admin writes it from the statement.</span></div>
        <div className="grid gap-1.5"><Label>Reference (MT103 / TXID)</Label><Input name="reference" /></div>
        <div className="grid gap-1.5"><Label>Reason of a difference</Label>
          <NativeSelect name="difference_reason" defaultValue="">
            <option value="">—</option>
            {DIFFERENCE_REASONS.filter(([k]) => k !== "none").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </NativeSelect>
        </div>
        <div className="grid gap-1.5 sm:col-span-2"><Label>Note</Label><Input name="notes" placeholder="e.g. charges SHA, wallet checked on Tronscan" /></div>
        <div className="grid gap-1.5"><Label>Proof file</Label>
          {proof ? <span className="text-xs text-emerald-700">Proof attached ✓</span> : (
            <FileUpload accountId={accountId} accountCode={accountCode} orderId={orderId} orderNumber={orderNumber}
              kinds={[type === "balance" ? "PP-BAL" : "PP-DEP"]} label="Attach proof" onUploaded={(id) => setProof(id)} />
          )}
        </div>
        <div className="flex items-center gap-3 sm:col-span-3">
          <Button type="submit" size="sm" variant="outline" disabled={pending}>Record payment</Button>
          {state.error ? <span className="text-sm text-destructive" role="alert">{state.error}</span> : null}
          {state.message ? <span className="text-sm text-emerald-700">{state.message}</span> : null}
          <span className="text-xs text-muted-foreground">Never tell the client “received” before an admin confirms the credit.</span>
        </div>
      </form> : null}
    </div>
  );
}

export function ShippingPanel({ orderId, accountId, accountCode, orderNumber, courier, tracking, eta, setup, imeiCount, labelOk, balanceOk }: {
  orderId: string; accountId: string; accountCode: string; orderNumber: string; courier: string | null; tracking: string | null;
  eta: string | null; setup: DeliverySetup; imeiCount: number; labelOk: boolean; balanceOk: boolean;
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState<ActionState, FormData>(saveShipping, {});
  const [imeiMsg, setImeiMsg] = useState<{ ok?: string; error?: string; detail?: string }>({});

  async function readFileText(file: File) {
    if (/\.xlsx$/i.test(file.name)) {
      const { readSheet } = await import("read-excel-file/browser");
      const rows = await readSheet(file);
      return rows.map((r) => r.map((c) => (c === null || c === undefined ? "" : typeof c === "number" ? c.toFixed(0) : String(c))).join(" ")).join("\n");
    }
    return file.text();
  }

  async function onImeiFile(_fileId: string, file: File) {
    const text = await readFileText(file);
    const local = parseImeis(text);
    const r = await loadImeis(orderId, text);
    if (r.error) { setImeiMsg({ error: r.error }); return; }
    const bad = local.badCheckDigit.length + local.wrongLength.length;
    setImeiMsg({
      ok: `${r.added} IMEIs loaded into the IMEI master.`,
      detail: [
        r.duplicates?.length ? `${r.duplicates.length} already in the master (not loaded again): ${r.duplicates.slice(0, 5).join(", ")}${r.duplicates.length > 5 ? "…" : ""}` : "",
        bad ? `${bad} invalid numbers ignored: ${[...local.badCheckDigit, ...local.wrongLength].slice(0, 5).join(", ")}${bad > 5 ? "…" : ""}` : "",
        local.repeated.length ? `${local.repeated.length} repeated in the file.` : "",
      ].filter(Boolean).join(" · "),
    });
    router.refresh();
  }

  return (
    <div className="grid gap-4" data-testid="shipping">
      <ul className="grid gap-1 text-sm">
        <li className={balanceOk ? "text-emerald-700" : "text-muted-foreground"}>{balanceOk ? "✓" : "○"} Balance confirmed by an admin</li>
        <li className={imeiCount ? "text-emerald-700" : "text-muted-foreground"}>{imeiCount ? "✓" : "○"} IMEI list loaded ({imeiCount} units)</li>
        <li className={labelOk ? "text-emerald-700" : "text-muted-foreground"}>{labelOk ? "✓" : "○"} {setup === "client_label" ? "Client label uploaded" : "Courier booked"}</li>
        <li className={tracking ? "text-emerald-700" : "text-muted-foreground"}>{tracking ? "✓" : "○"} AWB / tracking entered</li>
      </ul>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label>IMEI list from Hong Kong (xlsx, csv or txt)</Label>
          <FileUpload accountId={accountId} accountCode={accountCode} orderId={orderId} orderNumber={orderNumber} kinds={["IMEI"]}
            label="Upload IMEI list" onUploaded={onImeiFile} testId="imei-upload" />
          {imeiMsg.error ? <p className="text-xs text-destructive" role="alert">{imeiMsg.error}</p> : null}
          {imeiMsg.ok ? <p className="text-xs text-emerald-700" data-testid="imei-result">{imeiMsg.ok}</p> : null}
          {imeiMsg.detail ? <p className="text-xs text-amber-700">{imeiMsg.detail}</p> : null}
        </div>
        {setup === "client_label" ? (
          <div className="grid gap-1.5">
            <Label>Client label</Label>
            <FileUpload accountId={accountId} accountCode={accountCode} orderId={orderId} orderNumber={orderNumber} kinds={["LABEL"]} label="Upload label" testId="label-upload" />
          </div>
        ) : null}
      </div>
      <EditLock><form action={action} className="grid gap-3 sm:grid-cols-4" data-testid="shipping-form">
        <input type="hidden" name="order_id" value={orderId} />
        <div className="grid gap-1.5"><Label>Delivery set-up</Label>
          <NativeSelect name="delivery_setup" defaultValue={setup}>
            {Object.entries(DELIVERY_SETUP_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </NativeSelect>
        </div>
        <div className="grid gap-1.5"><Label>Courier</Label><Input name="courier" defaultValue={courier ?? ""} placeholder="DHL, UPS, FedEx…" /></div>
        <div className="grid gap-1.5"><Label>AWB / tracking</Label><Input name="tracking" defaultValue={tracking ?? ""} /></div>
        <div className="grid gap-1.5"><Label>ETA</Label><Input type="date" name="eta_date" defaultValue={eta ?? ""} /></div>
        <div className="flex items-center gap-3 sm:col-span-4">
          <Button type="submit" size="sm" variant="outline" disabled={pending}>Save shipping details</Button>
          {state.error ? <span className="text-sm text-destructive" role="alert">{state.error}</span> : null}
          {state.message ? <span className="text-sm text-emerald-700">{state.message}</span> : null}
        </div>
      </form></EditLock>
    </div>
  );
}

export function NoteForm({ orderId, accountId }: { orderId: string; accountId: string }) {
  const [count, setCount] = useState(0);
  const [state, action, pending] = useActionState<ActionState, FormData>(async (p, fd) => {
    const r = await addOrderNote(p, fd);
    if (r.ok) setCount((c) => c + 1);
    return r;
  }, {});
  return (
    <form action={action} className="grid gap-2" key={count}>
      <input type="hidden" name="order_id" value={orderId} />
      <input type="hidden" name="account_id" value={accountId} />
      <Textarea name="body" rows={2} placeholder="e.g. Client confirmed the delivery address in the group" />
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" variant="outline" disabled={pending}>Add note</Button>
        {state.error ? <span className="text-sm text-destructive">{state.error}</span> : null}
      </div>
    </form>
  );
}
