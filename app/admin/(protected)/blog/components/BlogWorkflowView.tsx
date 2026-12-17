"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Node as TiptapNode } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, useEditorState, type NodeViewProps } from "@tiptap/react";
import { Check, FileJson, FileUp, Loader2, Pencil, Trash2, Workflow, X } from "lucide-react";
import {
  Button,
  FieldLabel,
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
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/index.tsx";
import { CodeEditor } from "@/components/content/CodeEditor";
import { WorkflowRecipeCard } from "@/components/content/WorkflowRecipeCard";
import { MAX_WORKFLOW_RECIPE_JSON_LENGTH } from "@/lib/blog/document";
import { parseWorkflowJson, serializeWorkflow } from "@/tools/data-pipeline/workflowTypes";
import { summarizeWorkflowGraph } from "@/tools/data-pipeline/workflowShare";
import type { WorkflowTemplate } from "@/tools/data-pipeline/templates";

let cachedWorkflowTemplates: readonly WorkflowTemplate[] | null = null;

export interface BlogWorkflowRecipeValue {
  workflowJson: string;
  title: string | null;
  description: string | null;
  templateId: string | null;
  filename: string | null;
}

function prettyWorkflowJson(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return trimmed;
  }
}

function sanitizeSafeFilename(name: string): string | null {
  const base = name.replace(/^.*[\\/]/, "").trim();
  if (!base || base.length > 120 || base.includes("..")) return null;
  const cleaned = base.replace(/[^a-zA-Z0-9._ -]/g, "-").replace(/^[^a-zA-Z0-9]+/, "");
  if (!cleaned || cleaned.includes("..")) return null;
  return cleaned.slice(0, 120);
}

export function validateWorkflowRecipeDraft(
  rawJson: string,
):
  | { readonly ok: true; readonly canonicalJson: string; readonly nodeCount: number; readonly inputCount: number }
  | { readonly ok: false; readonly error: string } {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    return { ok: false, error: "Paste valid workflow JSON, upload a .json file, or pick a built-in template." };
  }
  if (trimmed.length > MAX_WORKFLOW_RECIPE_JSON_LENGTH) {
    return {
      ok: false,
      error: `Workflow JSON must be at most ${MAX_WORKFLOW_RECIPE_JSON_LENGTH.toLocaleString()} characters.`,
    };
  }
  const parsed = parseWorkflowJson(trimmed);
  if (!parsed.ok) {
    return { ok: false, error: parsed.error };
  }
  if (parsed.graph.nodes.length === 0) {
    return { ok: false, error: "Workflow recipe must include at least one node." };
  }
  const canonicalJson = serializeWorkflow(parsed.graph);
  if (canonicalJson.length > MAX_WORKFLOW_RECIPE_JSON_LENGTH) {
    return {
      ok: false,
      error: `Workflow JSON must be at most ${MAX_WORKFLOW_RECIPE_JSON_LENGTH.toLocaleString()} characters.`,
    };
  }
  const summary = summarizeWorkflowGraph(parsed.graph);
  return {
    ok: true,
    canonicalJson,
    nodeCount: summary.nodeCount,
    inputCount: summary.inputCount,
  };
}

type SourceTab = "json" | "upload" | "template";

