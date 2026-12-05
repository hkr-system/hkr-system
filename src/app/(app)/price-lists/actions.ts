"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { FILES_BUCKET } from "@/lib/files";
import { parseSheetRows, modelKey, type ParsedRow } from "@/lib/price-lists/models";
import { isBrand, type Brand } from "@/lib/brands";
import { applyCombined, extraDecision, rmaDecision, type EngineInputs } from "@/lib/price-lists/engine";
import { listFileBase, toXlsx } from "@/lib/price-lists/outputs";
import { toPdf } from "@/lib/price-lists/outputs-pdf";
import { loadEngineParams, loadListDoc, loadLogo } from "@/lib/price-lists/service";
import { parseD2D, validRate } from "@/lib/price-lists/door-to-door";

export type PlState = { ok?: boolean; error?: string; message?: string };
export type ParseState = PlState & { rows?: (ParsedRow & { hasSku: boolean })[]; problems?: string[]; fileName?: string };
const brandFrom = (v: unknown): Brand => (isBrand(v) ? v : "iphone");

const PREPARERS = ["admin", "account_specialist"] as const;

function friendly(e: { code?: string; message: string }) {
  if (e.code === "42501" && !/admin|approved|rails|base/i.test(e.message)) return "You do not have access to do this.";
  return e.message;
}
function refresh(accountId?: string | null, listId?: string) {
  revalidatePath("/price-lists");
  if (listId) revalidatePath(`/price-lists/${listId}`);
  if (accountId) revalidatePath(`/accounts/${accountId}`);
}

// ---------------------------------------------------------------------------
// Base list (admin): read the iPhonePrices xlsx → preview → save as a new version
// ---------------------------------------------------------------------------
export async function parseBaseFile(_p: ParseState, fd: FormData): Promise<ParseState> {
  await requireRole(["admin"]);
  const file = fd.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose the xlsx file first." };
  if (file.size > 2_000_000) return { error: "The file is larger than 2 MB." };
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(Buffer.from(await file.arrayBuffer()) as unknown as ArrayBuffer); }
  catch { return { error: "The file could not be read. Save it as .xlsx and try again." }; }
  const ws = wb.worksheets[0];
  if (!ws) return { error: "The file has no sheet." };
  const rows: unknown[][] = [];
  ws.eachRow({ includeEmpty: true }, (r) => {
    rows.push([1, 2, 3].map((i) => {
      const v = r.getCell(i).value as unknown;
      if (v && typeof v === "object" && "result" in (v as object)) return (v as { result: unknown }).result;
      if (v && typeof v === "object" && "richText" in (v as object)) return (v as { richText: { text: string }[] }).richText.map((t) => t.text).join("");
      return v;
    }));
  });
  const parsed = parseSheetRows(rows, brandFrom(fd.get("brand")));
  const db = await createClient();
  const { data: skus } = await db.from("skus").select("model, storage_gb");
  const have = new Set((skus ?? []).map((s) => modelKey(s.model, s.storage_gb)));
  return { ok: true, fileName: file.name, problems: parsed.problems, rows: parsed.rows.map((r) => ({ ...r, hasSku: have.has(modelKey(r.model, r.storage_gb)) })) };
}

type BaseRowInput = { model: string; storage_gb: number; note: string | null; price: number };

export async function saveBaseList(rowsJson: string, sourceFile: string | null, validFrom: string | null, brandIn: Brand = "iphone"): Promise<PlState> {
  await requireRole(["admin"]);
  let rows: BaseRowInput[];
  try { rows = JSON.parse(rowsJson); } catch { return { error: "The prices could not be read." }; }
  rows = (Array.isArray(rows) ? rows : []).map((r) => ({
    model: String(r.model ?? "").trim(), storage_gb: Math.round(Number(r.storage_gb)), note: r.note ? String(r.note).trim() : null,
    price: Math.round(Number(r.price) * 100) / 100,
  })).filter((r) => r.model);
  if (!rows.length) return { error: "There are no prices to save." };
  const bad = rows.find((r) => !(r.storage_gb > 0) || !(r.price > 0));
  if (bad) return { error: `${bad.model}: GB and price must be numbers above 0.` };
  const keys = new Set<string>();
  for (const r of rows) { const k = modelKey(r.model, r.storage_gb); if (keys.has(k)) return { error: `${r.model} ${r.storage_gb}GB appears twice.` }; keys.add(k); }

  const db = await createClient();
  const { data: list, error } = await db.from("price_lists")
    .insert({ account_id: null, brand: brandFrom(brandIn), source_file: sourceFile, valid_from: validFrom || new Date().toISOString().slice(0, 10) })
    .select("id, version").single();
  if (error) return { error: friendly(error) };
  const { error: re } = await db.from("price_list_rows").insert(rows.map((r, i) => ({
    price_list_id: list.id, model: r.model, storage_gb: r.storage_gb, note: r.note, price_usd: r.price, sort_order: i,
  })));
  if (re) { await db.from("price_lists").delete().eq("id", list.id); return { error: friendly(re) }; }
  const { error: ae } = await db.from("price_lists").update({ status: "approved" }).eq("id", list.id);
  if (ae) return { error: friendly(ae) };
  refresh(null, list.id);
  redirect(`/price-lists/${list.id}`);
}

