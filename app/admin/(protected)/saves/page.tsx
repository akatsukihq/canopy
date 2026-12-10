import { AdminFilters } from "@/app/admin/(protected)/components/AdminFilters";
import { AdminListing } from "@/app/admin/(protected)/components/AdminListing";
import { AdminPageHeader } from "@/app/admin/(protected)/components/AdminPageHeader";
import { requirePagePermission } from "@/lib/admin/access";
import { getUserAuthorization } from "@/lib/admin/index.ts";
import { hasPermission } from "@/lib/authorization/index.ts";
import { appHref } from "@/lib/routing/subdomains.ts";
import { listAdminToolSaves, type AdminToolSaveFilter } from "@/lib/tool-saves/repository";
import { SavesModerationClient } from "./SavesModerationClient";

export const dynamic = "force-dynamic";

type SavesSearchParams = Promise<{
  filter?: string | string[];
  q?: string | string[];
}>;

const VALID_FILTERS = new Set<AdminToolSaveFilter>(["flagged", "reported", "active", "deleted", "all"]);

function firstValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export default async function AdminSavesPage({ searchParams }: { searchParams: SavesSearchParams }) {
  const session = await requirePagePermission("saves", "view");
  const { access } = await getUserAuthorization(session.user.id);
  const canModerate = hasPermission(access, "saves", "moderate");

  const params = await searchParams;
  const rawFilter = firstValue(params.filter).trim();
  const filter: AdminToolSaveFilter = VALID_FILTERS.has(rawFilter as AdminToolSaveFilter)
    ? (rawFilter as AdminToolSaveFilter)
    : "flagged";
  const query = firstValue(params.q).trim();

  const { items, counts } = await listAdminToolSaves({ filter, search: query });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <AdminPageHeader
        className="shrink-0"
        description="Inspect reported or auto-flagged tool snapshots safely as plain text and restore or remove saves."
        title="Tool saves moderation"
      />
      <div className="mb-5 shrink-0">
        <AdminFilters
          search={{ key: "q", label: "Search saves", placeholder: "Slug, title, or tool…" }}
          selects={[
            {
              key: "filter",
              label: "Queue",
              defaultValue: "flagged",
              options: [
                { value: "flagged", label: `Flagged (${counts.flagged})` },
                { value: "reported", label: `Reported (${counts.reported})` },
                { value: "active", label: `Active (${counts.active})` },
                { value: "deleted", label: `Deleted (${counts.deleted})` },
                { value: "all", label: "All saves" },
              ],
            },
          ]}
        />
      </div>
      <AdminListing
        aria-label="Tool saves"
        pagination={{
          "aria-label": "Tool saves pages",
          page: 1,
          pageCount: 1,
          getPageHref: () => {
            const next = new URLSearchParams({ filter });
            if (query) next.set("q", query);
            return appHref(`/admin/saves?${next}`);
          },
          summary: `Showing ${items.length} save${items.length === 1 ? "" : "s"}`,
        }}
      >
        <SavesModerationClient canModerate={canModerate} items={items} />
      </AdminListing>
    </div>
  );
}
