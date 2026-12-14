"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, ChevronLeft, ChevronRight, Copy, Flame, MessageCircle, Pause, Play, Save, Star, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { OutreachStatusBadge } from "@/components/leads/outreach-badge";
import type { LeadStage } from "@/lib/leads/constants";
import { countryName } from "@/lib/leads/countries";
import {
  EMPTY_DRAFT, OUTREACH_STATUSES, WORK_ACTIONS, actionLabel, applySave, applyUndo, choiceOn, clock, draftOf, outreachLabel, resultToSave,
  sameDraft, statusOfStage, toggleChoice, waLink,
  type OpenMode, type OutreachRegion, type OutreachStatus, type WorkChoice, type WorkDraft, type WorkEvent, type WorkRecord,
} from "@/lib/leads/outreach";
import { finishOutreach, pauseOutreach, recordOutreach, saveOutreachMessage, undoOutreach } from "@/app/(app)/leads/outreach/actions";
import { cn } from "@/lib/utils";

export type { WorkEvent };
// One lead of the session as the database gives it (rpc outreach_session_data).
export type WorkLead = Omit<WorkRecord, "base_status" | "event_id" | "event_id2"> & {
  item: string; position: number; is_hot: boolean;
  event_id?: string | null; event_id2?: string | null; prev_status?: OutreachStatus | null;
  lead_id: string; company: string; contact_name: string | null; country: string | null; region: OutreachRegion; phone: string;
  source: string; source_lists: string | null; whatsapp_status: string; stage?: LeadStage;
};
type Lead = WorkLead & WorkRecord;
export type WorkSession = {
  id: string; region: OutreachRegion; message: string | null; started_at: string; paused_at: string | null; paused_seconds: number; now: string;
};

const PREFS = "hkr-outreach-prefs";

// How this person likes to work (remembered in the browser): open with the app or a wa.me tab, write the message in the
// chat, and whether Save also moves to the next lead (off unless asked: Save shows the record and stays).
type Prefs = { mode: OpenMode; advance: boolean; prefill: boolean };
const DEFAULT_PREFS: Prefs = { mode: "app", advance: false, prefill: true };
const prefsListeners = new Set<() => void>();
function subscribePrefs(fn: () => void) {
  prefsListeners.add(fn);
  window.addEventListener("storage", fn);
  return () => { prefsListeners.delete(fn); window.removeEventListener("storage", fn); };
}
function readPrefs() {
  try { return localStorage.getItem(PREFS) ?? ""; } catch { return ""; }
}
function parsePrefs(raw: string): Prefs {
  try {
    const p = JSON.parse(raw || "{}");
    return {
      mode: p.mode === "web" || p.mode === "app" ? p.mode : DEFAULT_PREFS.mode,
      advance: typeof p.advance === "boolean" ? p.advance : DEFAULT_PREFS.advance,
      prefill: typeof p.prefill === "boolean" ? p.prefill : DEFAULT_PREFS.prefill,
    };
  } catch { return DEFAULT_PREFS; }
}
function writePrefs(next: Prefs) {
  try { localStorage.setItem(PREFS, JSON.stringify(next)); } catch { /* storage blocked */ }
  prefsListeners.forEach((fn) => fn());
}

// a text box, the message or a dropdown has the keys; a ticked checkbox does not keep them
function isTyping(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.tagName === "INPUT") return !["checkbox", "radio", "button", "submit"].includes((el as HTMLInputElement).type);
  return el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
}

// the status the lead had before this session's record: what an edit or an undo starts from
function withBase(l: WorkLead): Lead {
  return {
    ...l,
    event_id: l.event_id ?? null,
    event_id2: l.event_id2 ?? null,
    base_status: l.result === "pending" ? l.status : l.prev_status !== undefined ? l.prev_status : l.status,
    stage_status: statusOfStage(l.stage),
  };
}

