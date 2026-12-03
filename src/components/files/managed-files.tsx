"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Archive, Pencil, RotateCcw } from "lucide-react";
import { archiveFile, renameFile, replaceFile, restoreFile } from "@/app/(app)/accounts/actions";
import { FileUpload } from "@/components/orders/file-upload";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FILE_KINDS, type FileKind } from "@/lib/orders/constants";
import { formatDateTime } from "@/lib/format";

// Files with Rename · Replace (new version) · Archive, and the archive with Restore (Atreyi's feedback, Gabriel Dec 3 2026).
// Nothing is deleted. Our invoice (INV-HK), credit notes (CN) and price lists (PL): only the admin. The database decides
// (file_can_manage); these buttons only follow it.
export type ManagedFile = {
  id: string; kind: string; file_name: string; created_at: string; owner_table: string; owner_id: string | null;
  archived_at: string | null; archived_by: string | null; archive_reason: string | null; replaces_id: string | null;
};
export type FileEvent = { file_id: string; action: string; detail: string | null; created_at: string; user_id: string | null };

const PROTECTED = new Set(["INV-HK", "CN", "PL"]);

export function ManagedFiles({ files, events, names, role, accountId, accountCode, timezone, orderNumbers, orderNumber, emptyText }: {
  files: ManagedFile[]; events: FileEvent[]; names: Record<string, string>; role: string; accountId: string; accountCode: string;
  timezone: string; orderNumbers?: Record<string, string>; orderNumber?: string; emptyText: string;
}) {
  const [showArchived, setShowArchived] = useState(false);
  const active = files.filter((f) => !f.archived_at);
  const archived = files.filter((f) => f.archived_at);
  const showOrder = Boolean(orderNumbers);
  const byId = new Map(files.map((f) => [f.id, f]));
  return (
    <div className="grid gap-2" data-testid="managed-files">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="px-3 py-2 text-left font-medium">File</th>
              <th className="px-3 py-2 text-left font-medium">Type</th>
              {showOrder ? <th className="px-3 py-2 text-left font-medium">Order</th> : null}
              <th className="px-3 py-2 text-left font-medium">Uploaded</th>
              <th className="px-3 py-2 text-right font-medium"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {[...active, ...(showArchived ? archived : [])].map((f) => (
              <Row key={f.id} f={f} history={events.filter((e) => e.file_id === f.id)} older={f.replaces_id ? byId.get(f.replaces_id) ?? null : null}
                names={names} role={role} accountId={accountId} accountCode={accountCode} timezone={timezone}
                orderLabel={showOrder ? (f.owner_table === "orders" && f.owner_id ? orderNumbers?.[f.owner_id] ?? "order" : null) : undefined}
                orderNumber={orderNumber ?? (f.owner_table === "orders" && f.owner_id ? orderNumbers?.[f.owner_id] : undefined)} />
            ))}
            {!active.length ? <tr><td colSpan={showOrder ? 5 : 4} className="px-3 py-4 text-center text-muted-foreground">{emptyText}</td></tr> : null}
          </tbody>
        </table>
      </div>
      {archived.length ? (
        <button type="button" className="justify-self-start px-3 text-xs text-muted-foreground underline" onClick={() => setShowArchived(!showArchived)}
          data-testid="toggle-archived">
          {showArchived ? "Hide archived files" : `Show archived files (${archived.length})`}
        </button>
      ) : null}
    </div>
  );
}

