"use client";

import { useAdminQueryState } from "@/app/admin/hooks/useAdminQueryState";

import {
  Caption,
  H3,
  Label,
  Muted,
  P,
  Button,
  Input,
  OrderableList,
  Select,
  toast,
  type OrderableItemState,
} from "@/components/ui/index.tsx";
import { GripVertical, Plus, Save, Search, Trash2 } from "lucide-react";
import { useActionState, useId, useState, type ReactElement, type ReactNode } from "react";
import { TOOL_CATEGORIES, type CategoryKey } from "../../../../../../lib/tool-framework/categories";
import { saveToolContentAction, type ToolContentActionState } from "../../actions";
import { HeaderActions } from "./HeaderActions";

const IDLE: ToolContentActionState = { status: "idle", message: "" };

const CATEGORY_OPTIONS: readonly { key: CategoryKey; label: string }[] = Object.entries(TOOL_CATEGORIES).map(
  ([key, category]) => ({
    key: key as CategoryKey,
    label: `${category.label} · ${category.app}`,
  }),
);

export interface ToolContentFormProps {
  /** Category currently in effect (saved, or the one the tool ships with). */
  readonly category: string;
  /** Related tool ids currently in effect, in display order. */
  readonly relatedToolIds: readonly string[];
  readonly relatedTools: readonly { readonly id: string; readonly name: string }[];
  readonly section: "catalog" | "content";
  /** Catalog only: the icon panel shown beside the fields. */
  readonly leading?: ReactNode;
  readonly toolId: string;
}

type TextItem = { readonly id: string; readonly value: string };

let itemSequence = 0;
function itemId(prefix: string): string {
  itemSequence += 1;
  return `${prefix}-${itemSequence}`;
}

function DragHandle({ label, state }: { label: string; state: OrderableItemState }) {
  return (
    <Button
      aria-label={`Reorder ${label}`}
      className="cursor-grab rounded-md text-muted-foreground active:cursor-grabbing"
      ref={state.setActivatorNodeRef}
      size="icon"
      type="button"
      variant="ghost"
      {...state.attributes}
      {...state.listeners}
    >
      <GripVertical aria-hidden="true" className="size-4" />
    </Button>
  );
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button aria-label={`Delete ${label}`} onClick={onClick} size="icon-sm" type="button" variant="ghost">
      <Trash2 aria-hidden="true" />
    </Button>
  );
}

function RelatedToolsEditor({
  items,
  onChange,
  tools,
}: {
  items: readonly TextItem[];
  onChange: (items: TextItem[]) => void;
  tools: ToolContentFormProps["relatedTools"];
}) {
  const [query, setQuery] = useAdminQueryState<string>("relatedQuery", "");
  const selectedIds = new Set(items.map((item) => item.value));
  const matches = tools
    .filter(
      (tool) => !selectedIds.has(tool.id) && `${tool.name} ${tool.id}`.toLowerCase().includes(query.toLowerCase()),
    )
    .slice(0, 5);

  return (
    <div>
      <Muted className="mb-4 text-muted-foreground">
        Link stable tool IDs and order the recommendations visitors see next.
      </Muted>
      <div className="relative mb-3">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          aria-label="Search tools"
          className="pl-9"
          onChange={(event) => setQuery(event.target.value, true)}
          placeholder="Search by name or stable ID"
          value={query}
        />
      </div>
      {query ? (
        <div className="mb-4 flex flex-wrap gap-2">
          {matches.length ? (
            matches.map((tool) => (
              <Button
                key={tool.id}
                onClick={() => {
                  onChange([...items, { id: itemId("related"), value: tool.id }]);
                  setQuery("");
                }}
                size="xs"
                type="button"
                variant="secondary"
              >
                <Plus aria-hidden="true" />
                {tool.name}
              </Button>
            ))
          ) : (
            <Caption className="text-muted-foreground">No unlinked tools match.</Caption>
          )}
        </div>
      ) : null}
      <OrderableList
        ariaLabel="Selected related tools"
        className="divide-y divide-border border-y border-border"
        getId={(item) => item.id}
        getLabel={(item) => item.value}
        items={items}
        onReorder={onChange}
        renderItem={(item, dragState) => {
          const tool = tools.find((candidate) => candidate.id === item.value);
          return (
            <div
              className={`flex items-center gap-2 py-2 ${dragState.isDragging ? "bg-accent shadow-sm" : "bg-background"}`}
            >
              <DragHandle label={tool?.name ?? item.value} state={dragState} />
              <div className="min-w-0 flex-1">
                <P className="truncate">{tool?.name ?? "Unknown tool"}</P>
                <Caption className="block truncate text-muted-foreground">{item.value}</Caption>
              </div>
              <RemoveButton
                label={tool?.name ?? item.value}
                onClick={() => onChange(items.filter((candidate) => candidate.id !== item.id))}
              />
            </div>
          );
        }}
      />
    </div>
  );
}

