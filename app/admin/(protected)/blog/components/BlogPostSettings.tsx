"use client";
import { appHref } from "@/lib/routing/subdomains.ts";
import assistantStyles from "@/components/assistant/Assistant.module.css";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import {
  Button,
  Checkbox,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from "@/components/ui/index.tsx";
import type { CreateTaxonomyResult } from "../lib/useBlogTaxonomyOptions";
import { BlogCategorySelect, BlogTagSelect } from "./BlogTaxonomySelect";

export interface BlogSettingsValue {
  authorName: string;
  categoryId: string;
  tagIds: string[];
  excerpt: string;
  seoTitle: string;
  seoDescription: string;
  relatedToolIds: string[];
}

interface BlogPostSettingsProps {
  value: BlogSettingsValue;
  onChange: (value: BlogSettingsValue) => void;
  slug?: string;
  published?: boolean;
  onUpdateSlug?: (slug: string) => Promise<{ ok: true; slug: string } | { ok: false; message: string }>;
  authors?: readonly string[];
  categories: readonly { id: string; name: string }[];
  tags: readonly { id: string; name: string }[];
  tools: readonly { id: string; name: string }[];
  disabled?: boolean;
  categoryError?: string;
  taxonomyHref?: string;
  defaultTab?: "post" | "seo";
  onCreateCategory?: (name: string) => Promise<CreateTaxonomyResult>;
  onCreateTag?: (name: string) => Promise<CreateTaxonomyResult>;
  categoryHasMore?: boolean;
  categoryLoadingMore?: boolean;
  categoryLoadMoreError?: string;
  onLoadMoreCategories?: () => void;
  tagHasMore?: boolean;
  tagLoadingMore?: boolean;
  tagLoadMoreError?: string;
  onLoadMoreTags?: () => void;
  categoryPagination?: ReactNode;
  tagPagination?: ReactNode;
}

export function filterRelatedTools(tools: BlogPostSettingsProps["tools"], query: string) {
  const search = query.trim().toLowerCase();
  return tools.filter((tool) => tool.name.toLowerCase().includes(search));
}

export function resolveBlogAuthorOptions(authors: readonly string[], currentAuthor: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const add = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(trimmed);
  };
  for (const author of authors) add(author);
  if (currentAuthor.trim()) add(currentAuthor);
  if (result.length === 0) add("SmartTools Team");
  return result;
}

