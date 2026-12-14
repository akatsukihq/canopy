"use client";

import { Check, Download, Search, X } from "lucide-react";
import { useId, useState } from "react";
import { ResultSurface } from "@/components/ResultSurface";
import { CopyButton, downloadResultContent } from "@/components/ResultView";
import { SplitStack, Stack } from "@/components/Stacks";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Badge,
  Button,
  Caption,
  Field,
  FieldLabel,
  Input,
  Muted,
  SectionHeading,
  Strong,
  Switch,
  Textarea,
} from "@/components/ui/index.tsx";
import type { ToolResult } from "@/lib/tool-framework/result";
import { GITIGNORE_STACKS, parseSelectedStacks, STACK_BUNDLES, STACK_BY_ID, STACK_CATEGORIES } from "./templates";

function extractGitignoreText(result: ToolResult | null): string {
  if (!result) return "";
  if (result.render === "code") return result.code;
  if (result.render === "text") return result.text;
  return "";
}

export default function GitignoreGeneratorWorkspace(props: WorkspaceProps) {
  const id = useId();
  const [searchQuery, setSearchQuery] = useState("");

  const stacksRaw = typeof props.settings.stacks === "string" ? props.settings.stacks : "";
  const selectedIds = parseSelectedStacks(stacksRaw);
  const selectedSet = new Set(selectedIds);
  const customRules = typeof props.settings.customRules === "string" ? props.settings.customRules : "";
  const deduplicate = props.settings.deduplicate !== false;
  const includeHeader = props.settings.includeHeader !== false;

  const query = searchQuery.trim().toLowerCase();

  function setSelected(next: readonly string[]) {
    props.onSettingChange("stacks", next.join(","));
  }

  function toggleStack(stackId: string) {
    if (selectedSet.has(stackId)) {
      setSelected(selectedIds.filter((item) => item !== stackId));
    } else {
      setSelected([...selectedIds, stackId]);
    }
  }

  function handleDownload(text: string) {
    if (!text) return;
    downloadResultContent(text, "text/plain;charset=utf-8", ".gitignore");
  }

  const filteredByCategory = STACK_CATEGORIES.map((category) => {
    const matches = GITIGNORE_STACKS.filter((stack) => {
      if (stack.category !== category.id) return false;
      if (!query) return true;
      return (
        stack.label.toLowerCase().includes(query) ||
        stack.id.toLowerCase().includes(query) ||
        category.label.toLowerCase().includes(query) ||
        stack.keywords.some((kw) => kw.toLowerCase().includes(query))
      );
    });
    return { ...category, stacks: matches };
  }).filter((group) => group.stacks.length > 0);

  return (
    <SplitStack className="h-full" defaultSize={52} minSize={34}>
      <div className="h-full overflow-y-auto bg-card p-5">
        <Stack gap="lg">
          <section aria-label="Search stacks" className="space-y-3">
            <div className="relative">
              <Input
                aria-label="Filter stacks"
                className={searchQuery ? "pr-9" : undefined}
                data-suffix={searchQuery ? "true" : undefined}
                disabled={props.disabled}
                id={`${id}-search`}
                leadingIcon={<Search />}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search 25 stacks (e.g. Next.js, Python, Docker, Xcode, Terraform…)"
                value={searchQuery}
              />
              {searchQuery ? (
                <Button
                  aria-label="Clear search"
                  className="absolute top-1/2 right-1.5 -translate-y-1/2"
                  onClick={() => setSearchQuery("")}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <X aria-hidden="true" className="size-3.5" />
                </Button>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Caption className="mr-1 text-muted-foreground">Starter bundles:</Caption>
              {STACK_BUNDLES.map((bundle) => (
                <Button
                  disabled={props.disabled}
                  key={bundle.label}
                  onClick={() => setSelected(bundle.stacks)}
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  {bundle.label}
                </Button>
              ))}
              {selectedIds.length > 0 ? (
                <Button
                  disabled={props.disabled}
                  onClick={() => setSelected([])}
                  size="xs"
                  type="button"
                  variant="ghost"
                >
                  Clear all
                </Button>
              ) : null}
            </div>
          </section>

          {selectedIds.length > 0 ? (
            <section aria-label="Selected stacks" className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Strong>Selected ({selectedIds.length})</Strong>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {selectedIds.map((stackId) => {
                  const stack = STACK_BY_ID.get(stackId);
                  if (!stack) return null;
                  return (
                    <Badge className="gap-1 pr-1" key={stack.id} variant="secondary">
                      <span>{stack.label}</span>
                      <button
                        aria-label={`Remove ${stack.label}`}
                        className="inline-flex size-4 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                        disabled={props.disabled}
                        onClick={() => toggleStack(stack.id)}
                        type="button"
                      >
                        <X aria-hidden="true" className="size-3" />
                      </button>
                    </Badge>
                  );
                })}
              </div>
            </section>
          ) : null}

          <section aria-label="Stack templates" className="space-y-4">
            {filteredByCategory.length === 0 ? (
              <Muted>No stacks match &ldquo;{searchQuery}&rdquo;. Try another language, tool, or OS name.</Muted>
            ) : (
              filteredByCategory.map((group) => (
                <div className="space-y-2" key={group.id}>
                  <SectionHeading title={group.label} />
                  <div className="flex flex-wrap gap-2">
                    {group.stacks.map((stack) => {
                      const active = selectedSet.has(stack.id);
                      return (
                        <Button
                          aria-pressed={active}
                          disabled={props.disabled}
                          key={stack.id}
                          onClick={() => toggleStack(stack.id)}
                          size="sm"
                          type="button"
                          variant={active ? "default" : "outline"}
                        >
                          {active ? <Check aria-hidden="true" className="size-3.5" /> : null}
                          <span>{stack.label}</span>
                        </Button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </section>

          <section aria-label="Custom rules and formatting" className="space-y-4 border-t border-border pt-4">
            <Field
              description="One pattern per line. Appended under # === Custom Rules ===."
              htmlFor={`${id}-custom-rules`}
              label="Custom extra rules"
            >
              <Textarea
                className="min-h-24 font-mono text-xs"
                disabled={props.disabled}
                onChange={(event) => props.onSettingChange("customRules", event.target.value)}
                placeholder={"# Project-specific ignores\n*.local.db\nfixtures/tmp/"}
                rows={4}
                spellCheck={false}
                value={customRules}
              />
            </Field>

            <div className="flex flex-wrap items-center gap-6">
              <div className="flex items-center gap-2">
                <Switch
                  checked={deduplicate}
                  disabled={props.disabled}
                  id={`${id}-deduplicate`}
                  onCheckedChange={(checked) => props.onSettingChange("deduplicate", checked)}
                />
                <FieldLabel htmlFor={`${id}-deduplicate`}>Deduplicate rules</FieldLabel>
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  checked={includeHeader}
                  disabled={props.disabled}
                  id={`${id}-headers`}
                  onCheckedChange={(checked) => props.onSettingChange("includeHeader", checked)}
                />
                <FieldLabel htmlFor={`${id}-headers`}>Section headers</FieldLabel>
              </div>
            </div>
          </section>
        </Stack>
      </div>

      <div className="h-full min-h-0">
        <ResultSurface
          error={props.error}
          renderResultActions={(result) => {
            const content = extractGitignoreText(result);
            const disabled = !content;
            return (
              <div className="flex flex-wrap items-center gap-1.5">
                <CopyButton content={content} disabled={disabled} label="Copy" />
                <Button disabled={disabled} onClick={() => handleDownload(content)} size="xs" type="button">
                  <Download aria-hidden="true" className="size-3.5" />
                  Download .gitignore
                </Button>
              </div>
            );
          }}
          result={props.result}
          running={props.running}
          spec={props.spec}
          title=".gitignore preview"
          variant="panel"
        />
      </div>
    </SplitStack>
  );
}