// ---------------------------------------------------------------------------
// Client lists
// ---------------------------------------------------------------------------
export async function prepareList(accountId: string, brandIn: Brand = "iphone"): Promise<PlState> {
  const brand = brandFrom(brandIn);
  const user = await requireRole(PREPARERS);
  const db = await createClient();
  const [{ data: inputs, error: ie }, params] = await Promise.all([
    db.rpc("price_engine_inputs", { p_account: accountId }), loadEngineParams(db),
  ]);
  if (ie) return { error: friendly(ie) };
  const i = inputs as unknown as EngineInputs;
  const rma = rmaDecision(i, params);
  const extra = extraDecision(i, params);
  const applied = applyCombined(rma.value, extra.value, params);
  const engine = {
    at: new Date().toISOString(), by: user.id, inputs: i,
    params: { rmaFloor: params.rmaFloor, rmaDefault: params.rmaDefault, rmaCap: params.rmaCap, extraStep: params.extraStep, extraMax: params.extraMax, combinedMax: params.combinedMax },
    rma: { value: rma.value, case: rma.case, ratio: rma.ratio, cost: rma.cost, lines: rma.lines },
    extra: { value: extra.value, case: extra.case, score: extra.score, signals: extra.signals, lines: extra.lines },
    trimmed: applied.extra !== extra.value,
  };
  const { data: id, error } = await db.rpc("price_list_create_draft", {
    p_account: accountId, p_rma: applied.rma, p_extra: applied.extra, p_engine: engine as never, p_brand: brand,
  });
  if (error) return { error: friendly(error) };
  refresh(accountId, id as string);
  redirect(`/price-lists/${id}`);
}

export async function setPercentages(_p: PlState, fd: FormData): Promise<PlState> {
  await requireRole(["admin"]);
  const id = String(fd.get("id") ?? "");
  const rma = Number(String(fd.get("rma_c") ?? "").replace(",", "."));
  const extra = Number(String(fd.get("extra_c") ?? "").replace(",", "."));
  if (!Number.isFinite(rma) || !Number.isFinite(extra) || rma < 0 || extra < 0) return { error: "Write both percentages as numbers (e.g. 1.25)." };
  if (rma + extra > 10) return { error: "RMA_c + Extra_c above 10 % looks like a typing mistake." };
  const db = await createClient();
  const { error } = await db.rpc("price_list_set_percentages", { p_list: id, p_rma: rma, p_extra: extra, p_note: String(fd.get("note") ?? "") || undefined });
  if (error) return { error: friendly(error) };
  const { data } = await db.from("price_lists").select("account_id").eq("id", id).maybeSingle();
  refresh(data?.account_id, id);
  return { ok: true, message: "Prices recalculated with your percentages." };
}

export async function removeRow(rowId: string, listId: string): Promise<PlState> {
  await requireRole(PREPARERS);
  const db = await createClient();
  const { error } = await db.from("price_list_rows").delete().eq("id", rowId).eq("price_list_id", listId);
  if (error) return { error: friendly(error) };
  refresh(null, listId);
  return { ok: true };
}

export async function deleteDraft(listId: string): Promise<PlState> {
  await requireRole(PREPARERS);
  const db = await createClient();
  const { data, error } = await db.from("price_lists").delete().eq("id", listId).eq("status", "draft").select("account_id").maybeSingle();
  if (error) return { error: friendly(error) };
  if (!data) return { error: "Only a draft can be deleted." };
  refresh(data.account_id);
  redirect(data.account_id ? `/accounts/${data.account_id}?tab=price-lists` : "/price-lists");
}