const BLOG_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function normalizeSlugInput(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function BlogPostSettings({
  value,
  onChange,
  slug,
  published = false,
  onUpdateSlug,
  authors = [],
  categories,
  tags,
  tools,
  disabled = false,
  categoryError,
  taxonomyHref = appHref("/admin/blog/taxonomy"),
  defaultTab = "post",
  onCreateCategory,
  onCreateTag,
  categoryHasMore = false,
  categoryLoadingMore = false,
  categoryLoadMoreError,
  onLoadMoreCategories,
  tagHasMore = false,
  tagLoadingMore = false,
  tagLoadMoreError,
  onLoadMoreTags,
  categoryPagination,
  tagPagination,
}: BlogPostSettingsProps) {
  const [toolSearch, setToolSearch] = useState("");
  const [slugDraft, setSlugDraft] = useState(slug ?? "");
  const [slugSaving, setSlugSaving] = useState(false);
  const [slugError, setSlugError] = useState("");
  useEffect(() => {
    setSlugDraft(slug ?? "");
    setSlugError("");
  }, [slug]);
  const normalizedSlugDraft = normalizeSlugInput(slugDraft);
  const slugDirty = slug !== undefined && normalizedSlugDraft !== slug;
  async function submitSlug() {
    if (!onUpdateSlug || disabled || slugSaving) return;
    const candidate = normalizeSlugInput(slugDraft);
    if (!candidate) {
      setSlugError("Enter a URL slug.");
      return;
    }
    if (candidate.length > 160) {
      setSlugError("Use 160 characters or fewer for the URL slug.");
      return;
    }
    if (!BLOG_SLUG_PATTERN.test(candidate)) {
      setSlugError("Use lowercase letters, numbers, and hyphens only.");
      return;
    }
    if (candidate === slug) {
      setSlugDraft(candidate);
      setSlugError("");
      return;
    }
    setSlugSaving(true);
    setSlugError("");
    try {
      const result = await onUpdateSlug(candidate);
      if (!result.ok) {
        setSlugError(result.message);
        return;
      }
      setSlugDraft(result.slug);
    } finally {
      setSlugSaving(false);
    }
  }
  const filteredTools = filterRelatedTools(tools, toolSearch);
  const authorOptions = useMemo(() => resolveBlogAuthorOptions(authors, value.authorName), [authors, value.authorName]);
  const selectedAuthor = value.authorName.trim();

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <Tabs defaultValue={defaultTab} className="min-h-0 flex-1 gap-2.5">
        <TabsList className={assistantStyles.assistantTabs} aria-label="Post settings">
          <TabsTrigger className="flex-none" value="post">
            Post
          </TabsTrigger>
          <TabsTrigger className="flex-none" value="seo">
            SEO
          </TabsTrigger>
          <TabsTrigger className="flex-none" value="links">
            Related tools
          </TabsTrigger>
        </TabsList>
        <TabsContent value="post" className="min-h-0 space-y-5 overflow-y-auto overscroll-contain py-2">
          {slug !== undefined && onUpdateSlug && (
            <div className="grid gap-2">
              <Label className="text-[13px]" htmlFor="blog-slug">
                URL slug
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  size="sm"
                  id="blog-slug"
                  maxLength={160}
                  value={slugDraft}
                  placeholder="article-url-slug"
                  disabled={disabled || slugSaving}
                  aria-invalid={Boolean(slugError)}
                  aria-describedby="blog-slug-help"
                  className="min-w-0 flex-1 font-mono text-xs"
                  onChange={(event) => {
                    setSlugDraft(event.target.value);
                    if (slugError) setSlugError("");
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void submitSlug();
                    }
                  }}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  loading={slugSaving}
                  disabled={disabled || slugSaving || !slugDirty || !normalizedSlugDraft}
                  onClick={() => {
                    void submitSlug();
                  }}
                >
                  Update
                </Button>
              </div>
              {slugError ? (
                <p id="blog-slug-help" role="alert" className="text-xs text-destructive">
                  {slugError}
                </p>
              ) : published && slugDirty ? (
                <p id="blog-slug-help" className="text-xs text-warning">
                  Updating a published slug changes the live URL from /blog/{slug} to /blog/{normalizedSlugDraft}.
                </p>
              ) : (
                <p id="blog-slug-help" className="break-all text-xs text-muted-foreground">
                  /blog/{normalizedSlugDraft || slug}
                </p>
              )}
            </div>
          )}
          <div className="grid gap-2">
            <Label className="text-[13px]" htmlFor="blog-author">
              Author *
            </Label>
            <Select
              disabled={disabled}
              value={selectedAuthor || "__none__"}
              onValueChange={(nextAuthor) =>
                onChange({ ...value, authorName: nextAuthor === "__none__" ? "" : nextAuthor })
              }
            >
              <SelectTrigger size="sm" id="blog-author" className="w-full text-[13px]">
                <SelectValue placeholder="Choose an author" />
              </SelectTrigger>
              <SelectContent>
                {!selectedAuthor && (
                  <SelectItem className="text-[13px]" value="__none__">
                    Choose an author
                  </SelectItem>
                )}
                {authorOptions.map((author) => (
                  <SelectItem className="text-[13px]" key={author} value={author}>
                    {author}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label className="text-[13px]" htmlFor="blog-post-category">
              Category *
            </Label>
            <BlogCategorySelect
              id="blog-post-category"
              options={categories}
              value={value.categoryId}
              disabled={disabled}
              error={categoryError}
              hasMore={categoryHasMore}
              loadingMore={categoryLoadingMore}
              loadMoreError={categoryLoadMoreError}
              onLoadMore={onLoadMoreCategories}
              onCreate={onCreateCategory}
              onChange={(categoryId) => onChange({ ...value, categoryId })}
            />
            {categoryPagination}
            {!disabled && (
              <Link href={taxonomyHref} className="w-fit text-xs text-primary hover:underline">
                Manage categories & tags
              </Link>
            )}
          </div>
          <div className="grid gap-2">
            <Label className="text-[13px]" htmlFor="blog-excerpt">
              Excerpt
            </Label>
            <Textarea
              className="min-h-[72px] px-3 py-2 text-[13px]"
              id="blog-excerpt"
              maxLength={500}
              rows={4}
              value={value.excerpt}
              disabled={disabled}
              onChange={(event) => onChange({ ...value, excerpt: event.target.value })}
            />
          </div>
          <div className="grid gap-2">
            <Label className="text-[13px]" htmlFor="blog-post-tags">
              Tags <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <BlogTagSelect
              id="blog-post-tags"
              options={tags}
              value={value.tagIds}
              disabled={disabled}
              hasMore={tagHasMore}
              loadingMore={tagLoadingMore}
              loadMoreError={tagLoadMoreError}
              onLoadMore={onLoadMoreTags}
              onCreate={onCreateTag}
              onChange={(tagIds) => onChange({ ...value, tagIds })}
            />
            {tagPagination}
          </div>
        </TabsContent>
        <TabsContent value="seo" className="min-h-0 space-y-5 overflow-y-auto overscroll-contain py-2">
          <div className="grid gap-2">
            <Label className="text-[13px]" htmlFor="blog-seo-title">
              Search title
            </Label>
            <Input
              size="sm"
              id="blog-seo-title"
              maxLength={160}
              placeholder="Uses the article title by default"
              value={value.seoTitle}
              disabled={disabled}
              onChange={(event) => onChange({ ...value, seoTitle: event.target.value })}
            />
          </div>
          <div className="grid gap-2">
            <Label className="text-[13px]" htmlFor="blog-seo-description">
              Search description
            </Label>
            <Textarea
              className="min-h-[72px] px-3 py-2 text-[13px]"
              id="blog-seo-description"
              maxLength={320}
              placeholder="Uses the excerpt by default"
              rows={4}
              value={value.seoDescription}
              disabled={disabled}
              onChange={(event) => onChange({ ...value, seoDescription: event.target.value })}
            />
          </div>
        </TabsContent>
        <TabsContent value="links" className="min-h-0 space-y-4 overflow-y-auto overscroll-contain py-2">
          <p className="text-[13px] text-muted-foreground">
            Optional links to SmartTools. General articles don’t need a related tool.
          </p>
          <Input
            size="sm"
            type="search"
            aria-label="Search related tools"
            placeholder="Search tools…"
            leadingIcon={<Search />}
            value={toolSearch}
            clearLabel="Clear search"
            onClear={() => setToolSearch("")}
            onChange={(event) => setToolSearch(event.target.value)}
          />
          <p role="status" className="text-xs text-muted-foreground">
            {filteredTools.length} {filteredTools.length === 1 ? "tool" : "tools"} found
          </p>
          <fieldset disabled={disabled} className="space-y-3">
            <legend className="sr-only">Related tools</legend>
            {filteredTools.map((tool) => (
              <Checkbox
                className="min-h-8 gap-2 text-[13px] [&_[data-slot=checkbox]]:size-4"
                key={tool.id}
                label={tool.name}
                checked={value.relatedToolIds.includes(tool.id)}
                disabled={!value.relatedToolIds.includes(tool.id) && value.relatedToolIds.length >= 12}
                onCheckedChange={(checked) =>
                  onChange({
                    ...value,
                    relatedToolIds:
                      checked === true
                        ? [...value.relatedToolIds, tool.id]
                        : value.relatedToolIds.filter((id) => id !== tool.id),
                  })
                }
              />
            ))}
            <p className="text-xs text-muted-foreground">{value.relatedToolIds.length} of 12 tools selected</p>
            {filteredTools.length === 0 && (
              <p className="text-[13px] text-muted-foreground">
                {tools.length === 0
                  ? "No tools available."
                  : "No matching tools. Try a different name or clear your search."}
              </p>
            )}
          </fieldset>
        </TabsContent>
      </Tabs>
    </div>
  );
}