export function WorkflowRecipeForm({
  initialValue,
  submitLabel,
  disabled = false,
  compact = false,
  onSubmit,
  onCancel,
}: {
  initialValue?: Partial<BlogWorkflowRecipeValue>;
  submitLabel: string;
  disabled?: boolean;
  compact?: boolean;
  onSubmit: (value: BlogWorkflowRecipeValue) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [sourceTab, setSourceTab] = useState<SourceTab>(() => (initialValue?.templateId ? "template" : "json"));
  const [title, setTitle] = useState(initialValue?.title ?? "");
  const [description, setDescription] = useState(initialValue?.description ?? "");
  const [titleTouched, setTitleTouched] = useState(Boolean(initialValue?.title));
  const [descriptionTouched, setDescriptionTouched] = useState(Boolean(initialValue?.description));
  const [workflowJson, setWorkflowJson] = useState(() => prettyWorkflowJson(initialValue?.workflowJson ?? ""));
  const [templateId, setTemplateId] = useState<string | null>(initialValue?.templateId ?? null);
  const [filename, setFilename] = useState<string | null>(initialValue?.filename ?? null);
  const [fileError, setFileError] = useState("");
  const [draggingFile, setDraggingFile] = useState(false);
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [templateError, setTemplateError] = useState("");
  const [templateReloadCount, setTemplateReloadCount] = useState(0);
  const [templates, setTemplates] = useState<readonly WorkflowTemplate[] | null>(() => cachedWorkflowTemplates);

  const hasTypedJson = workflowJson.trim().length > 0;
  const validation = validateWorkflowRecipeDraft(workflowJson);
  const selectedTemplate = templates?.find((tpl) => tpl.id === templateId) ?? null;

  useEffect(() => {
    if (sourceTab !== "template" || templates) return;
    let active = true;
    setLoadingTemplates(true);
    setTemplateError("");
    void import("@/tools/data-pipeline/templates")
      .then((mod) => {
        cachedWorkflowTemplates = mod.WORKFLOW_TEMPLATES;
        if (active) setTemplates(mod.WORKFLOW_TEMPLATES);
      })
      .catch(() => {
        if (active) setTemplateError("Couldn’t load built-in templates. Paste JSON or upload a .json file instead.");
      })
      .finally(() => {
        if (active) setLoadingTemplates(false);
      });
    return () => {
      active = false;
    };
  }, [sourceTab, templates, templateReloadCount]);

  function applyTemplate(nextTemplateId: string) {
    const template = templates?.find((item) => item.id === nextTemplateId);
    if (!template) return;
    setWorkflowJson(JSON.stringify(template.graph, null, 2));
    setTemplateId(template.id);
    setFilename(`${template.id}.json`);
    if (!titleTouched || !title.trim()) setTitle(template.name);
    if (!descriptionTouched || !description.trim()) setDescription(template.description.slice(0, 300));
    setFileError("");
  }

  async function handleFileSelect(file: File | null) {
    if (!file) return;
    setFileError("");
    if (file.size > MAX_WORKFLOW_RECIPE_JSON_LENGTH) {
      setFileError(`Choose a JSON file of ${Math.round(MAX_WORKFLOW_RECIPE_JSON_LENGTH / 1024)} KB or smaller.`);
      return;
    }
    try {
      const text = await file.text();
      const checked = validateWorkflowRecipeDraft(text);
      if (!checked.ok) {
        setFileError(checked.error);
        return;
      }
      setWorkflowJson(prettyWorkflowJson(text));
      setTemplateId(null);
      setFilename(sanitizeSafeFilename(file.name) ?? "canopy-workflow.json");
    } catch {
      setFileError("Couldn’t read that file. Check that it is valid UTF-8 JSON.");
    }
  }

  function clearUploadedFile() {
    setWorkflowJson("");
    setFilename(null);
    setTemplateId(null);
    setFileError("");
  }

  function handleSave() {
    if (disabled || !validation.ok) return;
    onSubmit({
      workflowJson: validation.canonicalJson,
      title: title.trim() || null,
      description: description.trim() || null,
      templateId: templateId?.trim() || null,
      filename: filename?.trim() || null,
    });
  }

  const jsonHelpId = `${id}-json-help`;

  const body = (
    <>
      <Tabs value={sourceTab} onValueChange={(next) => setSourceTab(next as SourceTab)} className="gap-3">
        <TabsList variant="segmented" className={compact ? "grid w-full grid-cols-3" : "inline-grid w-fit grid-cols-3"}>
          <TabsTrigger value="json" className="px-3 py-1.5 text-xs">
            Paste JSON
          </TabsTrigger>
          <TabsTrigger value="upload" className="px-3 py-1.5 text-xs">
            Upload .json
          </TabsTrigger>
          <TabsTrigger value="template" className="px-3 py-1.5 text-xs">
            Template
          </TabsTrigger>
        </TabsList>

        <TabsContent value="json" className="space-y-1.5">
          <FieldLabel htmlFor={`${id}-json`} className="text-xs font-medium text-foreground" required>
            Workflow JSON
          </FieldLabel>
          <div
            className={`flex w-full flex-col overflow-hidden rounded-lg border bg-card ${
              hasTypedJson && !validation.ok ? "border-destructive" : "border-input"
            } ${compact ? "h-[144px]" : "h-[188px]"}`}
          >
            <CodeEditor
              id={`${id}-json`}
              aria-label="Workflow JSON"
              aria-invalid={hasTypedJson && !validation.ok}
              aria-describedby={jsonHelpId}
              className="min-h-0 min-w-0 flex-1"
              disabled={disabled}
              fadeToolbar
              language="json"
              maxLength={MAX_WORKFLOW_RECIPE_JSON_LENGTH}
              placeholder='{"version":2,"nodes":[...],"edges":[...]}'
              showLineNumbers
              value={workflowJson}
              onChange={(nextValue) => {
                setWorkflowJson(nextValue);
                setTemplateId(null);
                setFileError("");
              }}
            />
          </div>
          {hasTypedJson && !validation.ok && (
            <p id={jsonHelpId} role="alert" className="my-0! text-xs text-destructive">
              {validation.error}
            </p>
          )}
          {!hasTypedJson && (
            <p id={jsonHelpId} className="my-0! text-xs text-muted-foreground">
              Export JSON from Workflow Studio and paste it here.
            </p>
          )}
        </TabsContent>

        <TabsContent value="upload" className="space-y-2">
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            disabled={disabled}
            className="sr-only"
            aria-label="Upload workflow JSON file"
            onChange={(event) => {
              const next = event.target.files?.[0] ?? null;
              event.target.value = "";
              void handleFileSelect(next);
            }}
          />
          {validation.ok && filename ? (
            <div className="flex items-center gap-2.5 rounded-lg border border-border bg-muted/35 p-2.5">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent text-primary">
                <FileJson aria-hidden="true" className="size-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="my-0! truncate text-[13px] font-medium text-foreground">{filename}</p>
                <p className="my-0! text-xs text-muted-foreground">
                  {validation.nodeCount} {validation.nodeCount === 1 ? "node" : "nodes"} · {validation.inputCount}{" "}
                  {validation.inputCount === 1 ? "input" : "inputs"}
                </p>
              </div>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={disabled}
                onClick={() => fileInput.current?.click()}
              >
                Replace
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={disabled}
                aria-label="Remove uploaded workflow file"
                className="text-muted-foreground"
                onClick={clearUploadedFile}
              >
                <X aria-hidden="true" />
              </Button>
            </div>
          ) : (
            <button
              type="button"
              disabled={disabled}
              onClick={() => fileInput.current?.click()}
              onDragOver={(event) => {
                event.preventDefault();
                if (!disabled) setDraggingFile(true);
              }}
              onDragLeave={() => setDraggingFile(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDraggingFile(false);
                if (disabled) return;
                const dropped = event.dataTransfer.files?.[0] ?? null;
                void handleFileSelect(dropped);
              }}
              className={`flex w-full flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed px-4 py-5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25 ${
                draggingFile
                  ? "border-primary bg-accent/60 text-primary"
                  : "border-border bg-muted/25 text-muted-foreground hover:border-primary/50 hover:bg-muted/45"
              }`}
            >
              <FileUp aria-hidden="true" className="size-4 text-foreground/70" />
              <span className="text-[13px] font-medium text-foreground">Click to upload or drag a .json file</span>
              <span className="text-xs text-muted-foreground">Workflow Studio export · up to 64 KB</span>
            </button>
          )}
          {fileError && (
            <p role="alert" className="my-0! text-xs text-destructive">
              {fileError}
            </p>
          )}
        </TabsContent>

        <TabsContent value="template" className="space-y-2">
          <Label htmlFor={`${id}-template`} className="text-xs font-medium text-foreground">
            Built-in template
          </Label>
          {loadingTemplates ? (
            <div
              role="status"
              className="flex h-9 items-center gap-2 rounded-lg border border-input bg-muted/35 px-3 text-[13px] text-muted-foreground"
            >
              <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
              <span>Loading templates…</span>
            </div>
          ) : templateError ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2">
              <p role="alert" className="my-0! text-xs text-destructive">
                {templateError}
              </p>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => setTemplateReloadCount((count) => count + 1)}
              >
                Retry
              </Button>
            </div>
          ) : (
            <Select value={templateId ?? ""} onValueChange={applyTemplate} disabled={disabled}>
              <SelectTrigger id={`${id}-template`} size="default">
                <SelectValue placeholder="Choose a Workflow Studio template…" />
              </SelectTrigger>
              <SelectContent>
                {(templates ?? []).map((template) => (
                  <SelectItem key={template.id} value={template.id}>
                    {template.name} ({template.graph.nodes.length} nodes)
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {selectedTemplate && (
            <p className="my-0! text-xs leading-relaxed text-muted-foreground">{selectedTemplate.description}</p>
          )}
        </TabsContent>
      </Tabs>

      <div className={`grid gap-3 border-t border-border/70 pt-3 ${compact ? "grid-cols-1" : "sm:grid-cols-2"}`}>
        <div className="space-y-1">
          <Label htmlFor={`${id}-title`} className="text-xs font-medium text-foreground">
            Title <span className="font-normal text-muted-foreground">(optional)</span>
          </Label>
          <Input
            id={`${id}-title`}
            size="default"
            maxLength={140}
            disabled={disabled}
            value={title}
            placeholder="e.g. Visa & Mortgage PDF Packet (< 2 MB)"
            onChange={(event) => {
              setTitle(event.target.value);
              setTitleTouched(true);
            }}
          />
        </div>

        <div className="space-y-1">
          <Label htmlFor={`${id}-description`} className="text-xs font-medium text-foreground">
            Description <span className="font-normal text-muted-foreground">(optional)</span>
          </Label>
          <Input
            id={`${id}-description`}
            size="default"
            maxLength={300}
            disabled={disabled}
            value={description}
            placeholder="One sentence explaining inputs and output"
            onChange={(event) => {
              setDescription(event.target.value);
              setDescriptionTouched(true);
            }}
          />
        </div>
      </div>
    </>
  );

  const footer = (
    <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-muted/20 px-4 py-2.5">
      <div className="min-w-0 text-xs" role="status">
        {validation.ok ? (
          <span className="inline-flex items-center gap-1.5 font-medium text-success">
            <Check aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="truncate">
              {validation.nodeCount} {validation.nodeCount === 1 ? "node" : "nodes"} · {validation.inputCount}{" "}
              {validation.inputCount === 1 ? "input" : "inputs"} ready
            </span>
          </span>
        ) : (
          <span className="text-muted-foreground">Add a workflow to continue</span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" size="sm" disabled={disabled || !validation.ok} onClick={handleSave}>
          {submitLabel}
        </Button>
      </div>
    </div>
  );

  if (compact) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3.5">{body}</div>
        {footer}
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      <div className="space-y-3.5 px-4 py-3.5">{body}</div>
      {footer}
    </div>
  );
}

export function BlogWorkflowView({ editor, node, updateAttributes, deleteNode }: NodeViewProps) {
  const editable = useEditorState({ editor, selector: ({ editor: current }) => current.isEditable });
  const [editing, setEditing] = useState(false);

  const workflowJson = String(node.attrs.workflowJson ?? "");
  const title = typeof node.attrs.title === "string" ? node.attrs.title : null;
  const description = typeof node.attrs.description === "string" ? node.attrs.description : null;
  const templateId = typeof node.attrs.templateId === "string" ? node.attrs.templateId : null;
  const filename = typeof node.attrs.filename === "string" ? node.attrs.filename : null;

  return (
    <NodeViewWrapper as="div" className="my-4" contentEditable={false}>
      {editing && editable ? (
        <div className="overflow-hidden rounded-xl border border-border bg-card text-card-foreground">
          <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <Workflow aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
              <p className="my-0! truncate text-[13px] font-semibold text-foreground">Edit workflow recipe</p>
            </div>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="text-muted-foreground hover:text-destructive"
              aria-label="Delete workflow recipe"
              onClick={() => deleteNode()}
            >
              <Trash2 aria-hidden="true" className="size-3.5" />
              <span>Delete</span>
            </Button>
          </div>
          <WorkflowRecipeForm
            initialValue={{ workflowJson, title, description, templateId, filename }}
            submitLabel="Save changes"
            disabled={!editable}
            onSubmit={(next) => {
              if (editor.isEditable) updateAttributes(next);
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
          />
        </div>
      ) : (
        <div className="[&>section]:my-0!">
          <WorkflowRecipeCard
            workflowJson={workflowJson}
            title={title}
            description={description}
            templateId={templateId}
            filename={filename}
            preview
            headerActions={
              editable ? (
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        className="size-7 text-muted-foreground hover:text-foreground"
                        aria-label="Edit workflow recipe"
                        onClick={() => setEditing(true)}
                      >
                        <Pencil aria-hidden="true" className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Edit workflow recipe</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        className="size-7 text-muted-foreground hover:text-destructive"
                        aria-label="Delete workflow recipe"
                        onClick={() => deleteNode()}
                      >
                        <Trash2 aria-hidden="true" className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Delete workflow recipe</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              ) : undefined
            }
          />
        </div>
      )}
    </NodeViewWrapper>
  );
}

export const BlogWorkflowRecipeNode = TiptapNode.create({
  name: "workflowRecipe",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      workflowJson: { default: "" },
      title: { default: null },
      description: { default: null },
      templateId: { default: null },
      filename: { default: null },
    };
  },
  parseHTML() {
    return [
      {
        tag: "section[data-workflow-recipe]",
        getAttrs: (element) => {
          const code = element.querySelector("pre > code")?.textContent?.trim() ?? "";
          if (!code) return false;
          const parsed = parseWorkflowJson(code);
          if (!parsed.ok || parsed.graph.nodes.length === 0) return false;
          const canonicalJson = serializeWorkflow(parsed.graph);
          if (canonicalJson.length > MAX_WORKFLOW_RECIPE_JSON_LENGTH) return false;
          return {
            workflowJson: canonicalJson,
            title: element.getAttribute("data-workflow-title") || null,
            description: element.getAttribute("data-workflow-description") || null,
            templateId: element.getAttribute("data-workflow-template") || null,
            filename: element.getAttribute("data-workflow-filename") || null,
          };
        },
      },
    ];
  },
  renderHTML({ node }) {
    const attrs: Record<string, string> = {
      class: "workflow-recipe",
      "data-workflow-recipe": "true",
    };
    if (node.attrs.title) attrs["data-workflow-title"] = String(node.attrs.title);
    if (node.attrs.description) attrs["data-workflow-description"] = String(node.attrs.description);
    if (node.attrs.templateId) attrs["data-workflow-template"] = String(node.attrs.templateId);
    if (node.attrs.filename) attrs["data-workflow-filename"] = String(node.attrs.filename);
    return [
      "section",
      attrs,
      ["pre", {}, ["code", { class: "language-workflow" }, String(node.attrs.workflowJson ?? "")]],
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(BlogWorkflowView);
  },
});
