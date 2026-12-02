"use client";

import { Checkbox as CheckboxControl } from "@/components/ui/components/checkbox.tsx";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  Caption,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Field,
  Input,
  StatusBadge,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import type { ToolConnection } from "@/lib/agents/toolConnections.ts";
import type { CustomTool, ToolInputField } from "@/lib/agents/toolTypes.ts";
import type { AgentConnectionAttachment, AgentToolAttachment } from "@/lib/agents/types.ts";
import { appHref } from "@/lib/routing/subdomains.ts";
import { isSavedSecretMask, SAVED_SECRET_MASK } from "@/utils/secretMask.ts";
import { ArrowUpRight, Check, ChevronDown, Eye, EyeOff, Plus, Search, SlidersHorizontal, X } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import type { AgentForm } from "./agentForm";
import { FormSection, SectionLink, type SectionProps } from "./FormSection";
import { TemplateText } from "./TemplateText";

const toolErrorKey = (toolId: string, fieldId: string) => `customTools.${toolId}.${fieldId}`;
const connectionErrorKey = (connectionId: string, fieldId: string) => `connections.${connectionId}.${fieldId}`;
const CONNECTION = "conn:";

type Values = Record<string, string | null>;

type PickerOption = {
  value: string;
  label: string;
  description?: string;
};

function missing(
  fields: readonly ToolInputField[],
  values: Values,
  shared: readonly string[],
  key: (fieldId: string) => string,
) {
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const value = values[field.id];
    if (field.required && value !== null && !value && !field.defaultValue && !shared.includes(field.id))
      errors[key(field.id)] = `Enter ${field.label}.`;
  }
  return errors;
}

/** Required inputs still empty, and connections with no endpoint enabled. A saved or shared secret counts as set. */
export function customToolErrors(
  form: AgentForm,
  tools: readonly CustomTool[],
  connections: readonly ToolConnection[],
): Record<string, string> {
  let errors: Record<string, string> = {};
  for (const attached of form.customTools) {
    const tool = tools.find((entry) => entry.id === attached.toolId);
    errors = {
      ...errors,
      ...missing(tool?.inputs ?? [], attached.inputs, tool?.savedSecretValues ?? [], (id) =>
        toolErrorKey(attached.toolId, id),
      ),
    };
  }
  for (const attached of form.connections) {
    const connection = connections.find((entry) => entry.id === attached.connectionId);
    errors = {
      ...errors,
      ...missing(connection?.inputs ?? [], attached.inputs, connection?.savedSecretValues ?? [], (id) =>
        connectionErrorKey(attached.connectionId, id),
      ),
    };
    const enabled = form.customTools.some(
      (entry) => tools.find((tool) => tool.id === entry.toolId)?.connectionId === attached.connectionId,
    );
    if (!enabled) errors[`connections.${attached.connectionId}`] = "Enable at least one endpoint.";
  }
  return errors;
}

function hasMissingRequiredInputs(
  fields: readonly ToolInputField[],
  values: Values,
  savedSecrets: readonly string[],
  shared: readonly string[],
): boolean {
  return fields.some((field) => {
    if (!field.required || field.defaultValue) return false;
    if (field.type === "secret" && (savedSecrets.includes(field.id) || shared.includes(field.id))) return false;
    const value = values[field.id];
    return value !== null && !value;
  });
}

