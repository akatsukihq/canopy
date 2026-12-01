"use client";

import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, Loader2, Plus, X } from "lucide-react";
import { Button, Caption, Popover } from "@/components/ui/index.tsx";
import type { CreateTaxonomyResult, TaxonomyItem } from "../lib/useBlogTaxonomyOptions";

export function filterTaxonomyOptions(
  options: readonly TaxonomyItem[],
  query: string,
  excludeIds?: ReadonlySet<string>,
): TaxonomyItem[] {
  const search = query.trim().toLowerCase();
  return options.filter((option) => {
    if (excludeIds?.has(option.id)) return false;
    return !search || option.name.toLowerCase().includes(search);
  });
}

export function creatableTaxonomyName(options: readonly TaxonomyItem[], query: string): string | null {
  const trimmed = query.trim();
  if (!trimmed || trimmed.length > 100 || /[\u0000-\u001f\u007f]/u.test(trimmed)) return null;
  const lower = trimmed.toLowerCase();
  if (options.some((option) => option.name.trim().toLowerCase() === lower)) return null;
  return trimmed;
}

interface BlogCategorySelectProps {
  id: string;
  options: readonly TaxonomyItem[];
  value: string;
  onChange: (categoryId: string) => void;
  onCreate?: (name: string) => Promise<CreateTaxonomyResult>;
  disabled?: boolean;
  error?: string;
  hasMore?: boolean;
  loadingMore?: boolean;
  loadMoreError?: string;
  onLoadMore?: () => void;
}