// Approve (admin): the previous version is superseded; the Excel and PDF are filed as [code]_PL_yyyy-mm-dd (SOP P7).
export async function approveList(listId: string): Promise<PlState> {
  await requireRole(["admin"]);
  const db = await createClient();
  const { data: l, error } = await db.from("price_lists").update({ status: "approved" }).eq("id", listId).eq("status", "draft")
    .select("account_id, valid_from, brand").maybeSingle();
  if (error) return { error: friendly(error) };
  if (!l) return { error: "Only a draft can be approved." };
  if (!l.account_id) { refresh(null, listId); return { ok: true, message: "Approved." }; }

  const doc = await loadListDoc(db, listId);
  if (!doc) return { ok: true, message: "Approved." };
  const base = listFileBase(doc.code, l.valid_from, l.brand);
  const [xlsx, pdf] = await Promise.all([toXlsx(doc.rows, doc.meta), loadLogo().then((logo) => toPdf(doc.rows, doc.meta, logo))]);
  for (const [ext, body, mime] of [["xlsx", xlsx, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"], ["pdf", pdf, "application/pdf"]] as const) {
    const path = `${l.account_id}/pricelists/${base}.${ext}`;
    const { error: ue } = await db.storage.from(FILES_BUCKET).upload(path, body, { contentType: mime, upsert: true });
    if (ue) return { ok: true, message: `Approved, but the ${ext} could not be filed: ${ue.message}` };
    const { data: existing } = await db.from("files").select("id").eq("storage_path", path).maybeSingle();
    if (!existing) {
      await db.from("files").insert({
        account_id: l.account_id, owner_table: "price_lists", owner_id: listId, kind: "PL",
        storage_path: path, file_name: `${base}.${ext}`, mime_type: mime, size_bytes: body.length,
      });
    }
  }
  refresh(l.account_id, listId);
  return { ok: true, message: `Approved. ${base}.xlsx and .pdf are in the account files; the client sees the prices in the portal.` };
}

// ---------------------------------------------------------------------------
// Adjusted prices on a draft client list (Gabriel, Nov 3 2026). The database stamps who/when, keeps the engine price and
// refuses a specialist's price below the floor (SOP 5.5: below the floor the SD decides).
// ---------------------------------------------------------------------------
export async function savePrices(listId: string, changes: { id: string; price: number }[], remember: string[] = []): Promise<PlState> {
  await requireRole(PREPARERS);
  const db = await createClient();
  const { data: l } = await db.from("price_lists").select("account_id, status").eq("id", listId).maybeSingle();
  if (!l || !l.account_id) return { error: "Price list not found." };
  if (l.status !== "draft") return { error: "Only a draft can be changed: prepare a new list." };
  let n = 0;
  for (const c of changes) {
    if (!(c.price >= 0)) return { error: "Every price must be a number." };
    const { error } = await db.from("price_list_rows").update({ price_usd: Math.round(c.price * 100) / 100 }).eq("id", c.id).eq("price_list_id", listId);
    if (error) { refresh(l.account_id, listId); return { error: friendly(error) + (n ? ` (${n} prices were saved before it.)` : "") }; }
    n++;
  }
  // "Remember for this client": price − base of the row becomes the client's rule (fixed US$ per model + GB)
  let k = 0;
  for (const id of remember) {
    const { error } = await db.rpc("price_rule_remember", { p_row: id });
    if (error) { refresh(l.account_id, listId); return { error: friendly(error) }; }
    k++;
  }
  refresh(l.account_id, listId);
  const parts = [n ? `${n} price${n === 1 ? "" : "s"} saved` : "", k ? `${k} rule${k === 1 ? "" : "s"} remembered for this client` : ""].filter(Boolean);
  return { ok: true, message: parts.length ? parts.join(" · ") + "." : "Nothing changed." };
}

// ---------------------------------------------------------------------------
// Client price rules (Gabriel, Nov 3 2026): fixed US$ over the base per model + GB, admin + specialist
// ---------------------------------------------------------------------------
export async function saveRules(accountId: string, rules: { id?: string; model: string; storage_gb: number; increment: number; note?: string | null }[],
  deleted: string[]): Promise<PlState> {
  await requireRole(PREPARERS);
  const db = await createClient();
  for (const r of rules) {
    if (!r.model || !(r.storage_gb > 0) || !Number.isFinite(r.increment)) return { error: "Each rule needs a model, GB and an amount in US$." };
  }
  if (deleted.length) {
    const { error } = await db.from("account_price_rules").delete().eq("account_id", accountId).in("id", deleted);
    if (error) return { error: friendly(error) };
  }
  for (const r of rules) {
    const row = { account_id: accountId, model: r.model, storage_gb: r.storage_gb, increment_usd: Math.round(r.increment * 100) / 100, note: r.note || null };
    const { error } = r.id
      ? await db.from("account_price_rules").update(row).eq("id", r.id).eq("account_id", accountId)
      : await db.from("account_price_rules").upsert(row, { onConflict: "account_id,model,storage_gb" });
    if (error) return { error: friendly(error) };
  }
  refresh(accountId);
  return { ok: true, message: "Rules saved. They apply the next time a list is prepared." };
}

// "Mark as sent" (Gabriel, Nov 18 2026): the client received this version — so we always know which list each client has.
const CHANNELS = ["whatsapp", "email", "portal", "in_person", "other"] as const;
export async function markListSent(listId: string, sentOn: string, channel: string, note: string,
  sent: { variant: "usd" | "d2d"; via?: string | null; rate?: number | null } = { variant: "usd" }): Promise<PlState> {
  await requireRole(["admin", "account_specialist", "bd"]);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sentOn)) return { error: "Choose the date it was sent." };
  if (!(CHANNELS as readonly string[]).includes(channel)) return { error: "Choose how it was sent." };
  const db = await createClient();
  const { data: l } = await db.from("price_lists").select("account_id, version").eq("id", listId).maybeSingle();
  if (!l?.account_id) return { error: "Price list not found." };
  const d2d = sent.variant === "d2d";
  if (d2d && !(sent.via && /^[0-9a-f-]{36}$/.test(sent.via) && validRate(Number(sent.rate)))) return { error: "Door to door: choose the company and the rate used." };
  // the currency of that company's set-up (EUR, or GBP for the UK) is recorded with the send (Dec 1 2026)
  let cur: "EUR" | "GBP" | null = null;
  if (d2d) {
    const { data: im } = await db.from("intermediaries").select("d2d").eq("id", sent.via!).maybeSingle();
    const cfg = parseD2D(im?.d2d);
    if (!cfg?.enabled) return { error: "That company has no door-to-door set-up." };
    cur = cfg.currency;
  }
  const { error } = await db.from("price_list_sends").insert({
    price_list_id: listId, account_id: l.account_id, sent_on: sentOn, channel, note: note.trim().slice(0, 300) || null,
    variant: d2d ? "d2d" : "usd", via_intermediary_id: d2d ? sent.via! : null, fx_rate: d2d ? Number(sent.rate) : null, d2d_currency: cur,
  });
  if (error) return { error: error.message };
  revalidatePath(`/price-lists/${listId}`);
  revalidatePath(`/accounts/${l.account_id}`);
  revalidatePath("/price-lists/history");
  return { ok: true, message: `v${l.version} marked as sent.` };
}

