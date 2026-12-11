import { appHref } from "@/lib/routing/subdomains.ts";
import { AdminPageHeader } from "@/app/admin/(protected)/components/AdminPageHeader";
import {
  Caption,
  InlineCode,
  Overline,
  Strong,
  Text,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/index.tsx";
import { ArrowUpRight, History } from "lucide-react";
import Link from "next/link";
import { requirePagePermission } from "../../../../lib/admin/access";
import { listAuditEventsPage } from "../../../../lib/admin/data";
import { AdminListing } from "../components/AdminListing";
import { AdminFilters } from "../components/AdminFilters";
import { auditEventPresentation, isDeletedAuditAction } from "./eventPresentation";

const dateTimeFormatter = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
});

type AuditSearchParams = Promise<{
  action?: string | string[];
  date?: string | string[];
  q?: string | string[];
  page?: string | string[];
}>;

function valueOf(value: string | string[] | undefined) {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export default async function AuditPage({ searchParams }: { searchParams: AuditSearchParams }) {
  await requirePagePermission("audit", "view");
  const params = await searchParams;
  const query = valueOf(params.q).trim();
  const requestedAction = valueOf(params.action);
  const action = requestedAction === "all" ? "" : requestedAction;
  const requestedDate = valueOf(params.date);
  const date = ["7", "30", "90", "all"].includes(requestedDate) ? requestedDate : "30";
  const days = date === "all" ? null : Number(date);
  const cutoff = days && Number.isFinite(days) ? new Date(Date.now() - days * 24 * 60 * 60 * 1000) : null;
  const requestedPage = Number(valueOf(params.page));
  const pageSize = 25;
  const {
    events,
    total,
    page,
    pageCount,
    actions: retainedActions,
  } = await listAuditEventsPage({
    page: Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1,
    pageSize,
    query,
    action,
    cutoff,
  });
  const actions = [...new Set([...retainedActions, ...(action ? [action] : [])])].sort();
  function pageHref(nextPage: number) {
    const next = new URLSearchParams({ date });
    if (query) next.set("q", query);
    if (action) next.set("action", action);
    if (nextPage > 1) next.set("page", String(nextPage));
    return appHref(`/admin/audit?${next}`);
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <AdminPageHeader
        className="shrink-0"
        description="A chronological record of privileged administrative and access events. Sensitive metadata is redacted."
        title="Audit history"
      />
      <div className="mb-5 shrink-0">
        <AdminFilters
          search={{ key: "q", label: "Search events", placeholder: "Actor, target, or action…" }}
          selects={[
            {
              key: "action",
              label: "Action",
              options: [
                { value: "all", label: "All actions" },
                ...actions.map((value) => ({ value, label: auditEventPresentation(value).label })),
              ],
            },
            {
              key: "date",
              label: "Date range",
              defaultValue: "30",
              options: [
                { value: "7", label: "Last 7 days" },
                { value: "30", label: "Last 30 days" },
                { value: "90", label: "Last 90 days" },
                { value: "all", label: "All retained events" },
              ],
            },
          ]}
        />
      </div>
      {events.length ? (
        <AdminListing
          aria-label="Audit events"
          pagination={{
            "aria-label": "Audit history pages",
            page,
            pageCount,
            getPageHref: pageHref,
            summary: `Showing ${(page - 1) * pageSize + 1}–${(page - 1) * pageSize + events.length} of ${total} events`,
          }}
        >
          <Table className="min-w-[900px] table-fixed border-collapse">
            <TableHeader>
              <TableRow className="bg-muted/60">
                {[
                  ["Actor", "w-[22%]"],
                  ["Event", "w-[20%]"],
                  ["Target", "w-[26%]"],
                  ["Metadata", "w-[32%]"],
                ].map(([heading, width]) => (
                  <TableHead className={`${width} py-3 `} key={heading} scope="col">
                    {heading}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {events.map((event) => {
                const { icon: EventIcon, label } = auditEventPresentation(event.action);
                const isDeletedAction = isDeletedAuditAction(event.action);
                const targetHref = isDeletedAction || event.target.deleted ? undefined : event.target.href;
                return (
                  <TableRow className="align-top hover:bg-muted/30" key={event.id}>
                    <TableCell className="whitespace-normal py-3.5">
                      <Strong className="block text-foreground">{event.actorName ?? "Deleted user"}</Strong>
                      <Caption className="mt-0.5 block break-all text-muted-foreground">
                        {event.actorEmail ?? event.actorUserId}
                      </Caption>
                    </TableCell>
                    <TableCell className="whitespace-normal py-3.5">
                      <div className="flex items-start gap-2.5">
                        <EventIcon
                          aria-hidden="true"
                          className={`mt-0.5 size-[18px] shrink-0 ${isDeletedAction ? "text-destructive" : "text-primary"}`}
                          strokeWidth={1.8}
                        />
                        <div className="min-w-0">
                          <Text
                            className={`block font-medium ${isDeletedAction ? "text-destructive" : "text-foreground"}`}
                          >
                            {label}
                          </Text>
                          <Caption className="mt-0.5 block text-muted-foreground">
                            <time dateTime={event.createdAt.toISOString()}>
                              {dateTimeFormatter.format(event.createdAt)}
                            </time>
                          </Caption>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-normal py-3.5">
                      {event.targetType === "user" ? (
                        <>
                          <Overline className="block text-muted-foreground">{event.target.typeLabel}</Overline>
                          {targetHref ? (
                            <Link
                              href={targetHref}
                              className="mt-0.5 inline-flex max-w-full items-center gap-1 font-semibold text-foreground underline-offset-4 hover:text-primary hover:underline"
                            >
                              <span className="truncate">{event.targetUserName ?? "Deleted user"}</span>
                              <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                            </Link>
                          ) : (
                            <Strong className="mt-0.5 block text-foreground">
                              {event.targetUserName ?? "Deleted user"}
                            </Strong>
                          )}
                          <Caption className="mt-0.5 block break-all text-muted-foreground">
                            {event.targetUserEmail ?? event.targetId}
                          </Caption>
                        </>
                      ) : (
                        <>
                          <Overline className="block text-muted-foreground">{event.target.typeLabel}</Overline>
                          {targetHref ? (
                            <Link
                              href={targetHref}
                              className="mt-0.5 inline-flex max-w-full items-center gap-1 font-semibold text-foreground underline-offset-4 hover:text-primary hover:underline"
                            >
                              <span className="break-words">{event.target.name}</span>
                              <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                            </Link>
                          ) : (
                            <Strong
                              className={`mt-0.5 block break-words ${event.target.deleted || isDeletedAction ? "text-muted-foreground" : "text-foreground"}`}
                            >
                              {event.target.name}
                            </Strong>
                          )}
                          {event.target.secondary && event.target.secondary !== event.target.name ? (
                            <Caption className="mt-0.5 block break-all text-muted-foreground">
                              {event.target.secondary}
                            </Caption>
                          ) : null}
                        </>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-normal py-3.5">
                      <InlineCode className="block break-all text-muted-foreground">
                        {JSON.stringify(event.metadata)}
                      </InlineCode>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </AdminListing>
      ) : (
        <EmptyState
          description={
            retainedActions.length
              ? "No events match the current filters. Adjust the search, action, or date range."
              : "Privileged changes will appear here after an administrator makes one."
          }
          icon={<History aria-hidden="true" />}
          title={retainedActions.length ? "No matching audit events" : "No privileged mutations recorded"}
        />
      )}
    </div>
  );
}
