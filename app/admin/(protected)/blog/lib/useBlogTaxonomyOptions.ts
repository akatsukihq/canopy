"use client";

import { useRef, useState } from "react";
import { mutateBlogAction, readBlogAction } from "../actions";

export interface TaxonomyItem {
  id: string;
  name: string;
}

export interface TaxonomyOptions {
  items: TaxonomyItem[];
  nextCursor: string | null;
}

export type CreateTaxonomyResult = { ok: true; item: TaxonomyItem } | { ok: false; message: string };

function mergeTaxonomyItems(previous: readonly TaxonomyItem[], incoming: readonly TaxonomyItem[]): TaxonomyItem[] {
  return [...new Map([...previous, ...incoming].map((item) => [item.id, item])).values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}

export function useBlogTaxonomyOptions(
  kind: "category" | "tag",
  initial: TaxonomyOptions,
  selected: { id: string; label: string }[] = [],
) {
  const [items, setItems] = useState<TaxonomyItem[]>(() => [
    ...new Map(
      [...selected.map(({ id, label }) => ({ id, name: label })), ...initial.items].map((item) => [item.id, item]),
    ).values(),
  ]);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const creatingInFlight = useRef(false);

  async function loadMore() {
    if (!cursor || inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    setError("");
    try {
      const result = await readBlogAction({ operation: "taxonomy", kind, filters: { cursor } });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      if (!("items" in result.data) || !("nextCursor" in result.data)) throw new Error("Unexpected taxonomy response");
      const terms = result.data.items.map((item) => {
        if (!("name" in item)) throw new Error("Unexpected taxonomy item");
        return { id: item.id, name: item.name };
      });
      setItems((previous) => mergeTaxonomyItems(previous, terms));
      setCursor(result.data.nextCursor);
    } catch {
      setError("Couldn’t load more topics. Try again.");
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }

  async function create(name: string): Promise<CreateTaxonomyResult> {
    const trimmed = name.trim();
    if (!trimmed) return { ok: false, message: "Enter a name." };
    if (trimmed.length > 100) return { ok: false, message: "Use 100 characters or fewer." };
    if (creatingInFlight.current) return { ok: false, message: "Another creation is already in progress." };

    creatingInFlight.current = true;
    setCreating(true);
    setError("");
    try {
      const result = await mutateBlogAction("saveTerm", { kind, name: trimmed });
      if (result.ok) {
        if (!("id" in result.data) || !("name" in result.data)) throw new Error("Unexpected taxonomy response");
        const item = { id: String(result.data.id), name: String(result.data.name) };
        setItems((previous) => mergeTaxonomyItems(previous, [item]));
        return { ok: true, item };
      }
      // If the term already exists on an unloaded page, resolve and select it seamlessly.
      if (result.code === "CONFLICT") {
        const lookup = await readBlogAction({ operation: "taxonomy", kind, filters: { search: trimmed } });
        if (lookup.ok && "items" in lookup.data) {
          const matched = lookup.data.items.find(
            (entry): entry is { id: string; name: string } & typeof entry =>
              "name" in entry && typeof entry.name === "string" && entry.name.toLowerCase() === trimmed.toLowerCase(),
          );
          if (matched) {
            const item = { id: matched.id, name: matched.name };
            setItems((previous) => mergeTaxonomyItems(previous, [item]));
            return { ok: true, item };
          }
        }
      }
      return { ok: false, message: result.message };
    } catch {
      return {
        ok: false,
        message: `Couldn’t create this ${kind}. Try again.`,
      };
    } finally {
      creatingInFlight.current = false;
      setCreating(false);
    }
  }

  return { items, hasMore: !!cursor, loading, creating, error, loadMore, create };
}