function useContentSave(formId: string) {
  return useActionState(async (previous: ToolContentActionState, data: FormData) => {
    const next = await saveToolContentAction(previous, data);
    if (next.status === "success") toast.success(next.message, { id: `${formId}-feedback` });
    if (next.status === "error") toast.error(next.message, { id: `${formId}-feedback` });
    return next;
  }, IDLE);
}

function SaveButton({ dirty, formId, pending }: { dirty: boolean; formId: string; pending: boolean }) {
  return (
    <HeaderActions>
      <Button disabled={!dirty} form={formId} loading={pending} size="sm" type="submit">
        <Save aria-hidden="true" /> {pending ? "Saving…" : "Save changes"}
      </Button>
    </HeaderActions>
  );
}

function CatalogForm({
  category: savedCategory,
  leading,
  relatedToolIds,
  toolId,
}: Omit<ToolContentFormProps, "relatedTools" | "section">) {
  const formId = useId();
  const [, action, pending] = useContentSave(formId);
  const [category, setCategory] = useState(savedCategory);

  return (
    <div className="grid items-start gap-x-6 gap-y-4 md:grid-cols-[11rem_minmax(0,1fr)]">
      {leading ?? <div className="hidden md:block" />}
      <form action={action} className="grid min-w-0 gap-4" id={formId}>
        <input name="toolId" type="hidden" value={toolId} />
        <input name="relatedToolIds" type="hidden" value={relatedToolIds.join("\n")} />
        <div>
          <H3>Catalog</H3>
          <Muted className="mt-1">
            Where the tool is listed. Titles, descriptions, keywords and page content are edited per language in
            Translations. Changes here go live when saved.
          </Muted>
        </div>
        <div className="grid max-w-md gap-1.5">
          <Label htmlFor={`${formId}-category`}>Category</Label>
          <Select
            id={`${formId}-category`}
            name="category"
            onChange={(event) => setCategory(event.target.value)}
            value={category}
          >
            {CATEGORY_OPTIONS.map((option) => (
              <option key={option.key} value={option.key}>
                {option.label}
              </option>
            ))}
          </Select>
        </div>
      </form>
      <SaveButton dirty={category !== savedCategory} formId={formId} pending={pending} />
    </div>
  );
}

function RelatedForm({
  category,
  relatedToolIds,
  relatedTools,
  toolId,
}: Omit<ToolContentFormProps, "leading" | "section">) {
  const formId = useId();
  const [, action, pending] = useContentSave(formId);
  const [related, setRelated] = useState<TextItem[]>(relatedToolIds.map((value) => ({ id: itemId("related"), value })));
  const dirty = related.map((item) => item.value).join("\n") !== relatedToolIds.join("\n");

  return (
    <form action={action} className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden" id={formId}>
      <input name="toolId" type="hidden" value={toolId} />
      <input name="category" type="hidden" value={category} />
      <input name="relatedToolIds" type="hidden" value={related.map((item) => item.value).join("\n")} />
      <div className="shrink-0 border-b border-border pb-4">
        <H3>Related tools</H3>
        <Muted className="mt-1 text-muted-foreground">
          Tools suggested below this one. Changes go live when saved.
        </Muted>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <RelatedToolsEditor items={related} onChange={setRelated} tools={relatedTools} />
      </div>
      <SaveButton dirty={dirty} formId={formId} pending={pending} />
    </form>
  );
}

export function ToolContentForm(props: ToolContentFormProps): ReactElement {
  return props.section === "catalog" ? (
    <CatalogForm
      category={props.category}
      leading={props.leading}
      relatedToolIds={props.relatedToolIds}
      toolId={props.toolId}
    />
  ) : (
    <RelatedForm
      category={props.category}
      relatedToolIds={props.relatedToolIds}
      relatedTools={props.relatedTools}
      toolId={props.toolId}
    />
  );
}
