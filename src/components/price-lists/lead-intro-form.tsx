"use client";

import { useActionState } from "react";
import { saveLeadIntro, type PlState } from "@/app/(app)/price-lists/actions";
import { EditLock } from "@/components/edit-lock";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

// Admin: the text printed right after "Date … · Grade A+++ · USD · FOB Hong Kong" on the Text and WhatsApp lead lists, per brand.
export function LeadIntroForm({ iphone, samsung, bare = false }: { iphone: string; samsung: string; bare?: boolean }) {
  const [state, action, pending] = useActionState<PlState, FormData>(saveLeadIntro, {});
  const form = (
      <form action={action} className="grid gap-2" data-testid="lead-intro-form">
        <p className="text-xs text-muted-foreground">Text after the date line of the Text and WhatsApp price lists — lead lists AND client lists. *bold* shows as bold in WhatsApp. Empty = nothing.</p>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="grid gap-1 text-xs text-muted-foreground">iPhone
            <Textarea name="iphone" defaultValue={iphone} rows={9} className="font-mono text-xs text-foreground" aria-label="iPhone lead list text" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">Samsung
            <Textarea name="samsung" defaultValue={samsung} rows={9} className="font-mono text-xs text-foreground" aria-label="Samsung lead list text" />
          </label>
        </div>
        <div className="flex items-center gap-2">
          <Button type="submit" size="sm" disabled={pending} data-testid="lead-intro-save">{pending ? "Saving…" : "Save text"}</Button>
          {state.error ? <span className="text-xs text-destructive">{state.error}</span> : null}
          {state.message ? <span className="text-xs text-emerald-700" data-testid="lead-intro-saved">{state.message}</span> : null}
        </div>
      </form>
  );
  return bare ? form : <EditLock label="Edit text" testId="lead-intro-lock">{form}</EditLock>;
}