export function BlogCategorySelect({
  id,
  options,
  value,
  onChange,
  onCreate,
  disabled = false,
  error,
  hasMore = false,
  loadingMore = false,
  loadMoreError,
  onLoadMore,
}: BlogCategorySelectProps) {
  const listboxId = useId();
  const anchorRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  const selectedOption = useMemo(() => options.find((item) => item.id === value) ?? null, [options, value]);
  const filtered = useMemo(() => filterTaxonomyOptions(options, query), [options, query]);
  const createLabel = useMemo(
    () => (onCreate && !disabled ? creatableTaxonomyName(options, query) : null),
    [onCreate, disabled, options, query],
  );
  const totalActions = filtered.length + (createLabel ? 1 : 0);
  const boundedIndex = totalActions > 0 ? Math.min(activeIndex, totalActions - 1) : -1;

  function closeMenu() {
    setOpen(false);
    setQuery("");
    setActiveIndex(0);
  }

  function selectOption(option: TaxonomyItem) {
    setCreateError("");
    onChange(option.id);
    closeMenu();
  }

  async function handleCreate(name: string) {
    if (!onCreate || creating || disabled) return;
    setCreating(true);
    setCreateError("");
    const result = await onCreate(name);
    setCreating(false);
    if (result.ok) {
      onChange(result.item.id);
      closeMenu();
    } else {
      setCreateError(result.message);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (disabled || creating) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(0);
      } else if (totalActions > 0) {
        setActiveIndex((index) => (index + 1) % totalActions);
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(Math.max(0, totalActions - 1));
      } else if (totalActions > 0) {
        setActiveIndex((index) => (index - 1 + totalActions) % totalActions);
      }
      return;
    }
    if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        closeMenu();
      }
      return;
    }
    if (event.key === "Enter") {
      if (!open) {
        event.preventDefault();
        setOpen(true);
        return;
      }
      if (boundedIndex >= 0) {
        event.preventDefault();
        if (boundedIndex < filtered.length) {
          selectOption(filtered[boundedIndex]);
        } else if (createLabel) {
          void handleCreate(createLabel);
        }
      }
    }
  }

  const displayError = createError || error || loadMoreError;

  return (
    <div className="grid gap-1.5">
      <Popover.Root
        open={open && !disabled}
        onOpenChange={(nextOpen) => {
          if (nextOpen) {
            setOpen(true);
            setActiveIndex(0);
          } else {
            closeMenu();
          }
        }}
      >
        <Popover.Anchor asChild>
          <div
            ref={anchorRef}
            className={`flex h-8 w-full min-w-0 items-center gap-1 rounded-lg border bg-card px-2.5 text-[13px] transition-[border-color,box-shadow] focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20 ${
              displayError
                ? "border-validation focus-within:border-validation focus-within:ring-validation/15"
                : "border-input"
            } ${disabled ? "pointer-events-none opacity-70 bg-muted" : ""}`}
            onClick={() => {
              if (!disabled) {
                inputRef.current?.focus();
                setOpen(true);
              }
            }}
          >
            <input
              ref={inputRef}
              id={id}
              type="text"
              role="combobox"
              autoComplete="off"
              aria-expanded={open && !disabled}
              aria-controls={listboxId}
              aria-autocomplete="list"
              aria-invalid={!!displayError}
              aria-describedby={displayError ? `${id}-error` : undefined}
              disabled={disabled}
              value={open ? query : (selectedOption?.name ?? "")}
              placeholder={
                open
                  ? selectedOption
                    ? selectedOption.name
                    : "Search or type to create…"
                  : "Choose or create a category"
              }
              className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
              onFocus={() => {
                if (!disabled) setOpen(true);
              }}
              onChange={(event) => {
                setQuery(event.target.value);
                setCreateError("");
                setActiveIndex(0);
                if (!open) setOpen(true);
              }}
              onKeyDown={handleKeyDown}
            />
            {selectedOption && !disabled && !creating && (
              <button
                type="button"
                aria-label="Clear category"
                className="grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={(event) => {
                  event.stopPropagation();
                  setCreateError("");
                  onChange("");
                  setQuery("");
                  inputRef.current?.focus();
                }}
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            )}
            {creating ? (
              <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
            ) : (
              <ChevronDown
                className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180 text-primary" : ""}`}
                aria-hidden="true"
              />
            )}
          </div>
        </Popover.Anchor>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={4}
            collisionPadding={12}
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => event.preventDefault()}
            onInteractOutside={(event) => {
              if (event.target instanceof Node && anchorRef.current?.contains(event.target)) {
                event.preventDefault();
              }
            }}
            className="z-[70] max-h-[min(16rem,var(--radix-popover-content-available-height))] w-[var(--radix-popover-trigger-width)] overflow-y-auto overscroll-contain rounded-lg border border-border bg-card p-1 text-foreground shadow-lg"
          >
            <div id={listboxId} role="listbox" aria-label="Categories" className="grid gap-0.5">
              {filtered.map((category, index) => {
                const isSelected = category.id === value;
                const isActive = index === boundedIndex;
                return (
                  <button
                    key={category.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`flex min-h-8 w-full items-center justify-between gap-2 rounded-sm px-2.5 py-1 text-left text-[13px] outline-none ${
                      isSelected
                        ? "bg-accent font-semibold text-accent-text"
                        : isActive
                          ? "bg-muted text-foreground"
                          : "text-foreground hover:bg-muted"
                    }`}
                    onMouseEnter={() => setActiveIndex(index)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => selectOption(category)}
                  >
                    <span className="min-w-0 truncate">{category.name}</span>
                    {isSelected && <Check className="size-3.5 shrink-0 text-primary" aria-hidden="true" />}
                  </button>
                );
              })}
              {createLabel && (
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  disabled={creating}
                  className={`flex min-h-8 w-full items-center gap-1.5 rounded-sm px-2.5 py-1 text-left text-[13px] font-medium text-primary outline-none disabled:opacity-60 ${
                    boundedIndex === filtered.length ? "bg-accent" : "hover:bg-accent"
                  }`}
                  onMouseEnter={() => setActiveIndex(filtered.length)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void handleCreate(createLabel)}
                >
                  {creating ? (
                    <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
                  ) : (
                    <Plus className="size-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="min-w-0 truncate">Create “{createLabel}”</span>
                </button>
              )}
              {filtered.length === 0 && !createLabel && (
                <p className="px-2.5 py-2 text-xs text-muted-foreground">
                  {options.length === 0 ? "Type a name to create a category." : "No matching categories."}
                </p>
              )}
              {hasMore && onLoadMore && (
                <div className="mt-1 border-t border-border pt-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    className="w-full justify-center"
                    loading={loadingMore}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={onLoadMore}
                  >
                    Load more categories
                  </Button>
                </div>
              )}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {displayError && (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {displayError}
        </p>
      )}
    </div>
  );
}

interface BlogTagSelectProps {
  id: string;
  options: readonly TaxonomyItem[];
  value: readonly string[];
  onChange: (tagIds: string[]) => void;
  onCreate?: (name: string) => Promise<CreateTaxonomyResult>;
  maxTags?: number;
  disabled?: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  loadMoreError?: string;
  onLoadMore?: () => void;
}

