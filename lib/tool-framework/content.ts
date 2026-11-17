/**
 * Resolves a tool's shipped declaration against its admin-set `tool_content` row.
 *
 * `tool_content` only carries what is not language text: the category and the curated related
 * tools. All text (SEO title and description, keywords, how-to steps, limitations, FAQs) lives in
 * the tool's translations, English included, so the SEO fields below always come from the spec.
 * `contentDoc` is untrusted jsonb; anything this code cannot understand degrades to the spec's
 * value instead of throwing, because a page render must survive a bad row.
 *
 * No caching lives here on purpose — that belongs to the catalogue layer.
 */

import { isCategoryKey, type CategoryKey } from "./categories.ts";
import type { ToolContent, ToolSpec } from "./spec.ts";
// Type-only: erased at runtime, so this module never opens a database
// connection and stays importable from plain unit tests.
import type { ToolContentRow } from "../../db/index.ts";

export type { ToolContentRow };

/** The only `contentDoc` / `docVersion` shape this code understands. */
export const TOOL_CONTENT_DOC_VERSION = 1;

export type ResolvedToolContent = {
  readonly toolId: string;
  readonly category: CategoryKey;
  readonly keywords: readonly string[];
  /** Always populated; falls back to the spec's title, then its name. */
  readonly seoTitle: string;
  /** Always populated; falls back to the spec's description. */
  readonly seoDescription: string;
  /** Body copy only — read `seoTitle` above rather than `content.seoTitle`. */
  readonly content: ToolContent;
};

/** Curated related tool ids from a stored `contentDoc`, or null when there are none to use. */
export function storedRelatedToolIds(row: Pick<ToolContentRow, "contentDoc" | "docVersion"> | null): string[] | null {
  const doc = row?.contentDoc;
  if (row?.docVersion !== TOOL_CONTENT_DOC_VERSION || typeof doc !== "object" || doc === null) return null;
  const { version, relatedToolIds: ids } = doc as { version?: unknown; relatedToolIds?: unknown };
  return version === TOOL_CONTENT_DOC_VERSION && Array.isArray(ids) && ids.every((id) => typeof id === "string")
    ? (ids as string[])
    : null;
}

export function resolveContent(spec: ToolSpec, row: ToolContentRow | null): ResolvedToolContent {
  const related = storedRelatedToolIds(row);
  return {
    toolId: spec.toolId,
    category: row && isCategoryKey(row.category) ? row.category : spec.category,
    keywords: spec.keywords,
    seoTitle: spec.content.seoTitle ?? spec.name,
    seoDescription: spec.description,
    content: related ? { ...spec.content, relatedToolIds: related } : spec.content,
  };
}

/**
 * Batch form for listing pages. Keyed by `toolId`, in spec order; a row whose
 * `toolId` matches no spec is dropped silently, exactly as an unknown stored
 * entry is in `mergeToolManifest`.
 */
export function resolveContentMap(
  specs: readonly ToolSpec[],
  rows: readonly ToolContentRow[],
): Map<string, ResolvedToolContent> {
  const rowById = new Map<string, ToolContentRow>();
  for (const row of rows) {
    if (!rowById.has(row.toolId)) rowById.set(row.toolId, row);
  }

  return new Map(specs.map((spec) => [spec.toolId, resolveContent(spec, rowById.get(spec.toolId) ?? null)]));
}
