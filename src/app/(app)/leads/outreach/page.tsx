import type { Metadata } from "next";
import Link from "next/link";
import { checkSection, userCan } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { loadTeam } from "@/lib/leads/service";
import { DEFAULT_FOLLOW_UP_HOURS, REGIONS, REGION_ORDER, formatDuration, workedSeconds, type OutreachRegion } from "@/lib/leads/outreach";
import { formatDateTime, shortZone } from "@/lib/format";
import { NoAccess } from "@/components/no-access";
import { PageHeader } from "@/components/coming-soon";
import { OutreachStart, type RegionRow } from "@/components/leads/outreach-start";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const metadata: Metadata = { title: "Outreach" };

export default async function OutreachPage() {
  const access = await checkSection("leads");
  if (!access.allowed || access.readOnly) return <NoAccess />;
  const { user } = access;
  const db = await createClient();

  const [{ data: overview }, { data: sessions }, { data: stats }, { data: hoursRow }, team] = await Promise.all([
    db.rpc("outreach_overview"),
    db.from("outreach_sessions")
      .select("id, user_id, region, requested_size, message, status, started_at, finished_at, paused_at, paused_seconds")
      .order("started_at", { ascending: false }).limit(40),
    db.from("outreach_session_stats").select("*"),
    db.from("settings").select("value").eq("key", "outreach_follow_up_hours").maybeSingle(),
    loadTeam(db),
  ]);
  const hours = Number(hoursRow?.value) > 0 ? Number(hoursRow?.value) : DEFAULT_FOLLOW_UP_HOURS;
  const names = new Map(team.map((t) => [t.user_id, t.full_name]));
  const statBy = new Map((stats ?? []).map((s) => [s.session_id, s]));

  const regions: RegionRow[] = REGION_ORDER.map((r) => {
    const o = (overview ?? []).find((x) => x.region === r);
    return {
      region: r, hot_due: o?.hot_due ?? 0, cold_ready: o?.cold_ready ?? 0, never_contacted: o?.never_contacted ?? 0,
      waiting: o?.waiting ?? 0, oldest: o?.oldest_contact ?? null,
    };
  });
  // Auto = the region whose cold leads have waited longest (never contacted wins) — same rule as the database.
  const withCold = regions.filter((r) => r.cold_ready > 0);
  const autoRegion: OutreachRegion | null =
    withCold.find((r) => r.never_contacted > 0)?.region ??
    [...withCold].sort((a, b) => (a.oldest ?? "").localeCompare(b.oldest ?? ""))[0]?.region ?? null;

  const mine = (sessions ?? []).filter((s) => s.user_id === user.id);
  const active = mine.find((s) => s.status === "active");
  const lastMessage = mine.find((s) => s.message)?.message ?? "";
  const label = (r: string) => REGIONS.find((x) => x.value === r)?.label ?? r;
  const now = new Date();

  return (
    <>
      <PageHeader title="Outreach" description={`Work a block of leads one by one on WhatsApp. A lead comes back ${hours} hours after its last contact; hot leads always go first.`} />

      {active ? (
        <Card className="mb-6 border-hkr-accent" data-testid="active-session">
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm">
              <b>You have an open session</b> · {label(active.region)} · {statBy.get(active.id)?.done ?? 0} of {statBy.get(active.id)?.total ?? 0} leads done
              <span className="block text-xs text-muted-foreground">Started {formatDateTime(active.started_at, user.timezone)} {shortZone(user.timezone)}</span>
            </div>
            <Button asChild><Link href={`/leads/outreach/${active.id}`}>Continue</Link></Button>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <Card>
          <CardHeader><CardTitle>{active ? "Next session" : "New session"}</CardTitle></CardHeader>
          <CardContent>
            {active ? (
              <p className="text-sm text-muted-foreground">Finish the open session to start another one.</p>
            ) : (
              <OutreachStart regions={regions} autoRegion={autoRegion} lastMessage={lastMessage} hours={hours}
                canLoadList={user.role === "admin" || userCan(user, "price-lists")} />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Where each region stands</CardTitle></CardHeader>
          <CardContent className="px-0">
            <Table data-testid="region-table">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Region</TableHead>
                  <TableHead className="text-right" title="Hot leads whose follow-up is due">Hot due</TableHead>
                  <TableHead className="text-right" title="Leads that can be contacted now">Ready</TableHead>
                  <TableHead className="text-right" title="Never contacted">New</TableHead>
                  <TableHead className="pr-4 text-right" title={`Contacted in the last ${hours} hours`}>Resting</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {regions.filter((r) => r.region !== "ROW" || r.cold_ready + r.hot_due + r.waiting > 0).map((r) => (
                  <TableRow key={r.region}>
                    <TableCell className="pl-4">{label(r.region)}{r.region === autoRegion ? <span className="ml-1 text-xs text-hkr-accent">next</span> : null}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.hot_due}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.cold_ready}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.never_contacted}</TableCell>
                    <TableCell className="pr-4 text-right tabular-nums">{r.waiting}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="px-4 pt-3 text-xs text-muted-foreground">
              Ready = can be contacted now. Resting = contacted less than {hours} hours ago (exact hours, the same in every time zone).
            </p>
          </CardContent>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader><CardTitle>Sessions</CardTitle></CardHeader>
        <CardContent className="px-0">
          <Table data-testid="sessions-table">
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Started ({shortZone(user.timezone)})</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>Region</TableHead>
                <TableHead className="text-right">Leads</TableHead>
                <TableHead className="text-right">Time</TableHead>
                <TableHead className="text-right">Per lead</TableHead>
                <TableHead className="text-right" title="Following up, interested, qualified, sample order or converted">Positive</TableHead>
                <TableHead className="text-right">Not interested</TableHead>
                <TableHead className="pr-4" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {(sessions ?? []).map((s) => {
                const st = statBy.get(s.id);
                const secs = workedSeconds(s, now);
                const done = st?.done ?? 0;
                return (
                  <TableRow key={s.id}>
                    <TableCell className="pl-4">{formatDateTime(s.started_at, user.timezone)}</TableCell>
                    <TableCell>{names.get(s.user_id) ?? "—"}</TableCell>
                    <TableCell>{label(s.region)}</TableCell>
                    <TableCell className="text-right tabular-nums">{done} / {st?.total ?? 0}</TableCell>
                    <TableCell className="text-right tabular-nums">{s.status === "active" ? "open" : formatDuration(secs)}</TableCell>
                    <TableCell className="text-right tabular-nums">{s.status === "finished" && done ? formatDuration(secs / done) : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{st?.positive ?? 0}</TableCell>
                    <TableCell className="text-right tabular-nums">{st?.not_interested ?? 0}</TableCell>
                    <TableCell className="pr-4 text-right">
                      <Link href={`/leads/outreach/${s.id}`} className="text-sm text-hkr-accent hover:underline">{s.status === "active" ? "Open" : "Summary"}</Link>
                    </TableCell>
                  </TableRow>
                );
              })}
              {!sessions?.length ? (
                <TableRow><TableCell colSpan={9} className="py-8 text-center text-muted-foreground">No sessions yet.</TableCell></TableRow>
              ) : null}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
