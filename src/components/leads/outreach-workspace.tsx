"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, Copy, Flame, MessageCircle, Pause, Phone, Play, SkipForward, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { OutreachStatusBadge } from "@/components/leads/outreach-badge";
import { countryName } from "@/lib/leads/countries";
import {
  OUTREACH_STATUSES, clock, outreachLabel, waLink, type OpenMode, type OutreachRegion, type OutreachResult, type OutreachStatus,
} from "@/lib/leads/outreach";
import { finishOutreach, pauseOutreach, recordOutreach, saveOutreachMessage, undoOutreach } from "@/app/(app)/leads/outreach/actions";
import { cn } from "@/lib/utils";

export type WorkEvent = { id: string; kind: string; body: string | null; channel: string | null; outcome: OutreachStatus | null; at: string; by_name: string | null };
export type WorkLead = {
  item: string; position: number; is_hot: boolean; result: OutreachResult; status_set: OutreachStatus | null; note: string | null;
  lead_id: string; company: string; contact_name: string | null; country: string | null; region: OutreachRegion; phone: string;
  source: string; source_lists: string | null; whatsapp_status: string; status: OutreachStatus | null; last_contact_at: string | null;
  contacts: number; events: WorkEvent[];
};
export type WorkSession = {
  id: string; region: OutreachRegion; message: string | null; started_at: string; paused_at: string | null; paused_seconds: number; now: string;
};

const RESULT_TEXT: Record<OutreachResult, string> = { pending: "", sent: "Sent", call: "Call", skipped: "Skipped", no_whatsapp: "No WhatsApp" };
const PREFS = "hkr-outreach-prefs";

// How this person likes to work (remembered in the browser): open with the app or a wa.me tab, open the next chat by
// itself, write the message in the chat.
type Prefs = { mode: OpenMode; autoNext: boolean; prefill: boolean };
const DEFAULT_PREFS: Prefs = { mode: "app", autoNext: true, prefill: true };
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
      autoNext: typeof p.autoNext === "boolean" ? p.autoNext : DEFAULT_PREFS.autoNext,
      prefill: typeof p.prefill === "boolean" ? p.prefill : DEFAULT_PREFS.prefill,
    };
  } catch { return DEFAULT_PREFS; }
}
function writePrefs(next: Prefs) {
  try { localStorage.setItem(PREFS, JSON.stringify(next)); } catch { /* storage blocked */ }
  prefsListeners.forEach((fn) => fn());
}

function isTyping(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
}