export function BlogTagSelect({
  id,
  options,
  value,
  onChange,
  onCreate,
  maxTags = 20,
  disabled = false,
  hasMore = false,
  loadingMore = false,
  loadMoreError,
  onLoadMore,
}: BlogTagSelectProps) {
  const listboxId = useId();
  const anchorRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  const atLimit = value.length >= maxTags;
  const selectedSet = useMemo(() => new Set(value), [value]);
  const labels = useMemo(() => new Map(options.map((option) => [option.id, option.name])), [options]);
  const available = useMemo(() => filterTaxonomyOptions(options, query, selectedSet), [options, query, selectedSet]);
  const createLabel = useMemo(
    () => (onCreate && !disabled && !atLimit ? creatableTaxonomyName(options, query) : null),
    [onCreate, disabled, atLimit, options, query],
  );
  const totalActions = available.length + (createLabel ? 1 : 0);
  const boundedIndex = totalActions > 0 ? Math.min(activeIndex, totalActions - 1) : -1;

  function addTagId(tagId: string) {
    if (selectedSet.has(tagId) || value.length >= maxTags) return;
    setCreateError("");
    onChange([...value, tagId]);
    setQuery("");
    setActiveIndex(0);
    inputRef.current?.focus();
  }

  function removeTagId(tagId: string) {
    setCreateError("");
    onChange(value.filter((entry) => entry !== tagId));
  }

  async function handleCreate(name: string) {
    if (!onCreate || creating || disabled || atLimit) return;
    setCreating(true);
    setCreateError("");
    const result = await onCreate(name);
    setCreating(false);
    if (result.ok) {
      if (!selectedSet.has(result.item.id)) {
        onChange([...value, result.item.id]);
      }
      setQuery("");
      setActiveIndex(0);
      inputRef.current?.focus();
    } else {
      setCreateError(result.message);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (disabled || creating) return;
    if (event.key === "Backspace" && !query && value.length > 0) {
      event.preventDefault();
      removeTagId(value[value.length - 1]);
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(0);
      } else if (totalActions > 0) {
        setActiveIndex((index) => (index + 1) % totalActions);
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(Math.max(0, totalActions - 1));
      } else if (totalActions > 0) {
        setActiveIndex((index) => (index - 1 + totalActions) % totalActions);
      }
      return;
    }
    if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        setOpen(false);
        setQuery("");
        setActiveIndex(0);
      }
      return;
    }
    if (event.key === "Enter") {
      if (!open) {
        event.preventDefault();
        setOpen(true);
        return;
      }
      if (boundedIndex >= 0) {
        event.preventDefault();
        if (boundedIndex < available.length) {
          addTagId(available[boundedIndex].id);
        } else if (createLabel) {
          void handleCreate(createLabel);
        }
      }
    }
  }

  const displayError = createError || loadMoreError;

  return (
    <div className="grid gap-1.5">
      <Popover.Root
        open={open && !disabled && !atLimit}
        onOpenChange={(nextOpen) => {
          if (nextOpen && !atLimit) {
            setOpen(true);
            setActiveIndex(0);
          } else {
            setOpen(false);
            setQuery("");
            setActiveIndex(0);
          }
        }}
      >
        <Popover.Anchor asChild>
          <div
            ref={anchorRef}
            className={`flex min-h-9 w-full flex-wrap items-center gap-1.5 rounded-lg border bg-card px-2 py-1 text-[13px] transition-[border-color,box-shadow] focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20 ${
              displayError
                ? "border-validation focus-within:border-validation focus-within:ring-validation/15"
                : "border-input"
            } ${disabled ? "pointer-events-none opacity-70 bg-muted" : ""}`}
            onClick={() => {
              if (!disabled && !atLimit) {
                inputRef.current?.focus();
                setOpen(true);
              }
            }}
          >
            {value.length > 0 && (
              <ul aria-label="Selected tags" className="contents">
                {value.map((tagId) => {
                  const name = labels.get(tagId) ?? tagId;
                  return (
                    <li key={tagId}>
                      <Caption className="inline-flex min-h-6 max-w-full items-center gap-0.5 rounded-full bg-accent pr-0.5 pl-2.5 text-xs text-primary">
                        <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
                        <Button
                          aria-label={`Remove ${name}`}
                          className="size-5 rounded-full text-muted-foreground"
                          disabled={disabled}
                          onClick={(event) => {
                            event.stopPropagation();
                            removeTagId(tagId);
                          }}
                          size="icon-xs"
                          type="button"
                          variant="ghost"
                        >
                          <X aria-hidden="true" className="size-2.5" />
                        </Button>
                      </Caption>
                    </li>
                  );
                })}
              </ul>
            )}
            <input
              ref={inputRef}
              id={id}
              type="text"
              role="combobox"
              autoComplete="off"
              aria-expanded={open && !disabled && !atLimit}
              aria-controls={listboxId}
              aria-autocomplete="list"
              aria-invalid={!!displayError}
              aria-describedby={displayError ? `${id}-error` : `${id}-count`}
              disabled={disabled || atLimit}
              value={query}
              placeholder={
                atLimit
                  ? `Limit of ${maxTags} tags reached`
                  : value.length === 0
                    ? "Search or create tags…"
                    : "Add tag…"
              }
              className="h-6 min-w-24 flex-1 bg-transparent px-1 text-[13px] text-foreground outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
              onFocus={() => {
                if (!disabled && !atLimit) setOpen(true);
              }}
              onChange={(event) => {
                setQuery(event.target.value);
                setCreateError("");
                setActiveIndex(0);
                if (!open && !atLimit) setOpen(true);
              }}
              onKeyDown={handleKeyDown}
            />
            {creating && (
              <Loader2 className="mr-0.5 size-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
            )}
          </div>
        </Popover.Anchor>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={4}
            collisionPadding={12}
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => event.preventDefault()}
            onInteractOutside={(event) => {
              if (event.target instanceof Node && anchorRef.current?.contains(event.target)) {
                event.preventDefault();
              }
            }}
            className="z-[70] max-h-[min(16rem,var(--radix-popover-content-available-height))] w-[var(--radix-popover-trigger-width)] overflow-y-auto overscroll-contain rounded-lg border border-border bg-card p-1 text-foreground shadow-lg"
          >
            <div id={listboxId} role="listbox" aria-label="Tags" className="grid gap-0.5">
              {available.map((tag, index) => {
                const isActive = index === boundedIndex;
                return (
                  <button
                    key={tag.id}
                    type="button"
                    role="option"
                    aria-selected={false}
                    className={`flex min-h-8 w-full items-center justify-between gap-2 rounded-sm px-2.5 py-1 text-left text-[13px] outline-none ${
                      isActive ? "bg-muted text-foreground" : "text-foreground hover:bg-muted"
                    }`}
                    onMouseEnter={() => setActiveIndex(index)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => addTagId(tag.id)}
                  >
                    <span className="min-w-0 truncate">{tag.name}</span>
                  </button>
                );
              })}
              {createLabel && (
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  disabled={creating}
                  className={`flex min-h-8 w-full items-center gap-1.5 rounded-sm px-2.5 py-1 text-left text-[13px] font-medium text-primary outline-none disabled:opacity-60 ${
                    boundedIndex === available.length ? "bg-accent" : "hover:bg-accent"
                  }`}
                  onMouseEnter={() => setActiveIndex(available.length)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void handleCreate(createLabel)}
                >
                  {creating ? (
                    <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
                  ) : (
                    <Plus className="size-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="min-w-0 truncate">Create “{createLabel}”</span>
                </button>
              )}
              {available.length === 0 && !createLabel && (
                <p className="px-2.5 py-2 text-xs text-muted-foreground">
                  {query.trim()
                    ? "This tag is already selected."
                    : options.length === 0
                      ? "Type a name to create a tag."
                      : "All loaded tags are selected. Type to create a new one."}
                </p>
              )}
              {hasMore && onLoadMore && (
                <div className="mt-1 border-t border-border pt-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    className="w-full justify-center"
                    loading={loadingMore}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={onLoadMore}
                  >
                    Load more tags
                  </Button>
                </div>
              )}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {displayError ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {displayError}
        </p>
      ) : (
        <p id={`${id}-count`} className="text-xs text-muted-foreground">
          {value.length} of {maxTags} tags selected
        </p>
      )}
    </div>
  );
}
