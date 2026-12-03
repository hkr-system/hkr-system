"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addCorrection } from "@/app/(app)/corrections-actions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export type Correction = { id: string; target_id: string; body: string; created_at: string; created_by: string | null; when: string; who: string };

/** The corrections under a note or an escalation, oldest first. */
export function CorrectionList({ items }: { items: Correction[] }) {
  if (!items.length) return null;
  return (
    <ul className="mt-1 grid gap-1" data-testid="corrections">
      {items.map((c) => (
        <li key={c.id} className="rounded-md border-l-2 border-amber-400 bg-amber-50/60 px-2 py-1 text-sm">
          <span className="block text-xs text-amber-900">Correction · {c.when} · {c.who}</span>
          <span className="whitespace-pre-wrap">{c.body}</span>
        </li>
      ))}
    </ul>
  );
}

/** "Add correction" (the author of the original or an admin). */
export function AddCorrection({ target, id }: { target: "order_events" | "escalations"; id: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  if (!open) {
    return <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setOpen(true)} data-testid="add-correction">Add correction</button>;
  }
  return (
    <div className="mt-1 grid gap-1.5" data-testid="correction-form">
      <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} aria-label="Correction" placeholder="What is the correct information? The original stays visible, marked as corrected." autoFocus />
      <div className="flex items-center gap-2">
        <Button size="xs" disabled={busy || !text.trim()}
          onClick={() => start(async () => {
            const r = await addCorrection(target, id, text);
            if (r.error) { setError(r.error); return; }
            setOpen(false); setText(""); setError(""); router.refresh();
          })}>Save correction</Button>
        <Button size="xs" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
        {error ? <span className="text-xs text-destructive" role="alert">{error}</span> : null}
      </div>
    </div>
  );
}