export function OutreachWorkspace({ session, leads: initial, timeZone, zone }: {
  session: WorkSession; leads: WorkLead[]; timeZone: string; zone: string;
}) {
  const router = useRouter();
  const [leads, setLeads] = useState(initial);
  const firstPending = initial.findIndex((l) => l.result === "pending");
  const [index, setIndex] = useState(firstPending < 0 ? initial.length : firstPending);
  const [opened, setOpened] = useState<string | null>(null); // item whose chat is open
  const [status, setStatus] = useState<OutreachStatus | null>(null);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState(session.message ?? "");
  const prefs = parsePrefs(useSyncExternalStore(subscribePrefs, readPrefs, () => ""));
  const { mode, autoNext, prefill } = prefs;
  const savePrefs = (next: Partial<Prefs>) => writePrefs({ ...prefs, ...next });
  const [flash, setFlash] = useState("");
  const [error, setError] = useState("");
  const [pausedAt, setPausedAt] = useState<number | null>(session.paused_at ? new Date(session.paused_at).getTime() : null);
  const [pausedSeconds, setPausedSeconds] = useState(session.paused_seconds);
  const [finishing, setFinishing] = useState(false);
  const [history, setHistory] = useState<string[]>([]); // items recorded in this visit, for Undo
  const noteRef = useRef<HTMLInputElement>(null);
  const lastRecord = useRef(0); // a double click / double Enter must not record two leads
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

  const current = leads[index] as WorkLead | undefined;
  const done = leads.filter((l) => l.result !== "pending").length;
  const allDone = done === leads.length;
  const paused = pausedAt !== null;
  const elapsed = Math.max(0, ((paused ? pausedAt! : nowMs) - new Date(session.started_at).getTime()) / 1000 - pausedSeconds);

  const say = (text: string) => { setFlash(text); setTimeout(() => setFlash((f) => (f === text ? "" : f)), 1800); };

  const copyMessage = useCallback(async (quiet = false) => {
    if (!message.trim()) return;
    try { await navigator.clipboard.writeText(message); if (!quiet) say("Message copied"); } catch { if (!quiet) say("Copy blocked by the browser"); }
  }, [message]);

  // Opens the chat. Must run inside the click / key press itself, or the browser blocks it.
  const openChat = useCallback((lead: WorkLead) => {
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
  }, [copyMessage, message, mode, prefill]);

  const nextPendingAfter = useCallback((list: WorkLead[], from: number) => {
    for (let i = from + 1; i < list.length; i++) if (list[i].result === "pending") return i;
    for (let i = 0; i < from; i++) if (list[i].result === "pending") return i;
    return list.length;
  }, []);

  const record = useCallback((result: Exclude<OutreachResult, "pending">, openNext: boolean) => {
    if (!current || paused) return;
    if (Date.now() - lastRecord.current < 450) return;
    lastRecord.current = Date.now();
    const lead = current;
    const chosen = status;
    const text = note.trim();
    const at = new Date(Date.now() + skew.current).toISOString();
    const contacted = result === "sent" || result === "call";
    const updated = leads.map((l) => l.item !== lead.item ? l : {
      ...l, result, status_set: chosen, note: text || null,
      status: chosen ?? (contacted ? l.status ?? "no_response" : l.status),
      last_contact_at: contacted ? at : l.last_contact_at,
      events: contacted ? [{ id: `local-${at}`, kind: "contact", body: `${result === "sent" ? "WhatsApp broadcast sent" : "Call made"}${text ? ` — ${text}` : ""}`,
        channel: result === "sent" ? "whatsapp" : "call", outcome: chosen, at, by_name: "You" }, ...l.events] : l.events,
    });
    setLeads(updated);
    setHistory((h) => [...h.filter((i) => i !== lead.item), lead.item]);
    setStatus(null); setNote(""); setError("");
    const next = nextPendingAfter(updated, index);
    setIndex(next);
    if (openNext && autoNext && updated[next]) openChat(updated[next]);
    else setOpened(null);
    recordOutreach(lead.item, result, chosen, text).then((r) => {
      if (r.error) {
        setError(`${lead.company}: ${r.error}`);
        setLeads((ls) => ls.map((l) => (l.item === lead.item ? lead : l)));
      }
    });
  }, [autoNext, current, index, leads, nextPendingAfter, note, openChat, paused, status]);

  const undo = useCallback(() => {
    const item = history[history.length - 1];
    if (!item || paused) return;
    const at = leads.findIndex((l) => l.item === item);
    const original = initial.find((l) => l.item === item);
    if (at < 0) return;
    setHistory((h) => h.slice(0, -1));
    setLeads((ls) => ls.map((l) => l.item !== item ? l : {
      ...l, result: "pending", status_set: null, note: null,
      status: original?.status ?? null, last_contact_at: original?.last_contact_at ?? null,
      events: l.events.filter((e) => !e.id.startsWith("local-")),
    }));
    setIndex(at); setOpened(null); setStatus(null); setNote("");
    undoOutreach(item).then((r) => { if (r.error) setError(r.error); else say("Undone"); });
  }, [history, initial, leads, paused]);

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

  // the main step: open the chat first, then "sent → next"
  const mainStep = useCallback(() => {
    if (!current || paused) return;
    if (opened !== current.item) openChat(current);
    else record("sent", true);
  }, [current, openChat, opened, paused, record]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target === noteRef.current) {
        if (e.key === "Enter") { e.preventDefault(); if (current && opened === current.item) record("sent", true); else mainStep(); }
        if (e.key === "Escape") noteRef.current?.blur();
        return;
      }
      if (isTyping(e.target)) return;
      const k = e.key.toLowerCase();
      if (k === "p") { e.preventDefault(); togglePause(); return; }
      if (paused || !current) return;
      if (e.key === "Enter") { e.preventDefault(); mainStep(); }
      else if (k === "w") { e.preventDefault(); openChat(current); }
      else if (k === "c") { e.preventDefault(); record("call", false); }
      else if (k === "s") { e.preventDefault(); record("skipped", false); }
      else if (k === "x") { e.preventDefault(); record("no_whatsapp", false); }
      else if (k === "m") { e.preventDefault(); void copyMessage(); }
      else if (k === "u") { e.preventDefault(); undo(); }
      else if (k === "n") { e.preventDefault(); noteRef.current?.focus(); }
      else if (e.key === "0") { e.preventDefault(); setStatus(null); }
      else if (/^[1-8]$/.test(e.key)) { e.preventDefault(); const s = OUTREACH_STATUSES[Number(e.key) - 1].value; setStatus((v) => (v === s ? null : s)); }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [copyMessage, current, mainStep, openChat, opened, paused, record, togglePause, undo]);

  const fmt = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", { timeZone, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  const link = current ? waLink(current.phone, prefill && !current.is_hot ? message : "", mode) : null;
  const tooLong = !!current && prefill && !current.is_hot && !!message.trim() && !link?.prefilled;
  const chatOpen = !!current && opened === current.item;

  return (
    <div className="grid gap-4" data-testid="outreach-workspace">
      {/* progress, clock, pause, finish */}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div className="min-w-48 flex-1">
            <div className="flex items-baseline justify-between text-sm">
              <span><b className="text-lg tabular-nums" data-testid="progress">{done} / {leads.length}</b> leads</span>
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
            <Button variant="outline" size="sm" onClick={undo} disabled={!history.length || paused} title="U"><Undo2 /> Undo</Button>
            <Button variant={allDone ? "default" : "outline"} size="sm" onClick={finish} disabled={finishing} data-testid="finish-session">
              {finishing ? "Closing…" : "Finish session"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {error ? <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">Not saved — {error}</p> : null}

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="grid min-w-0 content-start gap-4">
          {paused ? (
            <Card><CardContent className="grid place-items-center gap-3 py-16 text-center">
              <p className="font-heading text-xl">Paused</p>
              <p className="text-sm text-muted-foreground">The clock is stopped. Nothing is counted until you resume.</p>
              <Button onClick={togglePause}><Play /> Resume (P)</Button>
            </CardContent></Card>
          ) : !current ? (
            <Card data-testid="all-done"><CardContent className="grid place-items-center gap-3 py-16 text-center">
              <Check className="size-8 text-hkr-ok" />
              <p className="font-heading text-xl">Every lead of this block is done</p>
              <p className="text-sm text-muted-foreground">Close the session to stop the clock and see the summary.</p>
              <Button onClick={finish} disabled={finishing}>{finishing ? "Closing…" : "Finish session and see the summary"}</Button>
            </CardContent></Card>
          ) : (
            <Card data-testid="current-lead">
              <CardContent className="grid gap-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span className="tabular-nums">#{current.position}</span>
                      {current.is_hot ? <span className="inline-flex items-center gap-1 rounded-md bg-hkr-red-tint px-1.5 py-0.5 font-medium text-hkr-action"><Flame className="size-3" /> Hot · follow up</span> : null}
                      <OutreachStatusBadge status={current.status} />
                      {current.result !== "pending" ? <span className="rounded-md bg-muted px-1.5 py-0.5">Already recorded: {RESULT_TEXT[current.result]}</span> : null}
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

                {/* the main button never moves: open the chat, send in WhatsApp, come back to the same spot */}
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="lg" onClick={mainStep} data-testid="main-step"
                    className={cn("h-14 min-w-60 text-base", !chatOpen && "bg-[#1F9D55] text-white hover:bg-[#188046]")}>
                    {chatOpen
                      ? <><Check /> Sent → {autoNext ? "open next" : "next"} <kbd className="ml-2 rounded bg-white/20 px-1.5 text-xs">Enter</kbd></>
                      : <><MessageCircle /> Open WhatsApp <kbd className="ml-2 rounded bg-white/20 px-1.5 text-xs">Enter</kbd></>}
                  </Button>
                  <Button variant="outline" onClick={() => copyMessage()} disabled={!message.trim()} title="M" data-testid="copy-message"><Copy /> Copy message</Button>
                  <Button variant="outline" onClick={() => record("call", false)} title="C" data-testid="call-made"><Phone /> Call made</Button>
                  <Button variant="ghost" size="sm" onClick={() => record("skipped", false)} title="S" data-testid="skip"><SkipForward /> Skip</Button>
                  <Button variant="ghost" size="sm" onClick={() => record("no_whatsapp", false)} title="X" data-testid="no-whatsapp">No WhatsApp</Button>
                  {chatOpen ? <Button variant="ghost" size="sm" onClick={() => openChat(current)} title="W">Open the chat again</Button> : null}
                </div>
                <p className="-mt-2 h-4 text-xs text-hkr-ok" aria-live="polite">{flash}</p>
                {tooLong ? (
                  <p className="-mt-2 text-xs text-hkr-warn">This message is too long to be written by the link: the chat opens empty and the message is already copied — paste it with Ctrl+V.</p>
                ) : null}

                <div className="grid gap-2">
                  <p className="text-xs font-medium text-muted-foreground">Status after this contact — optional (keys 1–8, 0 = leave as it is)</p>
                  <div className="flex flex-wrap gap-1.5" data-testid="status-chips">
                    {OUTREACH_STATUSES.map((s, i) => (
                      <button key={s.value} type="button" onClick={() => setStatus((v) => (v === s.value ? null : s.value))} data-testid={`status-${s.value}`}
                        className={cn("rounded-lg border px-2.5 py-1.5 text-sm", status === s.value ? "border-hkr-accent bg-hkr-accent-tint font-medium" : "bg-card hover:bg-muted/60")}>
                        <kbd className="mr-1.5 text-xs text-muted-foreground">{i + 1}</kbd>{s.label}
                      </button>
                    ))}
                  </div>
                  <Input ref={noteRef} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for this lead — optional (N to write, Enter saves and moves on)" data-testid="lead-note" />
                </div>

                <div className="grid gap-2 border-t pt-3">
                  <p className="text-xs font-medium text-muted-foreground">
                    Contact history · {current.contacts + current.events.filter((e) => e.id.startsWith("local-")).length} contacts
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
          )}

          <p className="text-xs text-muted-foreground">
            Keys: <b>Enter</b> open the chat, then sent → next · <b>C</b> call made · <b>S</b> skip · <b>X</b> not on WhatsApp · <b>M</b> copy message ·
            <b> 1–8</b> status · <b>N</b> note · <b>U</b> undo · <b>P</b> pause · <b>W</b> open the chat again
          </p>
        </div>

        <div className="grid content-start gap-4">
          <Card>
            <CardContent className="grid gap-2">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium">Message</p>
                <Button size="xs" variant="outline" onClick={() => copyMessage()} disabled={!message.trim()}><Copy /> Copy</Button>
              </div>
              <Textarea rows={7} value={message} data-testid="session-message"
                onChange={(e) => changeMessage(e.target.value)}
                placeholder="Paste the broadcast message here." className="text-xs" />
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={prefill} onChange={(e) => savePrefs({ prefill: e.target.checked })} />
                Write the message in the chat (you only press send)
              </label>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={autoNext} onChange={(e) => savePrefs({ autoNext: e.target.checked })} data-testid="auto-next" />
                After “Sent”, open the next chat by itself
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

          <Card>
            <CardContent className="grid gap-2">
              <p className="text-sm font-medium">Queue</p>
              <ol className="max-h-[26rem] overflow-auto text-sm" data-testid="queue-list">
                {leads.map((l, i) => (
                  <li key={l.item}>
                    <button type="button" onClick={() => { setIndex(i); setOpened(null); setStatus(null); setNote(""); }}
                      className={cn("flex w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-muted/60", i === index && "bg-hkr-accent-tint")}>
                      <span className="w-7 shrink-0 text-xs text-muted-foreground tabular-nums">{l.position}</span>
                      <span className={cn("min-w-0 flex-1 truncate", l.result !== "pending" && "text-muted-foreground")}>{l.is_hot ? "🔥 " : ""}{l.company}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{l.status_set ? outreachLabel(l.status_set) : RESULT_TEXT[l.result]}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
