"use client";

import { useActionState, useEffect, useRef } from "react";
import { MessageCircle, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/native-select";
import { OUTREACH_STATUSES, type OutreachStatus } from "@/lib/leads/outreach";
import { logLeadContact } from "@/app/(app)/leads/outreach/actions";

// Lead page: one row to log a broadcast or a call (with the status it left the lead in) or to change the status alone.
export function LeadContactLogger({ id, status }: { id: string; status: OutreachStatus | null }) {
  const [state, action, pending] = useActionState(logLeadContact, {});
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok) formRef.current?.reset();
  }, [state]);
  return (
    <form ref={formRef} action={action} className="grid gap-2" data-testid="contact-logger">
      <input type="hidden" name="id" value={id} />
      <div className="grid gap-2 sm:grid-cols-[220px_1fr]">
        <NativeSelect name="status" defaultValue="" aria-label="Status after this contact" key={status ?? "none"}>
          <option value="">Status: leave as it is</option>
          {OUTREACH_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </NativeSelect>
        <Input name="note" placeholder="Note — optional" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" name="how" value="whatsapp" size="sm" disabled={pending} data-testid="log-broadcast"><MessageCircle /> Log broadcast message</Button>
        <Button type="submit" name="how" value="call" size="sm" variant="outline" disabled={pending} data-testid="log-call"><Phone /> Log call made</Button>
        <Button type="submit" name="how" value="status" size="sm" variant="ghost" disabled={pending} data-testid="set-status">Only change the status</Button>
        {state.error ? <span role="alert" className="text-xs text-destructive">{state.error}</span> : null}
        {state.ok ? <span className="text-xs text-emerald-700">Saved.</span> : null}
      </div>
    </form>
  );
}