export function OutreachWorkspace({ session, leads: initial, timeZone, zone }: {
  session: WorkSession; leads: WorkLead[]; timeZone: string; zone: string;
}) {
  const router = useRouter();
  const [leads, setLeads] = useState<Lead[]>(() => initial.map(withBase));
  const [index, setIndex] = useState(() => {
    const firstPending = initial.findIndex((l) => l.result === "pending");
    return firstPending < 0 ? Math.max(0, initial.length - 1) : firstPending;
  });
  const [draft, setDraft] = useState<WorkDraft>(() => {
    const first = initial[initial.findIndex((l) => l.result === "pending")] ?? initial[initial.length - 1];
    return first ? draftOf(first) : EMPTY_DRAFT;
  });
  const [opened, setOpened] = useState<string | null>(null); // item whose chat is open
  const [leave, setLeave] = useState<number | null>(null);   // where the user wants to go while changes are not saved
  const [saving, setSaving] = useState<string | null>(null);
  const [message, setMessage] = useState(session.message ?? "");
  const prefs = parsePrefs(useSyncExternalStore(subscribePrefs, readPrefs, () => ""));
  const { mode, advance, prefill } = prefs;
  const savePrefs = (next: Partial<Prefs>) => writePrefs({ ...prefs, ...next });
  const [flash, setFlash] = useState("");
  const [error, setError] = useState("");
  const [pausedAt, setPausedAt] = useState<number | null>(session.paused_at ? new Date(session.paused_at).getTime() : null);
  const [pausedSeconds, setPausedSeconds] = useState(session.paused_seconds);
  const [finishing, setFinishing] = useState(false);
  const noteRef = useRef<HTMLInputElement>(null);
  const lastSave = useRef({ item: "", at: 0 }); // a double click / double Enter must not save the same lead twice
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // the browser's clock may differ from the server's: the timer follows the server
  const skew = useRef(0);
  const [nowMs, setNowMs] = useState(() => new Date(session.now).getTime());
  useEffect(() => {
    skew.current = new Date(session.now).getTime() - Date.now();
    const t = setInterval(() => setNowMs(Date.now() + skew.current), 1000);
    return () => clearInterval(t);
  }, [session.now]);

  // the message can be changed while working: it is kept on the session (so it is there on any computer)
  const changeMessage = (text: string) => {
    setMessage(text);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { void saveOutreachMessage(session.id, text); }, 900);
  };

  const current = leads[index] as Lead | undefined;
  const prev = index > 0 ? leads[index - 1] : undefined;
  const next = index < leads.length - 1 ? leads[index + 1] : undefined;
  const done = leads.filter((l) => l.result !== "pending").length;
  const allDone = leads.length > 0 && done === leads.length;
  const paused = pausedAt !== null;
  const elapsed = Math.max(0, ((paused ? pausedAt! : nowMs) - new Date(session.started_at).getTime()) / 1000 - pausedSeconds);
  const dirty = !!current && !sameDraft(draft, draftOf(current));
  const recorded = !!current && current.result !== "pending";

  const say = (text: string) => { setFlash(text); setTimeout(() => setFlash((f) => (f === text ? "" : f)), 2400); };

  const copyMessage = useCallback(async (quiet = false) => {
    if (!message.trim()) return;
    try { await navigator.clipboard.writeText(message); if (!quiet) say("Message copied"); } catch { if (!quiet) say("Copy blocked by the browser"); }
  }, [message]);

  // Opens the chat. Must run inside the click / key press itself, or the browser blocks it.
  const openChat = useCallback((lead: Lead) => {
    // a hot lead is mid-conversation: its chat opens without the broadcast text (the message stays on the clipboard)
    const text = prefill && !lead.is_hot ? message : "";
    const { url } = waLink(lead.phone, text, mode);
    void copyMessage(true);
    if (mode === "app") {
      const a = document.createElement("a");
      a.href = url; a.rel = "noreferrer"; a.style.display = "none";
      document.body.appendChild(a); a.click(); a.remove();
    } else {
      window.open(url, "hkr-whatsapp"); // one tab, reused for every lead
    }
    setOpened(lead.item);
    // opening the chat is the start of a message: "WhatsApp message sent" is marked (next to a call already marked),
    // still to be saved. A lead that already has a saved record is not touched by just looking at its chat.
    if (lead.result === "pending") setDraft((d) => (d.action === null || d.action === "call" ? { ...d, action: toggleChoice(d.action, "sent") } : d));
  }, [copyMessage, message, mode, prefill]);

  // Shows another lead with what is saved for it. Unsaved changes are never dropped silently: `go` asks first.
  const jump = useCallback((to: number, list: Lead[] = leads) => {
    if (to < 0 || to >= list.length) return;
    setIndex(to); setDraft(draftOf(list[to])); setOpened(null); setLeave(null); setFlash("");
  }, [leads]);
  const go = useCallback((to: number) => {
    if (to < 0 || to >= leads.length || to === index) return;
    if (dirty) setLeave(to); else jump(to);
  }, [dirty, index, jump, leads.length]);

  // Save = keep what was done, the status and the note for THIS lead. It stays on the lead (the record is shown as
  // saved) unless `then` says where to go, or the person asked to move on after every save.
  const save = useCallback((then?: number) => {
    if (!current || paused) return;
    const result = resultToSave(draft);
    if (!result) { say("Nothing to save yet: choose what you did, a status or a note."); return; }
    if (!dirty && recorded) {
      if (then !== undefined) jump(then); else say("Already saved");
      return;
    }
    if (lastSave.current.item === current.item && Date.now() - lastSave.current.at < 450) return;
    lastSave.current = { item: current.item, at: Date.now() };
    const before = current;
    const at = new Date(Date.now() + skew.current).toISOString();
    const after = applySave(before, { ...draft, action: result }, at, `local-${before.item}`);
    const updated = leads.map((l) => (l.item === before.item ? after : l));
    setLeads(updated);
    setError(""); setFlash(""); setSaving(before.item);
    const to = then ?? (advance && index < leads.length - 1 ? index + 1 : undefined);
    if (to !== undefined) jump(to, updated);
    else { setDraft(draftOf(after)); setLeave(null); }
    recordOutreach(before.item, result, draft.status, draft.note.trim()).then((r) => {
      setSaving((s) => (s === before.item ? null : s));
      if (r.error) {
        setError(`${before.company}: ${r.error}`);
        setLeads((ls) => ls.map((l) => (l.item === before.item ? before : l)));
      }
    });
  }, [advance, current, dirty, draft, index, jump, leads, paused, recorded]);

  // Undo this record: the lead goes back to "not worked", as it was before.
  const undo = useCallback(() => {
    if (!current || current.result === "pending" || paused) return;
    const before = current;
    setLeads((ls) => ls.map((l) => (l.item === before.item ? applyUndo(before) : l)));
    setDraft(EMPTY_DRAFT); setOpened(null); setLeave(null); setError("");
    undoOutreach(before.item).then((r) => {
      if (r.error) { setError(r.error); setLeads((ls) => ls.map((l) => (l.item === before.item ? before : l))); }
      else say("Record undone");
    });
  }, [current, paused]);

  const togglePause = useCallback(() => {
    const now = Date.now() + skew.current;
    if (paused) {
      setPausedSeconds((s) => s + Math.max(0, (now - pausedAt!) / 1000));
      setPausedAt(null);
      pauseOutreach(session.id, false);
    } else {
      setPausedAt(now);
      pauseOutreach(session.id, true);
    }
  }, [paused, pausedAt, session.id]);

  const finish = useCallback(async () => {
    setFinishing(true);
    const r = await finishOutreach(session.id);
    if (r.error) { setError(r.error); setFinishing(false); return; }
    router.refresh();
  }, [router, session.id]);

  // message and call can both be marked; pressing a marked choice again takes the mark off
  const setAction = useCallback((a: WorkChoice) => setDraft((d) => ({ ...d, action: toggleChoice(d.action, a) })), []);
  const setStatus = useCallback((s: OutreachStatus | null) => setDraft((d) => ({ ...d, status: s !== null && d.status === s ? null : s })), []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target === noteRef.current) {
        // Enter in the note saves the note (and whatever else is marked) — it never opens WhatsApp
        if (e.key === "Enter") { e.preventDefault(); save(); }
        if (e.key === "Escape") noteRef.current?.blur();
        return;
      }
      if (isTyping(e.target)) return;
      const k = e.key.toLowerCase();
      if (k === "p") { e.preventDefault(); togglePause(); return; }
      if (paused || !current) return;
      if (e.key === "Enter") { e.preventDefault(); save(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); go(index - 1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); go(index + 1); }
      else if (k === "w") { e.preventDefault(); openChat(current); }
      else if (k === "t") { e.preventDefault(); setAction("sent"); }
      else if (k === "c") { e.preventDefault(); setAction("call"); }
      else if (k === "s") { e.preventDefault(); setAction("skipped"); }
      else if (k === "x") { e.preventDefault(); setAction("no_whatsapp"); }
      else if (k === "m") { e.preventDefault(); void copyMessage(); }
      else if (k === "u") { e.preventDefault(); undo(); }
      else if (k === "n") { e.preventDefault(); noteRef.current?.focus(); }
      else if (e.key === "0") { e.preventDefault(); setStatus(null); }
      else if (/^[1-8]$/.test(e.key)) { e.preventDefault(); setStatus(OUTREACH_STATUSES[Number(e.key) - 1].value); }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [copyMessage, current, go, index, openChat, paused, save, setAction, setStatus, togglePause, undo]);

  const fmt = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", { timeZone, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  const hour = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  const link = current ? waLink(current.phone, prefill && !current.is_hot ? message : "", mode) : null;
  const tooLong = !!current && prefill && !current.is_hot && !!message.trim() && !link?.prefilled;
  // how a lead was left (a saved record) or where it stands (not worked yet)
  const how = (l: Lead) => l.result === "pending"
    ? outreachLabel(l.status)
    : `${actionLabel(l.result)}${l.status_set ? ` · ${outreachLabel(l.status_set)}` : ""}`;
  const interested = leads.map((l, i) => ({ l, i })).filter(({ l }) => l.result !== "pending" && l.status === "interested");

  return (
    <div className="grid gap-4" data-testid="outreach-workspace">
      {/* progress, clock, pause, finish */}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div className="min-w-48 flex-1">
            <div className="flex items-baseline justify-between text-sm">
              <span><b className="text-lg tabular-nums" data-testid="progress">{done} / {leads.length}</b> leads saved</span>
              <span className="text-muted-foreground">{session.region} block</span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-hkr-accent transition-all" style={{ width: `${leads.length ? (done / leads.length) * 100 : 0}%` }} />
            </div>
          </div>
          <div className="text-center">
            <div className="font-heading text-2xl tabular-nums" data-testid="clock">{clock(elapsed)}</div>
            <div className="text-xs text-muted-foreground">{paused ? "paused" : done ? `${clock(elapsed / done)} per lead` : "time worked"}</div>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={togglePause} title="P">{paused ? <><Play /> Resume</> : <><Pause /> Pause</>}</Button>
            <Button variant="outline" size="sm" onClick={finish} disabled={finishing} data-testid="finish-session">
              {finishing ? "Closing…" : "Finish session"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {error ? <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">Not saved — {error}</p> : null}

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="grid min-w-0 content-start gap-4">
          {allDone && !paused ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3" data-testid="all-done">
              <p className="flex items-center gap-2 text-sm"><Check className="size-4 text-hkr-ok" /> Every lead of this block is saved. You can still go back and edit any of them.</p>
              <Button variant="outline" size="sm" onClick={finish} disabled={finishing}>{finishing ? "Closing…" : "Finish session and see the summary"}</Button>
            </div>
          ) : null}

          {paused ? (
            <Card><CardContent className="grid place-items-center gap-3 py-16 text-center">
              <p className="font-heading text-xl">Paused</p>
              <p className="text-sm text-muted-foreground">The clock is stopped. Nothing is counted until you resume.</p>
              <Button onClick={togglePause}><Play /> Resume (P)</Button>
            </CardContent></Card>
          ) : !current ? (
            <Card><CardContent className="py-16 text-center text-sm text-muted-foreground">This block has no leads.</CardContent></Card>
          ) : (
            <>
              {/* like a music player: the lead before, where you are, the lead after */}
              <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-stretch gap-2" data-testid="player">
                <button type="button" onClick={() => go(index - 1)} disabled={!prev} title="←" data-testid="prev-lead"
                  className="flex min-w-0 items-center gap-2 rounded-lg border bg-card px-3 py-2 text-left hover:bg-muted/60 disabled:opacity-40 disabled:hover:bg-card">
                  <ChevronLeft className="size-5 shrink-0 text-muted-foreground" />
                  <span className="grid min-w-0">
                    <span className="text-xs text-muted-foreground">Previous</span>
                    <span className="truncate text-sm font-medium">{prev ? `${prev.is_hot ? "🔥 " : ""}${prev.company}` : "Start of the block"}</span>
                    <span className="truncate text-xs text-muted-foreground">{prev ? how(prev) : "—"}</span>
                  </span>
                </button>
                <div className="grid place-items-center rounded-lg border bg-card px-3 text-center">
                  <span className="text-xs text-muted-foreground">Lead</span>
                  <span className="text-sm font-semibold tabular-nums" data-testid="position">{current.position} of {leads.length}</span>
                </div>
                <button type="button" onClick={() => go(index + 1)} disabled={!next} title="→" data-testid="next-lead"
                  className="flex min-w-0 items-center justify-end gap-2 rounded-lg border bg-card px-3 py-2 text-right hover:bg-muted/60 disabled:opacity-40 disabled:hover:bg-card">
                  <span className="grid min-w-0">
                    <span className="text-xs text-muted-foreground">Next</span>
                    <span className="truncate text-sm font-medium">{next ? `${next.is_hot ? "🔥 " : ""}${next.company}` : "End of the block"}</span>
                    <span className="truncate text-xs text-muted-foreground">{next ? how(next) : "—"}</span>
                  </span>
                  <ChevronRight className="size-5 shrink-0 text-muted-foreground" />
                </button>
              </div>

              {leave !== null ? (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hkr-warn/40 bg-amber-50 px-3 py-2 text-sm" data-testid="leave-bar">
                  <span>Your changes for <b>{current.company}</b> are not saved yet.</span>
                  <span className="flex gap-2">
                    <Button size="sm" variant="secondary" onClick={() => save(leave)} data-testid="leave-save">Save and go</Button>
                    <Button size="sm" variant="outline" onClick={() => jump(leave)} data-testid="leave-discard">Discard changes</Button>
                    <Button size="sm" variant="ghost" onClick={() => setLeave(null)} data-testid="leave-stay">Stay here</Button>
                  </span>
                </div>
              ) : null}

              <Card data-testid="current-lead">
                <CardContent className="grid gap-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span className="tabular-nums">#{current.position}</span>
                        {current.is_hot ? <span className="inline-flex items-center gap-1 rounded-md bg-hkr-red-tint px-1.5 py-0.5 font-medium text-hkr-action"><Flame className="size-3" /> Hot · follow up</span> : null}
                        <OutreachStatusBadge status={current.status} />
                      </p>
                      <h2 className="mt-1 truncate text-2xl font-semibold tracking-tight" data-testid="lead-company">{current.company}</h2>
                      <p className="text-sm text-muted-foreground">
                        {current.contact_name && current.contact_name !== current.company ? `${current.contact_name} · ` : ""}
                        {countryName(current.country)} · <span className="tabular-nums">{current.phone}</span>
                        {current.whatsapp_status === "business" ? " · WhatsApp Business" : ""}
                      </p>
                      {current.source_lists || current.source ? (
                        <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">Lists: {current.source_lists ?? current.source}</p>
                      ) : null}
                    </div>
                    <Link href={`/leads/${current.lead_id}`} target="_blank" className="text-xs text-hkr-accent hover:underline">Open lead ↗</Link>
                  </div>

                  {/* 1 · contact */}
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="lg" onClick={() => openChat(current)} data-testid="open-whatsapp"
                      className="h-12 min-w-52 bg-[#1F9D55] text-base text-white hover:bg-[#188046]">
                      <MessageCircle /> {opened === current.item ? "Open the chat again" : "Open WhatsApp"} <kbd className="ml-2 rounded bg-white/20 px-1.5 text-xs">W</kbd>
                    </Button>
                    <Button variant="outline" onClick={() => copyMessage()} disabled={!message.trim()} title="M" data-testid="copy-message"><Copy /> Copy message</Button>
                  </div>
                  {tooLong ? (
                    <p className="-mt-2 text-xs text-hkr-warn">This message is too long to be written by the link: the chat opens empty and the message is already copied — paste it with Ctrl+V.</p>
                  ) : null}

                  {/* 2 · what was done */}
                  <div className="grid gap-2">
                    <p className="text-xs font-medium text-muted-foreground">What did you do? — a message and a call can both be marked</p>
                    <div className="flex flex-wrap gap-1.5" data-testid="action-chips">
                      {WORK_ACTIONS.map((a) => (
                        <button key={a.value} type="button" onClick={() => setAction(a.value)} data-testid={`action-${a.value}`} aria-pressed={choiceOn(draft.action, a.value)}
                          className={cn("rounded-lg border px-2.5 py-1.5 text-sm", choiceOn(draft.action, a.value) ? "border-hkr-accent bg-hkr-accent-tint font-medium" : "bg-card hover:bg-muted/60")}>
                          <kbd className="mr-1.5 text-xs text-muted-foreground">{a.key}</kbd>{a.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 3 · how the lead is left */}
                  <div className="grid gap-2">
                    <p className="text-xs font-medium text-muted-foreground">Lead status — optional (keys 1–8, 0 = leave as it is)</p>
                    <div className="flex flex-wrap gap-1.5" data-testid="status-chips">
                      {OUTREACH_STATUSES.map((s, i) => (
                        <button key={s.value} type="button" onClick={() => setStatus(s.value)} data-testid={`status-${s.value}`} aria-pressed={draft.status === s.value}
                          className={cn("rounded-lg border px-2.5 py-1.5 text-sm", draft.status === s.value ? "border-hkr-accent bg-hkr-accent-tint font-medium" : "bg-card hover:bg-muted/60")}>
                          <kbd className="mr-1.5 text-xs text-muted-foreground">{i + 1}</kbd>{s.label}
                        </button>
                      ))}
                    </div>
                    <Input ref={noteRef} value={draft.note} onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))}
                      placeholder="Note for this lead — optional (N to write, Enter saves it)" data-testid="lead-note" />
                  </div>

                  {/* 4 · save: the record stays on screen, nothing moves by itself */}
                  <div className="flex flex-wrap items-center gap-3 border-t pt-3">
                    <Button size="lg" onClick={() => save()} data-testid="save-lead" className="h-12 min-w-40 text-base">
                      <Save /> Save <kbd className="ml-2 rounded bg-white/20 px-1.5 text-xs">Enter</kbd>
                    </Button>
                    <div className="min-w-0 flex-1 text-sm" aria-live="polite">
                      {dirty ? (
                        <p className="font-medium text-hkr-warn" data-testid="unsaved">{recorded ? "Changes not saved yet" : "Not saved yet"}</p>
                      ) : recorded ? (
                        <p className="text-hkr-ok" data-testid="saved-line">
                          <Check className="mr-1 inline size-4" />
                          <b>{saving === current.item ? "Saving…" : `Saved ${current.done_at ? `${hour(current.done_at)} ${zone}` : ""}`}</b>
                          {" — "}{how(current)}{current.note ? ` · “${current.note}”` : ""}
                        </p>
                      ) : (
                        <p className="text-muted-foreground">Nothing saved for this lead yet.</p>
                      )}
                      <p className="h-4 text-xs text-muted-foreground">{flash}</p>
                    </div>
                    {recorded ? <Button variant="ghost" size="sm" onClick={undo} title="U" data-testid="undo-record"><Undo2 /> Undo this record</Button> : null}
                  </div>

                  <div className="grid gap-2 border-t pt-3">
                    <p className="text-xs font-medium text-muted-foreground">
                      Contact history · {current.contacts} {current.contacts === 1 ? "contact" : "contacts"}
                      {current.last_contact_at ? ` · last ${fmt(current.last_contact_at)} ${zone}` : " · never contacted"}
                    </p>
                    {current.events.length ? (
                      <ol className="grid gap-1.5 text-sm" data-testid="lead-history">
                        {current.events.map((e) => (
                          <li key={e.id} className="grid grid-cols-[110px_1fr] gap-2">
                            <span className="text-xs text-muted-foreground tabular-nums">{fmt(e.at)}</span>
                            <span className="min-w-0">
                              {e.body}
                              {e.outcome ? <span className="ml-1 text-xs text-muted-foreground">→ {outreachLabel(e.outcome)}</span> : null}
                              {e.by_name ? <span className="ml-1 text-xs text-muted-foreground">· {e.by_name}</span> : null}
                            </span>
                          </li>
                        ))}
                      </ol>
                    ) : <p className="text-sm text-muted-foreground">Nothing logged yet.</p>}
                  </div>
                </CardContent>
              </Card>
            </>
          )}

          <p className="text-xs text-muted-foreground">
            Keys: <b>W</b> open WhatsApp · <b>T</b> message sent · <b>C</b> call made (both can be marked) · <b>S</b> no contact · <b>X</b> not on WhatsApp · <b>1–8</b> status · <b>N</b> note ·
            <b> Enter</b> save · <b>←</b> <b>→</b> previous / next lead · <b>U</b> undo this record · <b>M</b> copy message · <b>P</b> pause
          </p>
        </div>

        <div className="grid content-start gap-4">
          <Card data-testid="interested-panel">
            <CardContent className="grid gap-2">
              <p className="flex items-center gap-1.5 text-sm font-medium"><Star className="size-4 text-amber-500" /> Interested in this session <span className="tabular-nums text-muted-foreground">({interested.length})</span></p>
              {interested.length ? (
                <ol className="max-h-56 overflow-auto text-sm">
                  {interested.map(({ l, i }) => (
                    <li key={l.item}>
                      <button type="button" onClick={() => go(i)} className={cn("grid w-full rounded px-1.5 py-1 text-left hover:bg-muted/60", i === index && "bg-hkr-accent-tint")}>
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="min-w-0 truncate font-medium">{l.company}</span>
                          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{l.done_at ? hour(l.done_at) : ""}</span>
                        </span>
                        {l.note ? <span className="truncate text-xs text-muted-foreground">{l.note}</span> : null}
                      </button>
                    </li>
                  ))}
                </ol>
              ) : <p className="text-xs text-muted-foreground">The leads you save as Interested stay listed here.</p>}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="grid gap-2">
              <p className="text-sm font-medium">Queue</p>
              <ol className="max-h-[22rem] overflow-auto text-sm" data-testid="queue-list">
                {leads.map((l, i) => (
                  <li key={l.item}>
                    <button type="button" onClick={() => go(i)}
                      className={cn("flex w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-muted/60", i === index && "bg-hkr-accent-tint")}>
                      <span className="w-7 shrink-0 text-xs text-muted-foreground tabular-nums">{l.position}</span>
                      <span className={cn("min-w-0 flex-1 truncate", l.result !== "pending" && "text-muted-foreground")}>{l.is_hot ? "🔥 " : ""}{l.company}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{l.result === "pending" ? "" : l.status_set ? outreachLabel(l.status_set) : actionLabel(l.result)}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="grid gap-2">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium">Message</p>
                <Button size="xs" variant="outline" onClick={() => copyMessage()} disabled={!message.trim()}><Copy /> Copy</Button>
              </div>
              <Textarea rows={6} value={message} data-testid="session-message"
                onChange={(e) => changeMessage(e.target.value)}
                placeholder="Paste the broadcast message here." className="text-xs" />
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={prefill} onChange={(e) => savePrefs({ prefill: e.target.checked })} />
                Write the message in the chat (you only press send)
              </label>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={advance} onChange={(e) => savePrefs({ advance: e.target.checked })} data-testid="auto-advance" />
                After Save, go to the next lead by itself
              </label>
              <div className="flex items-center gap-2 text-xs">
                Open with
                <select value={mode} onChange={(e) => savePrefs({ mode: e.target.value as OpenMode })} className="rounded border bg-card px-1.5 py-1" data-testid="open-mode">
                  <option value="app">WhatsApp app on this computer</option>
                  <option value="web">wa.me link (browser tab)</option>
                </select>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
