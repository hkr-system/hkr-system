"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { BLOCK_SIZES, MAX_BLOCK, REGIONS, type OutreachRegion } from "@/lib/leads/outreach";
import { startOutreach } from "@/app/(app)/leads/outreach/actions";
import { cn } from "@/lib/utils";

export type RegionRow = { region: OutreachRegion; hot_due: number; cold_ready: number; never_contacted: number; waiting: number; oldest: string | null };

function Choice({ name, value, checked, onChange, children, testId }: {
  name: string; value: string; checked: boolean; onChange: () => void; children: React.ReactNode; testId?: string;
}) {
  return (
    <label data-testid={testId}
      className={cn("cursor-pointer rounded-lg border px-3 py-2 text-sm select-none", checked ? "border-hkr-accent bg-hkr-accent-tint font-medium" : "bg-card hover:bg-muted/60")}>
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} className="sr-only" />
      {children}
    </label>
  );
}

export function OutreachStart({ regions, autoRegion, lastMessage, canLoadList, hours }: {
  regions: RegionRow[]; autoRegion: OutreachRegion | null; lastMessage: string; canLoadList: boolean; hours: number;
}) {
  const [state, action, pending] = useActionState(startOutreach, {});
  const [region, setRegion] = useState<string>("AUTO");
  const [size, setSize] = useState<string>("100");
  const [other, setOther] = useState("50");
  const [includeHot, setIncludeHot] = useState(true);
  const [message, setMessage] = useState(lastMessage);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState("");

  const hotDue = regions.reduce((n, r) => n + r.hot_due, 0);
  const picked = region === "AUTO" ? autoRegion : (region as OutreachRegion);
  const cold = regions.find((r) => r.region === picked)?.cold_ready ?? 0;
  const want = Math.min(Math.max(Math.floor(Number(size === "other" ? other : size)) || 0, 0), MAX_BLOCK);
  const hot = includeHot ? Math.min(hotDue, want) : 0;
  const fromRegion = Math.min(cold, Math.max(want - hot, 0));
  const label = (r: string | null) => REGIONS.find((x) => x.value === r)?.label ?? "—";

  async function loadList() {
    setLoading(true); setListError("");
    try {
      const res = await fetch("/api/price-lists/lead/iphone/wa", { cache: "no-store" });
      if (!res.ok) throw new Error(await res.text());
      setMessage(await res.text());
    } catch {
      setListError("Could not load the lead price list.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form action={action} className="grid gap-5" data-testid="outreach-start">
      <div className="grid gap-2">
        <Label>1. Region</Label>
        <div className="flex flex-wrap gap-2">
          <Choice name="region" value="AUTO" checked={region === "AUTO"} onChange={() => setRegion("AUTO")}>
            Auto{autoRegion ? <span className="text-muted-foreground"> · {label(autoRegion)} is next</span> : null}
          </Choice>
          {regions.filter((r) => r.region !== "ROW" || r.cold_ready + r.hot_due + r.waiting > 0).map((r) => (
            <Choice key={r.region} name="region" value={r.region} checked={region === r.region} onChange={() => setRegion(r.region)} testId={`region-${r.region}`}>
              {label(r.region)} <span className="text-muted-foreground tabular-nums">· {r.cold_ready}</span>
            </Choice>
          ))}
        </div>
      </div>

      <div className="grid gap-2">
        <Label>2. How many leads</Label>
        <div className="flex flex-wrap items-center gap-2">
          {BLOCK_SIZES.map((n) => (
            <Choice key={n} name="size" value={String(n)} checked={size === String(n)} onChange={() => setSize(String(n))}>{n}</Choice>
          ))}
          <Choice name="size" value="other" checked={size === "other"} onChange={() => setSize("other")}>Other</Choice>
          {size === "other" ? (
            <Input name="size_other" type="number" min={1} max={MAX_BLOCK} value={other} onChange={(e) => setOther(e.target.value)} className="w-24" aria-label="Number of leads" />
          ) : null}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="include_hot" checked={includeHot} onChange={(e) => setIncludeHot(e.target.checked)} className="size-4" />
          Start with the hot leads waiting for a follow-up ({hotDue} due, every region)
        </label>
      </div>

      <div className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor="outreach-message">3. Message to send (it is written in the chat and copied for you)</Label>
          <div className="flex gap-2">
            {lastMessage && message !== lastMessage ? (
              <Button type="button" size="xs" variant="outline" onClick={() => setMessage(lastMessage)}>Use my last message</Button>
            ) : null}
            {canLoadList ? (
              <Button type="button" size="xs" variant="outline" onClick={loadList} disabled={loading}>
                {loading ? "Loading…" : "Use the lead price list (WhatsApp text)"}
              </Button>
            ) : null}
          </div>
        </div>
        <Textarea id="outreach-message" name="message" rows={8} value={message} onChange={(e) => setMessage(e.target.value)}
          placeholder="Paste the broadcast message or the price list here. You can change it during the session." />
        {listError ? <p className="text-xs text-destructive">{listError}</p> : null}
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" size="lg" disabled={pending || hot + fromRegion === 0} data-testid="start-outreach">
          {pending ? "Preparing the queue…" : "Start outreach"}
        </Button>
        <p className="text-sm text-muted-foreground" data-testid="queue-preview">
          {hot + fromRegion === 0
            ? `No lead is due right now. A lead comes back ${hours} hours after its last contact.`
            : <>This queue: <b className="text-foreground tabular-nums">{hot}</b> hot + <b className="text-foreground tabular-nums">{fromRegion}</b> from {label(picked)} = <b className="text-foreground tabular-nums">{hot + fromRegion}</b> leads</>}
        </p>
      </div>
      {state.error ? <p role="alert" className="text-sm text-destructive">{state.error}</p> : null}
    </form>
  );
}
