"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "radix-ui";
import { Eye, Loader2, RotateCcw, Trash2, X } from "lucide-react";
import {
  Badge,
  Button,
  Caption,
  EmptyState,
  InlineCode,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from "@/components/ui/index.tsx";
import type { AdminToolSaveItem } from "@/lib/tool-saves/repository";

const dateFormatter = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });

type Props = {
  items: readonly AdminToolSaveItem[];
  canModerate: boolean;
};

export function SavesModerationClient({ items, canModerate }: Props) {
  const router = useRouter();
  const [selected, setSelected] = useState<AdminToolSaveItem | null>(null);
  const [pendingAction, setPendingAction] = useState<{ saveId: string; action: "restore" | "delete" } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const runModeration = async (saveId: string, action: "restore" | "delete") => {
    setSubmitting(true);
    try {
      const response = await fetch("/api/admin/saves", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ saveId, action }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!response.ok) {
        toast.error(data.error?.message ?? "Moderation action failed.");
        return;
      }
      toast.success(action === "restore" ? "Save restored and reports cleared." : "Save removed.");
      setPendingAction(null);
      setSelected(null);
      router.refresh();
    } catch {
      toast.error("Moderation action failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (items.length === 0) {
    return <EmptyState description="No saved snapshots match this filter right now." title="Nothing to moderate" />;
  }

  return (
    <>
      <Table className="min-w-[860px] border-collapse">
        <TableHeader>
          <TableRow>
            <TableHead className="w-[240px]">Title & Slug</TableHead>
            <TableHead className="w-[140px]">Tool</TableHead>
            <TableHead className="w-[150px]">Owner</TableHead>
            <TableHead className="w-[110px]">Visibility</TableHead>
            <TableHead className="w-[100px]">Status</TableHead>
            <TableHead className="w-[90px]">Reports</TableHead>
            <TableHead className="w-[140px]">Updated</TableHead>
            <TableHead className="w-[110px] text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => (
            <TableRow key={item.id}>
              <TableCell>
                <div className="font-medium text-foreground">{item.title}</div>
                <InlineCode className="mt-0.5 text-[11px]">{item.slug}</InlineCode>
              </TableCell>
              <TableCell>
                <span className="text-xs text-foreground">{item.toolName}</span>
              </TableCell>
              <TableCell>
                {item.isAnonymous ? (
                  <Badge variant="outline">Anonymous</Badge>
                ) : (
                  <div className="truncate text-xs">
                    <div className="font-medium">{item.ownerName ?? "Account"}</div>
                    {item.ownerEmail ? <Caption className="block truncate">{item.ownerEmail}</Caption> : null}
                  </div>
                )}
              </TableCell>
              <TableCell>
                <Badge
                  className={`capitalize ${
                    item.visibility === "private"
                      ? "border-warning/30 bg-warning-soft text-warning"
                      : item.visibility === "unlisted"
                        ? "border-primary/25 bg-accent text-primary"
                        : "border-success/30 bg-success-soft text-success"
                  }`}
                  variant="outline"
                >
                  {item.visibility}
                </Badge>
              </TableCell>
              <TableCell>
                <Badge
                  className="capitalize"
                  variant={
                    item.status === "flagged" ? "destructive" : item.status === "deleted" ? "outline" : "default"
                  }
                >
                  {item.status}
                </Badge>
              </TableCell>
              <TableCell>
                <span className="text-xs font-medium">{item.reports.length}</span>
              </TableCell>
              <TableCell>
                <Caption>{dateFormatter.format(new Date(item.updatedAt))}</Caption>
              </TableCell>
              <TableCell className="text-right">
                <Button onClick={() => setSelected(item)} size="xs" type="button" variant="outline">
                  <Eye aria-hidden="true" className="size-3.5" />
                  Inspect
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <Dialog.Root
        onOpenChange={(open) => {
          if (!open) {
            setSelected(null);
            setPendingAction(null);
          }
        }}
        open={Boolean(selected)}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] data-[state=open]:animate-[canopy-fade-in_var(--duration-overlay)_var(--ease-out)] data-[state=closed]:animate-[canopy-fade-out_var(--duration-overlay-exit)_var(--ease-out)] motion-reduce:animate-none" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 flex max-h-[86vh] w-[min(94vw,760px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl data-[state=open]:animate-[canopy-dialog-in_var(--duration-overlay)_var(--ease-out)] data-[state=closed]:animate-[canopy-dialog-out_var(--duration-overlay-exit)_var(--ease-out)] motion-reduce:animate-none">
            {selected ? (
              <>
                <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
                  <div className="min-w-0">
                    <Dialog.Title className="truncate text-base font-semibold">{selected.title}</Dialog.Title>
                    <Dialog.Description className="mt-0.5 text-xs text-muted-foreground">
                      {selected.toolName} · <InlineCode>{selected.slug}</InlineCode> · {selected.byteSize} bytes
                    </Dialog.Description>
                  </div>
                  <Button
                    aria-label="Close"
                    onClick={() => setSelected(null)}
                    size="icon-xs"
                    type="button"
                    variant="ghost"
                  >
                    <X aria-hidden="true" className="size-4" />
                  </Button>
                </div>

                <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
                  {selected.description ? (
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Description
                      </h4>
                      <p className="mt-1 whitespace-pre-wrap text-sm">{selected.description}</p>
                    </div>
                  ) : null}

                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Reports ({selected.reports.length})
                    </h4>
                    {selected.reports.length === 0 ? (
                      <p className="mt-1 text-xs text-muted-foreground">No user reports recorded.</p>
                    ) : (
                      <ul className="mt-2 space-y-2">
                        {selected.reports.map((report) => (
                          <li className="rounded-md border border-border bg-muted/30 p-2.5 text-xs" key={report.id}>
                            <div className="flex items-center justify-between gap-2">
                              <Badge className="capitalize" variant="destructive">
                                {report.reason}
                              </Badge>
                              <Caption>{dateFormatter.format(new Date(report.createdAt))}</Caption>
                            </div>
                            {report.note ? (
                              <p className="mt-1.5 whitespace-pre-wrap text-foreground">{report.note}</p>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Saved Payload (plain text — never executed)
                    </h4>
                    <pre className="mt-2 max-h-72 overflow-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs text-foreground">
                      {JSON.stringify(selected.payload, null, 2)}
                    </pre>
                  </div>
                </div>

                {canModerate ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3.5">
                    {pendingAction && pendingAction.saveId === selected.id ? (
                      <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-foreground">
                          {pendingAction.action === "restore"
                            ? "Confirm restoring this save to active and clearing its reports?"
                            : "Confirm removing this save from public access?"}
                        </span>
                        <div className="flex items-center gap-2">
                          <Button
                            disabled={submitting}
                            onClick={() => setPendingAction(null)}
                            size="xs"
                            type="button"
                            variant="ghost"
                          >
                            Cancel
                          </Button>
                          <Button
                            disabled={submitting}
                            onClick={() => void runModeration(pendingAction.saveId, pendingAction.action)}
                            size="xs"
                            type="button"
                            variant={pendingAction.action === "delete" ? "destructive" : "default"}
                          >
                            {submitting ? <Loader2 aria-hidden="true" className="size-3.5 animate-spin" /> : null}
                            Confirm
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <Caption>All moderation actions are written to the Admin audit log.</Caption>
                        <div className="flex items-center gap-2">
                          {selected.status !== "active" ? (
                            <Button
                              onClick={() => setPendingAction({ saveId: selected.id, action: "restore" })}
                              size="xs"
                              type="button"
                              variant="outline"
                            >
                              <RotateCcw aria-hidden="true" className="size-3.5" />
                              Restore
                            </Button>
                          ) : null}
                          {selected.status !== "deleted" ? (
                            <Button
                              onClick={() => setPendingAction({ saveId: selected.id, action: "delete" })}
                              size="xs"
                              type="button"
                              variant="destructive"
                            >
                              <Trash2 aria-hidden="true" className="size-3.5" />
                              Delete
                            </Button>
                          ) : null}
                        </div>
                      </>
                    )}
                  </div>
                ) : null}
              </>
            ) : null}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
