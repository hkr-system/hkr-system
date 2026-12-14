// Leads → Outreach (Gabriel, Dec 10 2026): statuses, queue rules and helpers for the one-by-one WhatsApp work queue.
// The queue itself is built in SQL (rpc `outreach_start`); `buildQueue` below is the same rule in plain code, used by
// the unit tests and as the written reference of the rule.
import type { Database } from "@/types/database";
import type { LeadStage } from "./constants";

export type OutreachStatus = Database["public"]["Enums"]["lead_outreach_status"];
export type OutreachRegion = "US" | "EU" | "UK" | "LATAM" | "ROW";
// sent_call = a WhatsApp message AND a call to the same lead (two contacts in its history)
export type OutreachResult = "pending" | "sent" | "call" | "sent_call" | "skipped" | "no_whatsapp";

// Gabriel's statuses, in his order. `es` = his wording; the screens are in English.
export const OUTREACH_STATUSES: readonly { value: OutreachStatus; label: string; es: string; hot: boolean; closed: boolean }[] = [
  { value: "no_response", label: "No response", es: "Sin respuesta", hot: false, closed: false },
  { value: "follow_up", label: "Contacted · following up", es: "Contactado y en seguimiento", hot: true, closed: false },
  { value: "interested", label: "Interested", es: "Interesado", hot: true, closed: false },
  { value: "qualified", label: "Qualified · following up", es: "Calificado y en seguimiento", hot: true, closed: false },
  { value: "sample_order", label: "Sample order in progress", es: "Orden de muestra en proceso", hot: true, closed: false },
  { value: "converted", label: "Converted", es: "Convertido", hot: false, closed: true },
  { value: "not_qualified", label: "Not qualified", es: "No calificado", hot: false, closed: true },
  { value: "not_interested", label: "Not interested", es: "No interesado", hot: false, closed: true },
];
export const NOT_CONTACTED_LABEL = "Not contacted yet";

const BY_VALUE = new Map(OUTREACH_STATUSES.map((s) => [s.value, s]));

export function isOutreachStatus(v: unknown): v is OutreachStatus {
  return typeof v === "string" && BY_VALUE.has(v as OutreachStatus);
}

export function outreachLabel(status: OutreachStatus | null | undefined) {
  return status ? BY_VALUE.get(status)?.label ?? status : NOT_CONTACTED_LABEL;
}

export const OUTREACH_STATUS_STYLES: Record<OutreachStatus | "none", string> = {
  none: "bg-slate-100 text-slate-600",
  no_response: "bg-slate-200 text-slate-700",
  follow_up: "bg-sky-100 text-sky-800",
  interested: "bg-amber-100 text-amber-800",
  qualified: "bg-violet-100 text-violet-800",
  sample_order: "bg-orange-100 text-orange-800",
  converted: "bg-emerald-100 text-emerald-800",
  not_qualified: "bg-zinc-200 text-zinc-600",
  not_interested: "bg-zinc-200 text-zinc-600",
};

export const REGIONS: readonly { value: OutreachRegion; label: string }[] = [
  { value: "US", label: "United States" },
  { value: "EU", label: "Europe" },
  { value: "UK", label: "United Kingdom" },
  { value: "LATAM", label: "Latin America" },
  { value: "ROW", label: "Rest of the world" },
];
export const REGION_ORDER: readonly OutreachRegion[] = REGIONS.map((r) => r.value);
export const BLOCK_SIZES = [100, 200, 300] as const;
export const MAX_BLOCK = 500;
export const DEFAULT_FOLLOW_UP_HOURS = 72;

// Same rule as SQL `lead_region`: the UK is worked apart from the rest of Europe.
export function leadRegion(country: string | null, market: string | null, phone: string | null): OutreachRegion {
  if (country === "GB" || (!country && (phone ?? "").startsWith("+44"))) return "UK";
  if (market === "EU") return "EU";
  if (market === "US") return "US";
  if (market === "LATAM") return "LATAM";
  return "ROW";
}

// Same rule as SQL `lead_is_hot`: a lead in conversation. Without a status, the pipeline stage decides.
export function isHot(status: OutreachStatus | null, stage: LeadStage): boolean {
  if (status) return BY_VALUE.get(status)?.hot ?? false;
  return stage === "Replied" || stage === "Qualified" || stage === "Meeting" || stage === "Sample/Proposal";
}