function ToolInputControl({
  field,
  rawValue,
  stored,
  usesShared,
  disabled,
  onChange,
  ...fieldProps
}: {
  field: ToolInputField;
  rawValue: string | null | undefined;
  stored: boolean;
  usesShared: boolean;
  disabled: boolean;
  onChange: (value: string | null) => void;
  id?: string;
  "aria-describedby"?: string;
  "aria-errormessage"?: string;
  "aria-invalid"?: boolean | "false" | "grammar" | "spelling" | "true";
}) {
  const [revealed, setRevealed] = useState(false);
  const hasTypedSecret = field.type === "secret" && Boolean(rawValue);
  const isRevealed = revealed && hasTypedSecret;
  const input = (
    <Input
      {...fieldProps}
      autoComplete="off"
      className={field.type === "json" ? "font-mono" : hasTypedSecret ? "pr-9" : undefined}
      disabled={disabled}
      inputMode={field.type === "number" ? "decimal" : undefined}
      onChange={(e) =>
        onChange(stored && (!e.target.value || isSavedSecretMask(e.target.value)) ? null : e.target.value)
      }
      onFocus={(e) => stored && !rawValue && e.currentTarget.select()}
      placeholder={usesShared ? "Using shared value" : (field.defaultValue ?? "")}
      type={field.type === "secret" ? (isRevealed ? "text" : "password") : field.type === "url" ? "url" : "text"}
      value={rawValue || (stored ? SAVED_SECRET_MASK : "")}
    />
  );

  if (!hasTypedSecret) return input;
  return (
    <div className="relative flex w-full items-center">
      {input}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            aria-label={isRevealed ? `Hide ${field.label}` : `Show ${field.label}`}
            className="absolute right-1"
            disabled={disabled}
            onClick={() => setRevealed((current) => !current)}
            size="icon-xs"
            type="button"
            variant="ghost"
          >
            {isRevealed ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{isRevealed ? "Hide value" : "Show value"}</TooltipContent>
      </Tooltip>
    </div>
  );
}

/** One agent's values for a list of input fields; saved secrets stay hidden and are kept when left blank. */
function InputsGrid({
  fields,
  values,
  savedSecrets,
  shared,
  idPrefix,
  errorKey,
  errors,
  disabled,
  onChange,
}: {
  fields: readonly ToolInputField[];
  values: Values;
  savedSecrets: readonly string[];
  /** Secret ids with a shared value on the tool or connection. */
  shared: readonly string[];
  idPrefix: string;
  errorKey: (fieldId: string) => string;
  errors: Record<string, string>;
  disabled: boolean;
  onChange: (fieldId: string, value: string | null) => void;
}) {
  if (!fields.length) return <Caption className="text-muted-foreground">No inputs to configure.</Caption>;
  return (
    <div className={fields.length > 1 ? "grid gap-4 sm:grid-cols-2" : "grid gap-4"}>
      {fields.map((field) => {
        const id = `${idPrefix}-${field.id}`;
        const rawValue = values[field.id];
        const stored = field.type === "secret" && savedSecrets.includes(field.id);
        const usesShared = field.type === "secret" && shared.includes(field.id);
        return (
          <Field
            description={
              stored
                ? "Saved for this agent. Leave blank to keep it, or type a new value."
                : usesShared
                  ? "Uses the shared value unless you enter an override for this agent."
                  : (field.description ?? (field.defaultValue ? `Default: ${field.defaultValue}` : undefined))
            }
            error={errors[errorKey(field.id)]}
            htmlFor={id}
            key={field.id}
            label={
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <span>{field.label}</span>
                {usesShared && !stored && !rawValue ? (
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                    Shared
                  </span>
                ) : null}
                {stored && !rawValue ? (
                  <span className="rounded bg-success-soft px-1.5 py-0.5 text-[11px] font-medium text-success">
                    Saved
                  </span>
                ) : null}
              </span>
            }
            required={field.required && !usesShared && !stored}
          >
            <ToolInputControl
              disabled={disabled}
              field={field}
              onChange={(next) => onChange(field.id, next)}
              rawValue={rawValue}
              stored={stored}
              usesShared={usesShared}
            />
          </Field>
        );
      })}
    </div>
  );
}

const METHOD_STYLES: Record<string, string> = {
  DELETE: "bg-status-danger-soft text-status-danger",
  POST: "bg-accent text-primary",
  PUT: "bg-status-warning-soft text-status-warning",
  PATCH: "bg-status-warning-soft text-status-warning",
};

function HttpMethodTag({ method }: { method?: string | null }) {
  if (!method) return null;
  const upper = method.toUpperCase();
  return (
    <span
      className={cn(
        "w-14 shrink-0 rounded-[4px] py-0.5 text-center font-mono text-[11px] font-medium tabular-nums",
        METHOD_STYLES[upper] ?? "bg-muted text-muted-foreground",
      )}
    >
      {upper}
    </span>
  );
}

function relativeEndpointPath(baseUrl: string, url?: string | null): string | null {
  const trimmed = url?.trim();
  if (!trimmed) return null;
  const normalizedBase = baseUrl.trim().replace(/\/+$/, "");
  if (normalizedBase && trimmed.startsWith(normalizedBase)) {
    const rest = trimmed.slice(normalizedBase.length);
    return rest ? (rest.startsWith("/") ? rest : `/${rest}`) : "/";
  }
  return trimmed;
}

function QuietTags({ enabled, approval }: { enabled: boolean; approval?: boolean }) {
  if (enabled && !approval) return null;
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {approval ? (
        <span className="inline-flex items-center gap-1.5 rounded-[4px] bg-status-warning-soft px-2 py-0.5 text-[11px] font-medium text-status-warning">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-status-warning" />
          Needs approval
        </span>
      ) : null}
      {enabled ? null : (
        <span className="inline-flex items-center rounded-[4px] border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
          Disabled
        </span>
      )}
    </span>
  );
}

function DialogEditLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Button asChild className="text-muted-foreground hover:text-foreground" size="xs" variant="ghost">
      <Link href={appHref(href)} rel="noopener" target="_blank">
        {children}
        <ArrowUpRight aria-hidden="true" className="size-3.5" />
        <span className="sr-only"> (opens in a new tab)</span>
      </Link>
    </Button>
  );
}

function AddToolPicker({
  options,
  value,
  disabled,
  onChange,
}: {
  options: readonly PickerOption[];
  value: readonly string[];
  disabled: boolean;
  onChange: (next: string[]) => void;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [menuWidth, setMenuWidth] = useState(0);
  const selectedSet = new Set(value);
  const remaining = options.length - options.filter((option) => selectedSet.has(option.value)).length;

  const toggle = (optionValue: string) => {
    if (selectedSet.has(optionValue)) onChange(value.filter((entry) => entry !== optionValue));
    else onChange([...value, optionValue]);
  };

  if (!options.length) {
    return (
      <div className="flex min-h-9 items-center rounded-lg border border-dashed border-input bg-muted/30 px-3 py-1.5">
        <Caption className="text-muted-foreground">No custom tools yet. Add one under Tools or Connections.</Caption>
      </div>
    );
  }

  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open && triggerRef.current) setMenuWidth(triggerRef.current.getBoundingClientRect().width);
      }}
    >
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          aria-label="Custom tools and connections"
          className={cn(
            "group/tool-picker flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-input bg-card px-3 text-left text-[13px] text-foreground transition-[border-color,box-shadow] outline-none hover:border-ring/60 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 disabled:pointer-events-none disabled:bg-muted disabled:opacity-60",
          )}
          disabled={disabled}
          ref={triggerRef}
          type="button"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Plus aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate text-muted-foreground">
              {remaining > 0 ? "Add tool or connection…" : "All tools attached"}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            {value.length > 0 ? (
              <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
                {value.length}/{options.length}
              </span>
            ) : null}
            <ChevronDown
              aria-hidden="true"
              className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/tool-picker:rotate-180 group-data-[state=open]/tool-picker:text-primary"
            />
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-72 max-w-none"
        size="sm"
        style={{ width: menuWidth || undefined }}
      >
        {options.map((option) => {
          const checked = selectedSet.has(option.value);
          return (
            <DropdownMenuItem
              aria-checked={checked}
              className="items-start gap-2.5 py-1.5"
              key={option.value}
              onSelect={(event) => {
                event.preventDefault();
                toggle(option.value);
              }}
              role="menuitemcheckbox"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-sm border transition-colors",
                  checked ? "border-primary bg-primary text-primary-foreground" : "border-input bg-card",
                )}
              >
                {checked ? <Check className="size-3" /> : null}
              </span>
              <span className="grid min-w-0 flex-1">
                <span className={cn("truncate", checked && "font-medium")}>{option.label}</span>
                {option.description ? (
                  <Caption className="line-clamp-1 whitespace-normal text-xs font-normal text-muted-foreground">
                    {option.description}
                  </Caption>
                ) : null}
              </span>
            </DropdownMenuItem>
          );
        })}
        {remaining === 0 ? (
          <Caption className="block border-t border-border px-2.5 pt-2 pb-1 text-xs text-muted-foreground">
            All available tools and connections are attached.
          </Caption>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function AttachedRow({
  name,
  summary,
  status,
  errorText,
  configurable,
  href,
  disabled,
  onConfigure,
  onRemove,
}: {
  name: string;
  summary: ReactNode;
  status: { label: string; variant: "success" | "warning" | "danger" | "neutral" };
  errorText?: string;
  configurable: boolean;
  href: string;
  disabled: boolean;
  onConfigure: () => void;
  onRemove: () => void;
}) {
  const needsAction = status.variant === "warning" || status.variant === "danger";
  return (
    <div className="flex items-center justify-between gap-2.5 px-3 py-2.5">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="min-w-0 truncate text-sm font-semibold text-foreground">{name}</span>
          <StatusBadge variant={status.variant}>{status.label}</StatusBadge>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">{summary}</div>
        {errorText ? (
          <p className="text-xs text-destructive" role="alert">
            {errorText}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {configurable ? (
          <Button
            aria-label={`Configure ${name}`}
            onClick={onConfigure}
            size="xs"
            type="button"
            variant={needsAction ? "secondary" : "outline"}
          >
            <SlidersHorizontal aria-hidden="true" />
            Configure
          </Button>
        ) : (
          <Button asChild size="xs" variant="ghost">
            <Link aria-label={`Open ${name} definition`} href={appHref(href)} rel="noopener" target="_blank">
              Open
              <ArrowUpRight aria-hidden="true" />
            </Link>
          </Button>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label={`Remove ${name}`}
              className="text-muted-foreground hover:text-foreground"
              disabled={disabled}
              onClick={onRemove}
              size="icon-xs"
              type="button"
              variant="ghost"
            >
              <X aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Remove {name}</TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}

export function CustomToolsSection({
  form,
  set,
  errors,
  disabled,
  tools,
  connections,
  saved,
  savedConnections,
}: SectionProps & {
  tools: readonly CustomTool[];
  connections: readonly ToolConnection[];
  saved: readonly AgentToolAttachment[];
  savedConnections: readonly AgentConnectionAttachment[];
}) {
  const [configuring, setConfiguring] = useState<string | null>(null);
  const [endpointQuery, setEndpointQuery] = useState("");

  const standalone = tools.filter((tool) => !tool.connectionId);
  const endpointsOf = (connectionId: string) => tools.filter((tool) => tool.connectionId === connectionId);
  const connectionOf = (toolId: string) => tools.find((tool) => tool.id === toolId)?.connectionId ?? null;
  const attachedIds = new Set(form.customTools.map((entry) => entry.toolId));

  const select = (values: string[]) => {
    const connectionIds = values.filter((v) => v.startsWith(CONNECTION)).map((v) => v.slice(CONNECTION.length));
    const toolIds = values.filter((v) => !v.startsWith(CONNECTION));
    const kept = form.customTools.filter((entry) => {
      const owner = connectionOf(entry.toolId);
      return owner ? connectionIds.includes(owner) : toolIds.includes(entry.toolId);
    });
    const added = [
      ...toolIds.filter((id) => !attachedIds.has(id)),
      // A newly added connection starts with every endpoint enabled.
      ...connectionIds
        .filter((id) => !form.connections.some((entry) => entry.connectionId === id))
        .flatMap((id) => endpointsOf(id).map((tool) => tool.id)),
    ].map((toolId) => ({ toolId, inputs: {} }));
    if (configuring && !values.includes(configuring)) setConfiguring(null);
    set({
      customTools: [...kept, ...added],
      connections: connectionIds.map(
        (connectionId) =>
          form.connections.find((entry) => entry.connectionId === connectionId) ?? { connectionId, inputs: {} },
      ),
    });
  };
  const toggleEndpoints = (ids: string[], on: boolean) =>
    set({
      customTools: on
        ? [...form.customTools, ...ids.filter((id) => !attachedIds.has(id)).map((toolId) => ({ toolId, inputs: {} }))]
        : form.customTools.filter((entry) => !ids.includes(entry.toolId)),
    });
  const setToolInput = (toolId: string, fieldId: string, value: string | null) =>
    set({
      customTools: form.customTools.map((entry) =>
        entry.toolId === toolId ? { ...entry, inputs: { ...entry.inputs, [fieldId]: value } } : entry,
      ),
    });
  const setConnectionInput = (connectionId: string, fieldId: string, value: string | null) =>
    set({
      connections: form.connections.map((entry) =>
        entry.connectionId === connectionId ? { ...entry, inputs: { ...entry.inputs, [fieldId]: value } } : entry,
      ),
    });

  const options: PickerOption[] = [
    ...connections.map((connection) => ({
      value: `${CONNECTION}${connection.id}`,
      label: `${connection.name} (${endpointsOf(connection.id).length} endpoints)`,
      description: connection.description || connection.baseUrl,
    })),
    ...standalone.map((tool) => ({
      value: tool.id,
      label: tool.name,
      description: tool.description || `${tool.kind === "http" ? "HTTP" : "Code"} tool`,
    })),
  ];
  const value = [
    ...form.connections.map((entry) => `${CONNECTION}${entry.connectionId}`),
    ...form.customTools.filter((entry) => !connectionOf(entry.toolId)).map((entry) => entry.toolId),
  ];
  const removeSelection = (id: string) => select(value.filter((entry) => entry !== id));
  const openConfig = (id: string) => {
    setEndpointQuery("");
    setConfiguring(id);
  };

  const activeConnection = configuring?.startsWith(CONNECTION)
    ? (() => {
        const connectionId = configuring.slice(CONNECTION.length);
        const attached = form.connections.find((entry) => entry.connectionId === connectionId);
        const connection = connections.find((entry) => entry.id === connectionId);
        return attached && connection ? { attached, connection } : null;
      })()
    : null;
  const activeTool =
    configuring && !configuring.startsWith(CONNECTION)
      ? (() => {
          const attached = form.customTools.find((entry) => entry.toolId === configuring);
          const tool = standalone.find((entry) => entry.id === configuring);
          return attached && tool ? { attached, tool } : null;
        })()
      : null;

  const firstErrorWithPrefix = (prefix: string) =>
    Object.entries(errors).find(([key]) => key === prefix || key.startsWith(`${prefix}.`))?.[1];

  return (
    <FormSection
      actions={
        <span className="flex items-center gap-2">
          <SectionLink href="/admin/agents/tools">Tools</SectionLink>
          <span aria-hidden="true" className="text-border">
            ·
          </span>
          <SectionLink href="/admin/agents/connections">Connections</SectionLink>
        </span>
      }
      description="Your own HTTP and code tools and API connections. Attach as many as needed and configure each from its row."
      title="Custom tools"
    >
      <AddToolPicker disabled={disabled} onChange={select} options={options} value={value} />

      {errors.customTools ? (
        <p className="text-xs text-destructive" role="alert">
          {errors.customTools}
        </p>
      ) : null}

      {value.length ? (
        <TooltipProvider>
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {form.connections.map((attached) => {
              const connection = connections.find((entry) => entry.id === attached.connectionId);
              if (!connection) return null;
              const endpoints = endpointsOf(connection.id);
              const enabledCount = endpoints.filter((tool) => attachedIds.has(tool.id)).length;
              const savedSecrets =
                savedConnections.find((entry) => entry.connectionId === connection.id)?.savedSecrets ?? [];
              const missingInputs = hasMissingRequiredInputs(
                connection.inputs,
                attached.inputs,
                savedSecrets,
                connection.savedSecretValues,
              );
              const itemError = firstErrorWithPrefix(`connections.${connection.id}`);
              const status = itemError
                ? { label: "Needs attention", variant: "danger" as const }
                : missingInputs || enabledCount === 0
                  ? { label: "Setup required", variant: "warning" as const }
                  : !connection.enabled
                    ? { label: "Disabled", variant: "neutral" as const }
                    : { label: "Ready", variant: "success" as const };
              return (
                <AttachedRow
                  configurable
                  disabled={disabled}
                  errorText={itemError}
                  href={`/admin/agents/connections/${connection.id}`}
                  key={connection.id}
                  name={connection.name}
                  onConfigure={() => openConfig(`${CONNECTION}${connection.id}`)}
                  onRemove={() => removeSelection(`${CONNECTION}${connection.id}`)}
                  status={status}
                  summary={
                    <>
                      <span>Connection</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {enabledCount}/{endpoints.length} endpoints
                      </span>
                      {connection.inputs.length ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            {connection.inputs.length} {connection.inputs.length === 1 ? "input" : "inputs"}
                          </span>
                        </>
                      ) : null}
                    </>
                  }
                />
              );
            })}

            {form.customTools.map((attached) => {
              const tool = standalone.find((entry) => entry.id === attached.toolId);
              if (!tool) return null;
              const savedSecrets = saved.find((entry) => entry.toolId === tool.id)?.savedSecrets ?? [];
              const missingInputs = hasMissingRequiredInputs(
                tool.inputs,
                attached.inputs,
                savedSecrets,
                tool.savedSecretValues,
              );
              const itemError = firstErrorWithPrefix(`customTools.${tool.id}`);
              const status = itemError
                ? { label: "Needs attention", variant: "danger" as const }
                : missingInputs
                  ? { label: "Setup required", variant: "warning" as const }
                  : !tool.enabled
                    ? { label: "Disabled", variant: "neutral" as const }
                    : { label: "Ready", variant: "success" as const };
              return (
                <AttachedRow
                  configurable={tool.inputs.length > 0}
                  disabled={disabled}
                  errorText={itemError}
                  href={`/admin/agents/tools/${tool.id}`}
                  key={tool.id}
                  name={tool.name}
                  onConfigure={() => openConfig(tool.id)}
                  onRemove={() => removeSelection(tool.id)}
                  status={status}
                  summary={
                    <>
                      <span>{tool.kind === "http" ? "HTTP tool" : "Code tool"}</span>
                      {tool.inputs.length ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            {tool.inputs.length} {tool.inputs.length === 1 ? "input" : "inputs"}
                          </span>
                        </>
                      ) : null}
                      {tool.requiresApproval ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-status-warning">Needs approval</span>
                        </>
                      ) : null}
                    </>
                  }
                />
              );
            })}
          </div>
        </TooltipProvider>
      ) : null}

      <AlertDialog
        onOpenChange={(open) => {
          if (!open) setConfiguring(null);
        }}
        open={Boolean(activeConnection || activeTool)}
      >
        <AlertDialogContent
          aria-label={
            activeConnection
              ? `Configure ${activeConnection.connection.name}`
              : activeTool
                ? `Configure ${activeTool.tool.name}`
                : "Configure custom tool"
          }
          className="flex max-h-[min(44rem,calc(100dvh-4rem))] w-[calc(100%-2rem)] max-w-xl flex-col gap-0 overflow-hidden rounded-xl border border-border bg-card p-0 shadow-[0_8px_24px_rgba(0,0,0,0.08)] data-[size=default]:sm:max-w-xl"
          role="dialog"
        >
          {activeConnection
            ? (() => {
                const { attached, connection } = activeConnection;
                const endpoints = endpointsOf(connection.id);
                const enabledCount = endpoints.filter((tool) => attachedIds.has(tool.id)).length;
                const endpointError = errors[`connections.${connection.id}`];
                const query = endpointQuery.trim().toLowerCase();
                const visibleEndpoints = query
                  ? endpoints.filter(
                      (tool) =>
                        tool.name.toLowerCase().includes(query) ||
                        (tool.http?.method ?? "").toLowerCase().includes(query) ||
                        (tool.http?.url ?? "").toLowerCase().includes(query),
                    )
                  : endpoints;
                return (
                  <>
                    <header className="flex shrink-0 items-start justify-between gap-4 border-b border-border px-6 py-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <AlertDialogTitle className="text-base leading-6 font-semibold text-foreground">
                            {connection.name}
                          </AlertDialogTitle>
                          <span className="rounded-[4px] border border-border bg-muted/50 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                            Connection
                          </span>
                          <QuietTags enabled={connection.enabled} />
                        </div>
                        <AlertDialogDescription className="mt-1 truncate font-mono text-xs text-muted-foreground">
                          <TemplateText value={connection.baseUrl} />
                        </AlertDialogDescription>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <DialogEditLink href={`/admin/agents/connections/${connection.id}`}>
                          Edit connection
                        </DialogEditLink>
                        <AlertDialogCancel
                          aria-label="Close configuration"
                          className="text-muted-foreground hover:text-foreground"
                          size="icon-sm"
                          variant="ghost"
                        >
                          <X aria-hidden="true" className="size-4" />
                        </AlertDialogCancel>
                      </div>
                    </header>
                    <TooltipProvider>
                      <div className="grid min-h-0 flex-1 gap-6 overflow-y-auto overscroll-contain px-6 py-5">
                        {connection.inputs.length ? (
                          <section className="grid gap-3">
                            <h3 className="text-sm font-medium text-foreground">Credentials &amp; inputs</h3>
                            <InputsGrid
                              disabled={disabled}
                              errorKey={(id) => connectionErrorKey(connection.id, id)}
                              errors={errors}
                              fields={connection.inputs}
                              idPrefix={`agent-connection-${connection.id}`}
                              onChange={(fieldId, next) => setConnectionInput(connection.id, fieldId, next)}
                              savedSecrets={
                                savedConnections.find((entry) => entry.connectionId === connection.id)?.savedSecrets ??
                                []
                              }
                              shared={connection.savedSecretValues}
                              values={attached.inputs}
                            />
                          </section>
                        ) : null}

                        <section className="grid gap-3">
                          <div className="flex items-baseline justify-between gap-3">
                            <h3 className="text-sm font-medium text-foreground">Endpoints</h3>
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {enabledCount} of {endpoints.length} enabled
                            </span>
                          </div>
                          {endpoints.length > 5 ? (
                            <div className="relative flex items-center">
                              <Search
                                aria-hidden="true"
                                className="pointer-events-none absolute left-3 size-4 text-muted-foreground"
                              />
                              <Input
                                aria-label="Filter endpoints"
                                className="pl-9"
                                onChange={(e) => setEndpointQuery(e.target.value)}
                                placeholder="Filter endpoints"
                                value={endpointQuery}
                              />
                            </div>
                          ) : null}
                          <div className="overflow-hidden rounded-lg border border-border bg-card">
                            <div className="flex h-10 items-center justify-between gap-3 border-b border-border bg-muted/40 px-3">
                              <label
                                className={cn(
                                  "flex cursor-pointer items-center gap-3 text-xs font-medium text-muted-foreground select-none",
                                  (disabled || !endpoints.length) && "cursor-not-allowed opacity-60",
                                )}
                              >
                                <CheckboxControl
                                  checked={
                                    enabledCount === endpoints.length ? true : enabledCount ? "indeterminate" : false
                                  }
                                  disabled={disabled || !endpoints.length}
                                  onCheckedChange={(checked) =>
                                    toggleEndpoints(
                                      endpoints.map((tool) => tool.id),
                                      checked === true,
                                    )
                                  }
                                />
                                <span>Select all</span>
                              </label>
                              {query ? (
                                <span className="text-xs text-muted-foreground tabular-nums">
                                  {visibleEndpoints.length} shown
                                </span>
                              ) : null}
                            </div>
                            <div className="divide-y divide-border/70">
                              {visibleEndpoints.length ? (
                                visibleEndpoints.map((tool) => {
                                  const checked = attachedIds.has(tool.id);
                                  const path = relativeEndpointPath(connection.baseUrl, tool.http?.url);
                                  return (
                                    <label
                                      className={cn(
                                        "flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 transition-colors hover:bg-muted/35",
                                        disabled && "cursor-not-allowed opacity-60",
                                      )}
                                      key={tool.id}
                                    >
                                      <CheckboxControl
                                        checked={checked}
                                        disabled={disabled}
                                        onCheckedChange={(next) => toggleEndpoints([tool.id], next === true)}
                                      />
                                      <HttpMethodTag method={tool.http?.method} />
                                      <span className="grid min-w-0 flex-1 gap-0.5">
                                        <span
                                          className={cn(
                                            "truncate text-sm leading-5 font-medium transition-colors",
                                            checked ? "text-foreground" : "text-muted-foreground",
                                          )}
                                        >
                                          {tool.name}
                                        </span>
                                        {path ? (
                                          <span className="truncate font-mono text-xs leading-4 text-muted-foreground">
                                            <TemplateText value={path} />
                                          </span>
                                        ) : null}
                                      </span>
                                      <QuietTags approval={tool.requiresApproval} enabled={tool.enabled} />
                                    </label>
                                  );
                                })
                              ) : (
                                <Caption className="block px-3 py-6 text-center text-muted-foreground">
                                  No endpoints match “{endpointQuery}”
                                </Caption>
                              )}
                            </div>
                          </div>
                          {endpointError ? (
                            <p className="text-xs text-destructive" role="alert">
                              {endpointError}
                            </p>
                          ) : null}
                        </section>
                      </div>
                    </TooltipProvider>
                    <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-border bg-muted/30 px-6 py-4">
                      <Button
                        className="text-muted-foreground hover:bg-status-danger-soft hover:text-status-danger"
                        disabled={disabled}
                        onClick={() => removeSelection(`${CONNECTION}${connection.id}`)}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        Remove from agent
                      </Button>
                      <AlertDialogCancel size="sm" type="button" variant="default">
                        Done
                      </AlertDialogCancel>
                    </footer>
                  </>
                );
              })()
            : activeTool
              ? (() => {
                  const { attached, tool } = activeTool;
                  return (
                    <>
                      <header className="flex shrink-0 items-start justify-between gap-4 border-b border-border px-6 py-4">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <AlertDialogTitle className="text-base leading-6 font-semibold text-foreground">
                              {tool.name}
                            </AlertDialogTitle>
                            <span className="rounded-[4px] border border-border bg-muted/50 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                              {tool.kind === "http" ? "HTTP" : "Code"}
                            </span>
                            <QuietTags approval={tool.requiresApproval} enabled={tool.enabled} />
                          </div>
                          <AlertDialogDescription className="mt-1 text-sm text-muted-foreground">
                            {tool.description || "Changes apply when you save this agent"}
                          </AlertDialogDescription>
                          {tool.kind === "http" && tool.http?.url ? (
                            <div className="mt-2 flex items-center gap-2">
                              <HttpMethodTag method={tool.http.method} />
                              <span className="truncate font-mono text-xs text-muted-foreground">
                                <TemplateText value={tool.http.url} />
                              </span>
                            </div>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <DialogEditLink href={`/admin/agents/tools/${tool.id}`}>Edit tool</DialogEditLink>
                          <AlertDialogCancel
                            aria-label="Close configuration"
                            className="text-muted-foreground hover:text-foreground"
                            size="icon-sm"
                            variant="ghost"
                          >
                            <X aria-hidden="true" className="size-4" />
                          </AlertDialogCancel>
                        </div>
                      </header>
                      <TooltipProvider>
                        <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto overscroll-contain px-6 py-5">
                          {tool.inputs.length ? (
                            <h3 className="text-sm font-medium text-foreground">Credentials &amp; inputs</h3>
                          ) : null}
                          <InputsGrid
                            disabled={disabled}
                            errorKey={(id) => toolErrorKey(tool.id, id)}
                            errors={errors}
                            fields={tool.inputs}
                            idPrefix={`agent-tool-${tool.id}`}
                            onChange={(fieldId, next) => setToolInput(tool.id, fieldId, next)}
                            savedSecrets={saved.find((entry) => entry.toolId === tool.id)?.savedSecrets ?? []}
                            shared={tool.savedSecretValues}
                            values={attached.inputs}
                          />
                        </div>
                      </TooltipProvider>
                      <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-border bg-muted/30 px-6 py-4">
                        <Button
                          className="text-muted-foreground hover:bg-status-danger-soft hover:text-status-danger"
                          disabled={disabled}
                          onClick={() => removeSelection(tool.id)}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          Remove from agent
                        </Button>
                        <AlertDialogCancel size="sm" type="button" variant="default">
                          Done
                        </AlertDialogCancel>
                      </footer>
                    </>
                  );
                })()
              : null}
        </AlertDialogContent>
      </AlertDialog>
    </FormSection>
  );
}