function Row({ f, history, older, names, role, accountId, accountCode, timezone, orderLabel, orderNumber }: {
  f: ManagedFile; history: FileEvent[]; older: ManagedFile | null; names: Record<string, string>; role: string; accountId: string;
  accountCode: string; timezone: string; orderLabel?: string | null; orderNumber?: string;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<null | "rename" | "archive">(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const isAdmin = role === "admin";
  const canManage = isAdmin || (role === "account_specialist" && !PROTECTED.has(f.kind));
  const canReplace = canManage && (f.owner_table === "orders" || f.owner_table === "accounts");
  const who = (id: string | null) => (id ? names[id] ?? "someone" : "system");
  const run = (fn: () => Promise<{ error?: string }>) => start(async () => {
    setError("");
    const r = await fn();
    if (r.error) { setError(r.error); return; }
    setMode(null); setText(""); router.refresh();
  });
  const label = FILE_KINDS.find((k) => k.kind === f.kind)?.label ?? f.kind;
  return (
    <tr className={`border-b align-top last:border-0 ${f.archived_at ? "bg-muted/40 text-muted-foreground" : ""}`} data-testid="file-row" data-file={f.file_name}>
      <td className="px-3 py-2">
        <a href={`/api/files/${f.id}`} target="_blank" rel="noreferrer" className={`break-all hover:underline ${f.archived_at ? "line-through" : ""}`}>{f.file_name}</a>
        {older ? <span className="block text-xs text-muted-foreground">New version of {older.file_name}</span> : null}
        {f.archived_at ? (
          <span className="block text-xs text-amber-800" data-testid="file-archived">
            Archived {formatDateTime(f.archived_at, timezone)} by {who(f.archived_by)} · {f.archive_reason}
          </span>
        ) : null}
        {history.length ? (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">History ({history.length})</summary>
            <ul className="grid gap-0.5 pt-1" data-testid="file-history">
              {history.map((e, i) => <li key={i}>{formatDateTime(e.created_at, timezone)} · {who(e.user_id)} · {e.detail}</li>)}
            </ul>
          </details>
        ) : null}
        {mode === "rename" ? (
          <span className="mt-1 flex flex-wrap items-center gap-2">
            <Input value={text} onChange={(e) => setText(e.target.value)} className="h-8 w-72" aria-label="New file name" autoFocus />
            <Button size="xs" disabled={busy || !text.trim()} onClick={() => run(() => renameFile(f.id, text))}>Save name</Button>
            <Button size="xs" variant="ghost" onClick={() => setMode(null)}>Cancel</Button>
          </span>
        ) : null}
        {mode === "archive" ? (
          <span className="mt-1 flex flex-wrap items-center gap-2">
            <Input value={text} onChange={(e) => setText(e.target.value)} className="h-8 w-72" aria-label="Why archive it" placeholder="Why? e.g. duplicate of the order copy" autoFocus />
            <Button size="xs" disabled={busy || !text.trim()} onClick={() => run(() => archiveFile(f.id, text))} data-testid="file-archive-confirm">Archive</Button>
            <Button size="xs" variant="ghost" onClick={() => setMode(null)}>Cancel</Button>
          </span>
        ) : null}
        {error ? <span className="block text-xs text-destructive" role="alert">{error}</span> : null}
      </td>
      <td className="px-3 py-2 text-xs">{label}</td>
      {orderLabel !== undefined ? (
        <td className="px-3 py-2 text-xs">{orderLabel && f.owner_id ? <Link href={`/orders/${f.owner_id}`} className="hover:underline">{orderLabel}</Link> : "—"}</td>
      ) : null}
      <td className="px-3 py-2 text-xs whitespace-nowrap">{formatDateTime(f.created_at, timezone)}</td>
      <td className="px-3 py-2">
        <div className="flex flex-wrap items-center justify-end gap-1">
          {f.archived_at ? (
            isAdmin ? <Button size="xs" variant="outline" disabled={busy} onClick={() => run(() => restoreFile(f.id))} data-testid="file-restore"><RotateCcw className="size-3" /> Restore</Button> : null
          ) : canManage ? (
            <>
              <Button size="xs" variant="ghost" onClick={() => { setMode("rename"); setText(f.file_name); }} data-testid="file-rename"><Pencil className="size-3" /> Rename</Button>
              {canReplace ? (
                <FileUpload accountId={accountId} accountCode={accountCode} orderId={f.owner_table === "orders" ? f.owner_id : null}
                  orderNumber={f.owner_table === "orders" ? orderNumber ?? null : null} kinds={[f.kind as FileKind]} label="Replace"
                  testId="file-replace" onUploaded={async (newId) => { const r = await replaceFile(f.id, newId); if (r.error) setError(r.error); }} />
              ) : null}
              <Button size="xs" variant="ghost" onClick={() => { setMode("archive"); setText(""); }} data-testid="file-archive"><Archive className="size-3" /> Archive</Button>
            </>
          ) : null}
        </div>
      </td>
    </tr>
  );
}
