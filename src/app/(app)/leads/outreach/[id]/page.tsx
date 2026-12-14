import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { checkSection } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import {
  OUTREACH_STATUSES, REGIONS, RESULT_LABELS, formatDuration, outreachLabel, summarize, workedSeconds, type OutreachStatus,
} from "@/lib/leads/outreach";
import { formatDateTime, shortZone } from "@/lib/format";
import { NoAccess } from "@/components/no-access";
import { PageHeader } from "@/components/coming-soon";
import { StatTile } from "@/components/viz";
import { OutreachStatusBadge } from "@/components/leads/outreach-badge";
import { OutreachWorkspace, type WorkLead, type WorkSession } from "@/components/leads/outreach-workspace";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const metadata: Metadata = { title: "Outreach session" };

type SessionRow = WorkSession & { user_id: string; user_name: string | null; status: "active" | "finished"; finished_at: string | null; requested_size: number };
type LeadRow = WorkLead & { done_at: string | null };

const RESULT: Record<string, string> = { pending: "Not worked", sent: "Message sent", call: "Call made", sent_call: "Message sent + call made", skipped: "No contact", no_whatsapp: "Not on WhatsApp" };

export default async function OutreachSessionPage({ params }: PageProps<"/leads/outreach/[id]">) {
  const access = await checkSection("leads");
  if (!access.allowed || access.readOnly) return <NoAccess />;
  const { user } = access;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();

  const db = await createClient();
  const { data } = await db.rpc("outreach_session_data", { p_session: id });
  if (!data) notFound();
  const { session, leads } = data as unknown as { session: SessionRow; leads: LeadRow[] };
  const zone = shortZone(user.timezone);
  const regionLabel = REGIONS.find((r) => r.value === session.region)?.label ?? session.region;

  if (session.status === "active" && session.user_id === user.id) {
    return (
      <>
        <PageHeader title={`Outreach · ${regionLabel}`} description={`Started ${formatDateTime(session.started_at, user.timezone)} ${zone}`}>
          <Link href="/leads/outreach" className="text-sm text-muted-foreground hover:underline">← Outreach</Link>
        </PageHeader>
        <OutreachWorkspace session={session} leads={leads} timeZone={user.timezone} zone={zone} />
      </>
    );
  }

  // Finished (or someone else's open session, seen by an admin): the summary.
  const s = summarize(leads);
  const seconds = workedSeconds(session, new Date(session.now));
  const statusRows = [
    ...OUTREACH_STATUSES.map((st) => ({ key: st.value as string, label: st.label })),
    ...Object.entries(RESULT_LABELS).map(([key, label]) => ({ key, label })),
  ].map((r) => ({ ...r, n: s.byStatus.get(r.key) ?? 0 })).filter((r) => r.n > 0);

  return (
    <>
      <PageHeader
        title={`Outreach summary · ${regionLabel}`}
        description={`${session.user_name ?? "—"} · started ${formatDateTime(session.started_at, user.timezone)} ${zone}${session.finished_at ? ` · finished ${formatDateTime(session.finished_at, user.timezone)} ${zone}` : " · still open"}`}>
        <Button asChild variant="outline" size="sm"><Link href="/leads/outreach">Start another session</Link></Button>
      </PageHeader>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-testid="outreach-summary">
        <StatTile label="Leads worked" value={`${s.done} / ${s.total}`} sub={s.pending ? `${s.pending} not worked — back in the pool` : "whole block done"} />
        <StatTile label="Time worked" value={formatDuration(seconds)} sub="pauses not counted" />
        <StatTile label="Per lead" value={s.done ? formatDuration(seconds / s.done) : "—"} sub={seconds && s.done ? `${Math.round((s.done / seconds) * 3600)} leads per hour` : undefined} />
        <StatTile label="Messages sent" value={s.sent} sub={`${s.calls} ${s.calls === 1 ? "call" : "calls"}`} />
        <StatTile label="Hot leads followed up" value={leads.filter((l) => l.is_hot && l.result !== "pending").length} sub={`of ${s.hot} in the queue`} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-sm">How the leads were left</CardTitle></CardHeader>
          <CardContent className="px-0">
            <Table data-testid="summary-status">
              <TableBody>
                {statusRows.map((r) => (
                  <TableRow key={r.key}>
                    <TableCell className="pl-4">{r.label}</TableCell>
                    <TableCell className="pr-4 text-right tabular-nums">{r.n}</TableCell>
                  </TableRow>
                ))}
                {!statusRows.length ? <TableRow><TableCell className="py-6 text-center text-muted-foreground">Nothing recorded.</TableCell></TableRow> : null}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm">Contacted by region</CardTitle></CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableBody>
                {REGIONS.filter((r) => s.byRegion.get(r.value)).map((r) => (
                  <TableRow key={r.value}>
                    <TableCell className="pl-4">{r.label}</TableCell>
                    <TableCell className="pr-4 text-right tabular-nums">{s.byRegion.get(r.value)}</TableCell>
                  </TableRow>
                ))}
                {!s.byRegion.size ? <TableRow><TableCell className="py-6 text-center text-muted-foreground">Nobody contacted.</TableCell></TableRow> : null}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader><CardTitle className="text-sm">Leads of this session</CardTitle></CardHeader>
        <CardContent className="px-0">
          <Table data-testid="summary-leads">
            <TableHeader>
              <TableRow>
                <TableHead className="w-12 pl-4">#</TableHead>
                <TableHead>Lead</TableHead>
                <TableHead>Result</TableHead>
                <TableHead>Status now</TableHead>
                <TableHead>Note</TableHead>
                <TableHead className="pr-4">Done ({zone})</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {leads.map((l) => (
                <TableRow key={l.item}>
                  <TableCell className="pl-4 tabular-nums">{l.position}</TableCell>
                  <TableCell>
                    <Link href={`/leads/${l.lead_id}`} className="font-medium hover:underline">{l.is_hot ? "🔥 " : ""}{l.company}</Link>
                    <span className="block text-xs text-muted-foreground tabular-nums">{l.phone}</span>
                  </TableCell>
                  <TableCell>{RESULT[l.result]}{l.status_set ? <span className="block text-xs text-muted-foreground">→ {outreachLabel(l.status_set as OutreachStatus)}</span> : null}</TableCell>
                  <TableCell><OutreachStatusBadge status={l.status} /></TableCell>
                  <TableCell className="max-w-64 text-xs whitespace-normal text-muted-foreground">{l.note}</TableCell>
                  <TableCell className="pr-4 text-xs text-muted-foreground">{l.done_at ? formatDateTime(l.done_at, user.timezone) : "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
