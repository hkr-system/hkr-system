import { cn } from "@/lib/utils";
import { OUTREACH_STATUS_STYLES, outreachLabel, type OutreachStatus } from "@/lib/leads/outreach";

export function OutreachStatusBadge({ status, className }: { status: OutreachStatus | null | undefined; className?: string }) {
  return (
    <span data-testid="outreach-status"
      className={cn("inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", OUTREACH_STATUS_STYLES[status ?? "none"], className)}>
      {outreachLabel(status)}
    </span>
  );
}