export async function deleteListSend(sendId: string): Promise<PlState> {
  await requireRole(["admin", "account_specialist", "bd"]);
  const db = await createClient();
  const { data, error } = await db.from("price_list_sends").delete().eq("id", sendId).select("price_list_id, account_id");
  if (error) return { error: error.message };
  if (!data?.length) return { error: "Only the person who recorded it, or an admin, can remove it." };
  revalidatePath(`/price-lists/${data[0].price_list_id}`);
  revalidatePath(`/accounts/${data[0].account_id}`);
  revalidatePath("/price-lists/history");
  return { ok: true, message: "Removed." };
}

// ---------------------------------------------------------------------------
// Lead price list (Nov 24 2026): the admin sets the extra margin % over the base (no RMA amortization). bd downloads with it.
export async function saveLeadExtra(_p: PlState, fd: FormData): Promise<PlState> {
  await requireRole(["admin"]);
  const raw = String(fd.get("pct") ?? "").replace(",", ".").trim();
  const pct = Number(raw);
  if (raw === "" || !Number.isFinite(pct) || pct < 0 || pct > 50) return { error: "Write a % between 0 and 50 (e.g. 1.5)." };
  const db = await createClient();
  const { error } = await db.from("settings").update({ value: Math.round(pct * 100) / 100 }).eq("key", "lead_list_extra_pct");
  if (error) return { error: friendly(error) };
  revalidatePath("/price-lists");
  return { ok: true, message: `Saved: lead lists = base + ${Math.round(pct * 100) / 100} %.` };
}

// Price list text block (Dec 4 2026): printed after the date / terms line of the Text and WhatsApp outputs, per brand —
// lead lists and client lists.
export async function saveLeadIntro(_p: PlState, fd: FormData): Promise<PlState> {
  await requireRole(["admin"]);
  const value = { iphone: String(fd.get("iphone") ?? "").slice(0, 2000), samsung: String(fd.get("samsung") ?? "").slice(0, 2000) };
  const db = await createClient();
  // upsert: works even where migration 20261204010000 has not run (admin may insert settings)
  const { error } = await db.from("settings").upsert({
    key: "lead_list_intro", category: "engine", label: "Lead price list: text after the header", value, confidential: false, sort_order: 181,
    description: "Printed after the date / terms line of the lead list (Text and WhatsApp), per brand. Empty = nothing.",
  }, { onConflict: "key" });
  if (error) return { error: friendly(error) };
  revalidatePath("/price-lists");
  return { ok: true, message: "Saved: the next Text / WhatsApp lead and client lists include it." };
}