export type QueueLead = {
  id: string;
  country: string | null;
  market: string | null;
  phone: string | null;
  whatsapp_status: string;
  stage: LeadStage;
  status: OutreachStatus | null;
  disqualified?: boolean;
  last_contact_at: string | null; // UTC instant
  created_at: string;
  busy?: boolean; // waiting in someone's open session
};

// A lead may enter a queue when the follow-up hours have fully passed since its last contact. The comparison is between
// two instants (UTC), so the answer is the same in Hong Kong, El Salvador or anywhere else.
export function isDue(lastContactAt: string | null, now: Date, hours = DEFAULT_FOLLOW_UP_HOURS): boolean {
  if (!lastContactAt) return true;
  return new Date(lastContactAt).getTime() <= now.getTime() - hours * 3600_000;
}

export function canEnterQueue(l: QueueLead, now: Date, hours = DEFAULT_FOLLOW_UP_HOURS): boolean {
  if (!l.phone || l.whatsapp_status === "no" || l.disqualified || l.busy) return false;
  if (l.stage === "Won" || l.stage === "Lost") return false;
  if (l.status && BY_VALUE.get(l.status)?.closed) return false;
  return isDue(l.last_contact_at, now, hours);
}

// never contacted first, then the oldest contact; ties by age of the lead, then id (stable)
function oldestFirst(a: QueueLead, b: QueueLead) {
  const ta = a.last_contact_at ? new Date(a.last_contact_at).getTime() : -Infinity;
  const tb = b.last_contact_at ? new Date(b.last_contact_at).getTime() : -Infinity;
  if (ta !== tb) return ta - tb;
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// The region that is furthest behind: it holds the cold lead that has waited longest (never contacted wins).
export function autoRegion(leads: QueueLead[], now: Date, hours = DEFAULT_FOLLOW_UP_HOURS): OutreachRegion {
  const cold = leads.filter((l) => canEnterQueue(l, now, hours) && !isHot(l.status, l.stage));
  cold.sort((a, b) => {
    const ta = a.last_contact_at ? new Date(a.last_contact_at).getTime() : -Infinity;
    const tb = b.last_contact_at ? new Date(b.last_contact_at).getTime() : -Infinity;
    if (ta !== tb) return ta - tb;
    return (
      REGION_ORDER.indexOf(leadRegion(a.country, a.market, a.phone)) - REGION_ORDER.indexOf(leadRegion(b.country, b.market, b.phone))
    );
  });
  const first = cold[0];
  return first ? leadRegion(first.country, first.market, first.phone) : "US";
}

export function buildQueue(
  leads: QueueLead[],
  opts: { now: Date; region: OutreachRegion | "AUTO"; size: number; hours?: number; includeHot?: boolean },
): { region: OutreachRegion; items: { lead: QueueLead; hot: boolean }[] } {
  const hours = opts.hours ?? DEFAULT_FOLLOW_UP_HOURS;
  const size = Math.min(Math.max(Math.floor(opts.size) || 0, 1), MAX_BLOCK);
  const region = opts.region === "AUTO" ? autoRegion(leads, opts.now, hours) : opts.region;
  const ready = leads.filter((l) => canEnterQueue(l, opts.now, hours));
  const hot = opts.includeHot === false ? [] : ready.filter((l) => isHot(l.status, l.stage)).sort(oldestFirst).slice(0, size);
  const cold = ready
    .filter((l) => !isHot(l.status, l.stage) && leadRegion(l.country, l.market, l.phone) === region)
    .sort(oldestFirst)
    .slice(0, Math.max(size - hot.length, 0));
  return { region, items: [...hot.map((lead) => ({ lead, hot: true })), ...cold.map((lead) => ({ lead, hot: false }))] };
}

// ---------------------------------------------------------------------------
// WhatsApp link
// ---------------------------------------------------------------------------
export type OpenMode = "app" | "web";
// A link that is too long is cut by the browser / the operating system before WhatsApp reads it; above these lengths
// the chat opens empty and the message is pasted from the clipboard instead.
export const MAX_LINK: Record<OpenMode, number> = { app: 1900, web: 6000 };

// app = opens the WhatsApp desktop app directly (no browser tab); web = the classic https://wa.me/ link.
export function waLink(phone: string, text: string | null | undefined, mode: OpenMode): { url: string; prefilled: boolean } {
  const digits = phone.replace(/\D/g, "");
  const base = mode === "app" ? `whatsapp://send?phone=${digits}` : `https://wa.me/${digits}`;
  const body = (text ?? "").trim();
  if (!body) return { url: base, prefilled: false };
  const full = `${base}${mode === "app" ? "&" : "?"}text=${encodeURIComponent(body)}`;
  return full.length <= MAX_LINK[mode] ? { url: full, prefilled: true } : { url: base, prefilled: false };
}

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------
export type SessionClock = { started_at: string; finished_at: string | null; paused_at: string | null; paused_seconds: number };

// Seconds really worked: from the start to the end (or now), minus every pause.
export function workedSeconds(s: SessionClock, now: Date): number {
  const end = s.finished_at ? new Date(s.finished_at).getTime() : s.paused_at ? new Date(s.paused_at).getTime() : now.getTime();
  const total = (end - new Date(s.started_at).getTime()) / 1000 - (s.paused_seconds || 0);
  return Math.max(0, Math.round(total));
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return `${h} h ${String(m).padStart(2, "0")} min`;
  if (m) return `${m} min ${String(sec).padStart(2, "0")} s`;
  return `${sec} s`;
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(sec).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// Work screen (Gabriel, Dec 14 2026): what was done, how the lead is left and moving on are three separate steps.
// A record is what "Save" keeps for one lead of the session; it can be opened again and saved again (an edit).
// ---------------------------------------------------------------------------
export type WorkAction = Exclude<OutreachResult, "pending">;
// The choices on screen. A message and a call can BOTH be marked for the same lead (Gabriel, Dec 14 2026: "podremos
// enviarle un mensaje Y hacer una llamada"); "No contact" and "Not on WhatsApp" stand alone.
export type WorkChoice = "sent" | "call" | "skipped" | "no_whatsapp";
export const WORK_ACTIONS: readonly { value: WorkChoice; label: string; key: string }[] = [
  { value: "sent", label: "WhatsApp message sent", key: "T" },
  { value: "call", label: "Call made", key: "C" },
  { value: "skipped", label: "No contact", key: "S" },
  { value: "no_whatsapp", label: "Not on WhatsApp", key: "X" },
];
const ACTION_LABELS: Record<OutreachResult, string> = {
  pending: "Not worked yet", sent: "WhatsApp message sent", call: "Call made", sent_call: "WhatsApp message + call",
  skipped: "No contact", no_whatsapp: "Not on WhatsApp",
};
export function actionLabel(result: OutreachResult) {
  return ACTION_LABELS[result] ?? result;
}
export const hasMessage = (r: OutreachResult | null) => r === "sent" || r === "sent_call";
export const hasCall = (r: OutreachResult | null) => r === "call" || r === "sent_call";
// Is this choice marked? (message + call marks both)
export function choiceOn(action: WorkAction | null, choice: WorkChoice) {
  return choice === "sent" ? hasMessage(action) : choice === "call" ? hasCall(action) : action === choice;
}
// Pressing a choice: message and call add up; pressing a marked one takes it off; the other two replace everything.
export function toggleChoice(action: WorkAction | null, choice: WorkChoice): WorkAction | null {
  if (choice === "skipped" || choice === "no_whatsapp") return action === choice ? null : choice;
  const message = choice === "sent" ? !hasMessage(action) : hasMessage(action);
  const call = choice === "call" ? !hasCall(action) : hasCall(action);
  return message && call ? "sent_call" : message ? "sent" : call ? "call" : null;
}

export type WorkDraft = { action: WorkAction | null; status: OutreachStatus | null; note: string };
export const EMPTY_DRAFT: WorkDraft = { action: null, status: null, note: "" };

export type WorkEvent = {
  id: string; kind: string; body: string | null; channel: string | null; outcome: OutreachStatus | null; at: string; by_name: string | null;
};
export type WorkRecord = {
  result: OutreachResult; status_set: OutreachStatus | null; note: string | null; done_at: string | null;
  event_id: string | null;           // the history entry this record wrote (a contact or a note)
  event_id2?: string | null;         // its second entry: the call, when the record is message + call
  status: OutreachStatus | null;     // the lead's status now
  base_status: OutreachStatus | null; // the lead's status before this session's record
  stage_status?: OutreachStatus | null; // what a contact without a status makes of a lead that has none (by its stage)
  last_contact_at: string | null; contacts: number; events: WorkEvent[];
};

// Same rule as SQL `lead_events_contact`: a contact logged without a status, on a lead that has none, reads its stage.
export function statusOfStage(stage: LeadStage | null | undefined): OutreachStatus | null {
  if (stage === "New" || stage === "Contacted") return "no_response";
  if (stage === "Replied") return "follow_up";
  if (stage === "Qualified" || stage === "Meeting") return "qualified";
  if (stage === "Sample/Proposal") return "sample_order";
  return null;
}

// What the form shows for a lead: its saved record, or nothing yet.
export function draftOf(l: Pick<WorkRecord, "result" | "status_set" | "note">): WorkDraft {
  return { action: l.result === "pending" ? null : l.result, status: l.status_set, note: l.note ?? "" };
}
export function sameDraft(a: WorkDraft, b: WorkDraft) {
  return a.action === b.action && a.status === b.status && a.note.trim() === b.note.trim();
}
// What "Save" records: a status or a note without an action = "No contact"; nothing at all = nothing to save.
export function resultToSave(d: WorkDraft): WorkAction | null {
  if (d.action) return d.action;
  return d.status || d.note.trim() ? "skipped" : null;
}

const contactsOf = (r: OutreachResult) => (hasMessage(r) ? 1 : 0) + (hasCall(r) ? 1 : 0);
const newestContact = (events: WorkEvent[]) =>
  events.filter((e) => e.kind === "contact").reduce<string | null>((max, e) => (!max || e.at > max ? e.at : max), null);
const ownEvent = (lead: WorkRecord, e: WorkEvent) => e.id === lead.event_id || (!!lead.event_id2 && e.id === lead.event_id2);

// The lead as it will read after the save — the same rule as SQL `outreach_record`: the earlier record of this session
// is taken back first, and a message / a call that stays keeps the time at which it really happened. Message + call
// writes two contacts; the status and the note go with the call.
export function applySave<T extends WorkRecord>(lead: T, draft: WorkDraft, at: string, localId: string): T {
  const result = resultToSave(draft);
  if (!result) return lead;
  const text = draft.note.trim() || null;
  const mine = lead.events.filter((e) => ownEvent(lead, e) && e.kind === "contact");
  const rest = lead.events.filter((e) => !ownEvent(lead, e));
  const both = result === "sent_call";
  const wasMessage = mine.find((e) => e.channel === "whatsapp")?.at;
  const wasCall = mine.find((e) => e.channel === "call")?.at;
  // a single contact corrected from message to call (or back) keeps the time of that contact; a contact that is
  // really new (a call added to a saved message) is dated now
  const messageAt = wasMessage ?? (both ? undefined : wasCall) ?? at;
  const callAt = wasCall ?? (both ? undefined : wasMessage) ?? at;
  const added: WorkEvent[] = [];
  if (hasMessage(result)) {
    added.push({ id: localId, kind: "contact", body: `WhatsApp broadcast sent${!both && text ? ` — ${text}` : ""}`, channel: "whatsapp",
      outcome: both ? null : draft.status, at: messageAt, by_name: "You" });
  }
  if (hasCall(result)) {
    added.push({ id: both ? `${localId}-call` : localId, kind: "contact", body: `Call made${text ? ` — ${text}` : ""}`, channel: "call",
      outcome: draft.status, at: callAt, by_name: "You" });
  }
  if (!added.length && (result === "no_whatsapp" || text)) {
    added.push({ id: localId, kind: "note", body: result === "no_whatsapp" ? `Not on WhatsApp${text ? ` — ${text}` : ""}` : text,
      channel: null, outcome: null, at, by_name: "You" });
  }
  // newest first; a message and a call logged together read call on top (it carries the status and the note)
  const events = [...added.reverse(), ...rest].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const contacts = lead.contacts - contactsOf(lead.result) + contactsOf(result);
  const contacted = contacts > lead.contacts - contactsOf(lead.result);
  return {
    ...lead,
    result, status_set: draft.status, note: text, done_at: at,
    event_id: added.length ? localId : null, event_id2: both ? `${localId}-call` : null,
    status: draft.status ?? (contacted ? lead.base_status ?? lead.stage_status ?? "no_response" : lead.base_status),
    contacts,
    last_contact_at: newestContact(events) ?? (contacts > 0 ? lead.last_contact_at : null),
    events,
  };
}

// "Undo this record": the lead goes back to not worked, as it was before the record.
export function applyUndo<T extends WorkRecord>(lead: T): T {
  if (lead.result === "pending") return lead;
  const events = lead.events.filter((e) => !ownEvent(lead, e));
  const contacts = lead.contacts - contactsOf(lead.result);
  return {
    ...lead,
    result: "pending", status_set: null, note: null, done_at: null, event_id: null, event_id2: null,
    status: lead.base_status, contacts,
    last_contact_at: newestContact(events) ?? (contacts > 0 ? lead.last_contact_at : null),
    events,
  };
}

// ---------------------------------------------------------------------------
// Summary of a session
// ---------------------------------------------------------------------------
export type SessionItem = { result: OutreachResult; status_set: OutreachStatus | null; region: OutreachRegion; is_hot: boolean };

export function summarize(items: SessionItem[]) {
  const done = items.filter((i) => i.result !== "pending");
  const contacted = done.filter((i) => contactsOf(i.result) > 0);
  const byStatus = new Map<string, number>();
  for (const i of done) {
    const key = i.status_set ?? (contactsOf(i.result) > 0 ? "sent_waiting" : i.result);
    byStatus.set(key, (byStatus.get(key) ?? 0) + 1);
  }
  const byRegion = new Map<OutreachRegion, number>();
  for (const i of contacted) byRegion.set(i.region, (byRegion.get(i.region) ?? 0) + 1);
  return {
    total: items.length,
    done: done.length,
    pending: items.length - done.length,
    contacted: contacted.length,
    sent: done.filter((i) => hasMessage(i.result)).length, // a message + call record counts as a message AND a call
    calls: done.filter((i) => hasCall(i.result)).length,
    skipped: done.filter((i) => i.result === "skipped").length,
    noWhatsapp: done.filter((i) => i.result === "no_whatsapp").length,
    hot: items.filter((i) => i.is_hot).length,
    byStatus,
    byRegion,
  };
}

// Labels of the summary rows that are not a status.
export const RESULT_LABELS: Record<string, string> = {
  sent_waiting: "Contacted · waiting for a reply",
  skipped: "No contact",
  no_whatsapp: "Not on WhatsApp",
};

// ---------------------------------------------------------------------------
// Import: the list's own columns
// ---------------------------------------------------------------------------
// "Sí", "Sí (Business)", "No", "Sin verificar", "yes"… → the stored value.
export function parseWhatsappStatus(input: unknown): "yes" | "business" | "no" | "unknown" {
  const s = String(input ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
  if (!s) return "unknown";
  if (s.includes("business")) return "business";
  if (/^(si|yes|y|true|1|existe|si existe)\b/.test(s)) return "yes";
  if (/^(no|n|false|0|no existe)\b/.test(s)) return "no";
  return "unknown";
}

// Dates of past broadcasts typed in one cell: "2026-11-12; 2026-12-02". Only ISO dates (YYYY-MM-DD) are read — a date
// like 12/01/2026 can mean two different days, so the file must be explicit. Each becomes 12:00 in `timeZoneOffsetHours`
// (El Salvador = -6): the lists carry no time of day.
export function parseBroadcastDates(input: unknown, timeZoneOffsetHours = -6): { dates: string[]; bad: string[] } {
  const dates: string[] = [];
  const bad: string[] = [];
  for (const part of String(input ?? "").split(/[;,|\n]+/)) {
    const v = part.trim();
    if (!v) continue;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    const t = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12 - timeZoneOffsetHours) : NaN;
    if (!m || Number.isNaN(t) || new Date(t).getUTCMonth() !== Number(m[2]) - 1) {
      bad.push(v);
      continue;
    }
    const iso = new Date(t).toISOString();
    if (!dates.includes(iso)) dates.push(iso);
  }
  return { dates: dates.sort(), bad };
}
