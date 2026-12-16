"use client";

import { useTranslations } from "next-intl";

import { type KeyboardEvent, type ReactElement, type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { CodeEditor } from "@/components/content/CodeEditor";
import {
  Muted,
  Strong,
  FieldLabel,
  P,
  Caption,
  typographyStyles,
  FieldError,
  FieldDescription,
  Button,
  ToolActionButton,
  WorkspacePanelHeader,
  ButtonGroup,
  Input,
  OrderableList,
  Popover as PopoverPrimitive,
  ScrollArea,
  ScrollBar,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  type OrderableItemState,
} from "@/components/ui/index.tsx";
import {
  Brackets,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ChevronsDown,
  ChevronsUp,
  Check,
  CircleAlert,
  CircleCheck,
  CircleSlash2,
  CopyPlus,
  GripVertical,
  Hash,
  Link,
  PencilLine,
  Plus,
  Redo2,
  Replace,
  Search,
  ToggleRight,
  Trash2,
  Type,
  Undo2,
  X,
} from "lucide-react";

export type JsonTreePath = readonly (string | number)[];
export type JsonTreeSelection = {
  key: string;
  path: JsonTreePath;
  value: unknown;
};

type TreeExpansion = { version: number; open?: boolean };
type JsonEditMode = "form" | "tree";
type JsonValueType = "string" | "number" | "boolean" | "null" | "object" | "array";
type JsonEditorSnapshot = { code: string; value: unknown };
type InternalJsonEditor = JsonEditorSnapshot & {
  future: JsonEditorSnapshot[];
  past: JsonEditorSnapshot[];
};

const JSON_TREE_TYPOGRAPHY = `${typographyStyles.codeBlock} whitespace-normal`;
const JSON_TYPE_BADGE = `${typographyStyles.overline} inline-flex shrink-0 items-center rounded-sm px-[5px] py-0.5`;

const JSON_VALUE_TYPES: readonly JsonValueType[] = ["string", "number", "boolean", "null", "object", "array"];

export type JsonResultView = "tree" | "code" | "form" | "read-only";
export type JsonEditorController = {
  canRedo: boolean;
  canUndo: boolean;
  code: string;
  onRedo: () => void;
  onUndo: () => void;
  onValueChange: (value: unknown) => void;
};

export const ROOT_JSON_TREE_PATH: JsonTreePath = [];

function JsonTooltip({ children, label }: { children: ReactElement; label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

const TREE_ROW_INDENT_CLASSES = [
  "pl-1.5",
  "pl-[26px]",
  "pl-[46px]",
  "pl-[66px]",
  "pl-[86px]",
  "pl-[106px]",
  "pl-[126px]",
  "pl-[146px]",
  "pl-[166px]",
  "pl-[186px]",
  "pl-[206px]",
  "pl-[226px]",
  "pl-[246px]",
  "pl-[266px]",
  "pl-[286px]",
  "pl-[306px]",
  "pl-[326px]",
] as const;

function treeRowIndent(depth: number) {
  return TREE_ROW_INDENT_CLASSES[Math.min(depth, TREE_ROW_INDENT_CLASSES.length - 1)];
}

function pathsEqual(left: JsonTreePath, right: JsonTreePath) {
  return left.length === right.length && left.every((segment, index) => segment === right[index]);
}

function pathKey(path: JsonTreePath) {
  return JSON.stringify(path);
}

function pathLabel(path: JsonTreePath) {
  return path.length === 0
    ? "root"
    : path
        .map((segment) => (typeof segment === "number" ? `[${segment}]` : segment))
        .join(".")
        .replaceAll(".[", "[");
}

function updateJsonAtPath(value: unknown, path: JsonTreePath, update: (current: unknown) => unknown): unknown {
  if (path.length === 0) return update(value);
  const [segment, ...rest] = path;
  if (Array.isArray(value) && typeof segment === "number") {
    const next = [...value];
    next[segment] = updateJsonAtPath(next[segment], rest, update);
    return next;
  }
  if (value !== null && typeof value === "object" && typeof segment === "string") {
    return {
      ...(value as Record<string, unknown>),
      [segment]: updateJsonAtPath((value as Record<string, unknown>)[segment], rest, update),
    };
  }
  return value;
}

function uniqueJsonKey(value: Record<string, unknown>, base = "newProperty") {
  if (!(base in value)) return base;
  let suffix = 2;
  while (`${base}${suffix}` in value) suffix += 1;
  return `${base}${suffix}`;
}

function readJsonAtPath(value: unknown, path: JsonTreePath) {
  let current = value;
  for (const segment of path) {
    if (Array.isArray(current) && typeof segment === "number") {
      current = current[segment];
    } else if (current !== null && typeof current === "object" && typeof segment === "string") {
      current = (current as Record<string, unknown>)[segment];
    } else {
      return undefined;
    }
  }
  return current;
}

function jsonValueType(value: unknown): JsonValueType {
  if (Array.isArray(value)) return "array";
  if (value === null) return "null";
  if (typeof value === "string") return "string";
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  return "object";
}

function jsonValueFromDraft(type: JsonValueType, draft: string): unknown {
  if (type === "string") return draft;
  if (type === "number") {
    const number = Number(draft);
    return Number.isFinite(number) ? number : 0;
  }
  if (type === "boolean") return draft === "true";
  if (type === "null") return null;
  if (type === "array") return [];
  return {};
}

function convertJsonValue(value: unknown, type: JsonValueType): unknown {
  if (jsonValueType(value) === type) return value;
  if (type === "string") {
    return value !== null && typeof value === "object" ? JSON.stringify(value) : String(value ?? "");
  }
  if (type === "number") {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  }
  if (type === "boolean") {
    if (typeof value === "string") return value.trim().toLocaleLowerCase() === "true";
    return Boolean(value);
  }
  if (type === "null") return null;
  if (type === "array") return [];
  return {};
}

function insertJsonNode(value: unknown, parentPath: JsonTreePath, child: unknown, key: string, index: number) {
  return updateJsonAtPath(value, parentPath, (parent) => {
    if (Array.isArray(parent)) {
      const next = [...parent];
      next.splice(Math.max(0, Math.min(index, next.length)), 0, child);
      return next;
    }
    if (parent !== null && typeof parent === "object") {
      return { ...(parent as Record<string, unknown>), [key]: child };
    }
    return parent;
  });
}

function JsonScalarEditor({
  label,
  onChange,
  onErrorChange,
  type,
  value,
}: {
  label: string;
  onChange: (value: unknown) => void;
  onErrorChange: (error: string | null) => void;
  type: string;
  value: unknown;
}) {
  const t = useTranslations("Workbench");
  const [draft, setDraft] = useState(String(value ?? ""));

  useEffect(() => setDraft(String(value ?? "")), [value]);

  if (type === "boolean") {
    return (
      <Switch aria-label={t("jsonSetLabel", { label })} checked={Boolean(value)} onCheckedChange={onChange} size="xs" />
    );
  }
  if (type === "null") {
    return <span className="text-violet-700 dark:text-violet-400">null</span>;
  }

  function commit() {
    if (type === "number") {
      const number = Number(draft);
      if (!draft.trim() || !Number.isFinite(number)) return;
      onChange(number);
      return;
    }
    onChange(draft);
  }

  return (
    <Input
      aria-label={t("jsonEditLabel", { label })}
      aria-invalid={type === "number" && (!draft.trim() || !Number.isFinite(Number(draft)))}
      code
      className={`min-w-0 max-w-[300px] flex-1 rounded-sm bg-muted shadow-none ${
        type === "string" ? "text-syntax-string" : "text-warning"
      }`}
      inputMode={type === "number" ? "decimal" : undefined}
      onBlur={commit}
      onChange={(event) => {
        const next = event.target.value;
        setDraft(next);
        onErrorChange(
          type === "number" && (!next.trim() || !Number.isFinite(Number(next))) ? t("jsonValidNumber") : null,
        );
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          setDraft(String(value ?? ""));
          onErrorChange(null);
          event.currentTarget.blur();
        }
      }}
      size="xs"
      value={draft}
    />
  );
}

function JsonNodeActionPopover({
  action,
  editor,
  label,
  path,
  rootValue,
  triggerText,
  value,
}: {
  action: "add" | "change-type" | "edit-key";
  editor: JsonEditorController;
  label: string;
  path: JsonTreePath;
  rootValue: unknown;
  triggerText?: string;
  value: unknown;
}) {
  const t = useTranslations("Workbench");
  const id = useId().replaceAll(":", "");
  const currentIsContainer = value !== null && typeof value === "object";
  const parentPath = action === "add" && currentIsContainer ? path : path.slice(0, -1);
  const parentValue = readJsonAtPath(rootValue, parentPath);
  const parentItems = Array.isArray(parentValue) ? parentValue : null;
  const arrayParent = parentItems !== null;
  const objectParent = parentValue !== null && typeof parentValue === "object" && !arrayParent;
  const siblingIndex = path.at(-1);
  const defaultInsertIndex = arrayParent
    ? currentIsContainer || typeof siblingIndex !== "number"
      ? parentItems.length
      : siblingIndex + 1
    : 0;
  const currentKey = typeof path.at(-1) === "string" ? (path.at(-1) as string) : label;
  const defaultKey =
    action === "edit-key" ? currentKey : objectParent ? uniqueJsonKey(parentValue as Record<string, unknown>) : "";
  const [open, setOpen] = useState(false);
  const [nextType, setNextType] = useState<JsonValueType>(action === "change-type" ? jsonValueType(value) : "string");
  const [draft, setDraft] = useState("");
  const [propertyKey, setPropertyKey] = useState(defaultKey);
  const [insertIndex, setInsertIndex] = useState(defaultInsertIndex);
  const keyIsBlank = !propertyKey.trim();
  const keyError =
    (action === "add" || action === "edit-key") && objectParent
      ? keyIsBlank
        ? t("jsonKeyRequired")
        : Object.hasOwn(parentValue as Record<string, unknown>, propertyKey) &&
            (action !== "edit-key" || propertyKey !== currentKey)
          ? t("jsonKeyExists")
          : null
      : null;
  const valueError =
    action === "add" && nextType === "number" && (!draft.trim() || !Number.isFinite(Number(draft)))
      ? t("jsonValidNumber")
      : null;
  const sameType = action === "change-type" && nextType === jsonValueType(value);
  const sameKey = action === "edit-key" && propertyKey === currentKey;
  const ActionIcon = action === "add" ? Plus : action === "edit-key" ? PencilLine : Replace;
  const addActionLabel = arrayParent ? t("jsonAddItem") : t("jsonAddProperty");
  const triggerLabel =
    action === "add" ? addActionLabel : action === "edit-key" ? t("jsonEditKey") : t("jsonChangeType");
  const heading =
    action === "add" ? addActionLabel : action === "edit-key" ? t("jsonEditObjectKey") : t("jsonChangeValueType");
  const objectPath = `root.${pathLabel(path)}`;
  const keyAvailable = action === "edit-key" && !keyError && !sameKey;

  function resetFields() {
    setNextType(action === "change-type" ? jsonValueType(value) : "string");
    setDraft("");
    setPropertyKey(action === "edit-key" ? currentKey : defaultKey);
    setInsertIndex(defaultInsertIndex);
  }

  function confirm() {
    if (action === "change-type") {
      editor.onValueChange(updateJsonAtPath(rootValue, path, (current) => convertJsonValue(current, nextType)));
    } else if (action === "edit-key" && objectParent && !keyError && !sameKey) {
      editor.onValueChange(renameJsonObjectKey(rootValue, path, propertyKey));
    } else if (action === "add" && (arrayParent || objectParent) && !keyError && !valueError) {
      editor.onValueChange(
        insertJsonNode(rootValue, parentPath, jsonValueFromDraft(nextType, draft), propertyKey, insertIndex),
      );
    }
    setOpen(false);
  }

  return (
    <PopoverPrimitive.Root
      onOpenChange={(nextOpen) => {
        if (nextOpen) resetFields();
        setOpen(nextOpen);
      }}
      open={open}
    >
      <JsonTooltip label={triggerLabel}>
        <PopoverPrimitive.Trigger asChild>
          <Button
            size={triggerText ? "xs" : "icon-xs"}
            variant="ghost"
            aria-label={
              action === "add"
                ? t("jsonAddNear", { label })
                : action === "edit-key"
                  ? t("jsonEditLabelKey", { label })
                  : t("jsonChangeLabelType", { label })
            }
            className={
              triggerText
                ? "flex h-7 w-fit items-center gap-[7px] rounded-sm pr-1.5 pl-[26px] text-primary hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                : "flex size-6 items-center justify-center text-muted-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            }
            onClick={(event) => event.stopPropagation()}
            type="button"
          >
            <ActionIcon aria-hidden="true" className="size-3.5" />
            {triggerText}
          </Button>
        </PopoverPrimitive.Trigger>
      </JsonTooltip>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align={triggerText ? "start" : "end"}
          className="z-50 w-80 rounded-xl border border-border bg-card p-4 text-foreground shadow-lg outline-none"
          onClick={(event) => event.stopPropagation()}
          sideOffset={6}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <ActionIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
              <Caption className="block truncate">
                <Strong>{heading}</Strong>
              </Caption>
            </div>
            <PopoverPrimitive.Close asChild>
              <button
                aria-label={t("jsonClose")}
                className="flex size-6 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                type="button"
              >
                <X aria-hidden="true" className="size-3.5" />
              </button>
            </PopoverPrimitive.Close>
          </div>
          <Muted className="mt-2 text-muted-foreground">
            {action === "add"
              ? t("jsonAddDescription", { kind: arrayParent ? "item" : "property", path: pathLabel(parentPath) })
              : action === "edit-key"
                ? t("jsonRenameDescription", { path: objectPath })
                : t("jsonChangeDescription", { path: pathLabel(path) })}
          </Muted>

          <div className="mt-3 flex flex-col gap-2">
            {action === "add" ? (
              <>
                <div className="grid gap-1">
                  <FieldLabel htmlFor={`${id}-parent`}>{t("jsonParentPath")}</FieldLabel>
                  <Input code id={`${id}-parent`} readOnly size="xs" value={pathLabel(parentPath)} />
                </div>
                {arrayParent ? (
                  <div className="grid gap-1">
                    <FieldLabel htmlFor={`${id}-position`}>{t("jsonInsertPosition")}</FieldLabel>
                    <Select onValueChange={(next) => setInsertIndex(Number(next))} value={String(insertIndex)}>
                      <SelectTrigger id={`${id}-position`} size="xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="0">{t("jsonAtBeginning")}</SelectItem>
                        {parentItems.map((_, index) => (
                          <SelectItem key={index} value={String(index + 1)}>
                            {t("jsonAfterItem", { index })}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : (
                  <div className="grid gap-1">
                    <FieldLabel className={`${keyError ? "text-destructive" : ""}`} htmlFor={`${id}-key`}>
                      {t("jsonPropertyKey")}
                    </FieldLabel>
                    <Input
                      aria-invalid={Boolean(keyError)}
                      id={`${id}-key`}
                      onChange={(event) => setPropertyKey(event.target.value)}
                      size="xs"
                      value={propertyKey}
                    />
                    {keyError ? <FieldError>{keyError}</FieldError> : null}
                  </div>
                )}
              </>
            ) : action === "edit-key" ? (
              <>
                <div className="grid gap-1">
                  <FieldLabel htmlFor={`${id}-current-key`}>{t("jsonCurrentKey")}</FieldLabel>
                  <Input code id={`${id}-current-key`} readOnly size="xs" value={currentKey} />
                  <FieldDescription>{t("jsonObjectPath", { path: objectPath })}</FieldDescription>
                </div>
                <div className="grid gap-1">
                  <FieldLabel className={`${keyError ? "text-destructive" : ""}`} htmlFor={`${id}-new-key`}>
                    {t("jsonNewKey")}
                  </FieldLabel>
                  <Input
                    aria-invalid={Boolean(keyError)}
                    autoFocus
                    id={`${id}-new-key`}
                    onChange={(event) => setPropertyKey(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && keyAvailable) {
                        event.preventDefault();
                        confirm();
                      }
                    }}
                    size="xs"
                    value={propertyKey}
                  />
                  <Muted className={`${keyError ? "text-destructive" : "text-muted-foreground"}`}>
                    {keyError ?? t("jsonUniqueKeys")}
                  </Muted>
                </div>
              </>
            ) : (
              <div className="grid gap-1">
                <FieldLabel htmlFor={`${id}-existing`}>{t("jsonExistingValue")}</FieldLabel>
                <Input code id={`${id}-existing`} readOnly size="xs" value={JSON.stringify(value) ?? String(value)} />
              </div>
            )}

            {action !== "edit-key" ? (
              <div className="grid gap-1">
                <FieldLabel htmlFor={`${id}-type`}>{action === "add" ? t("jsonType") : t("jsonNewType")}</FieldLabel>
                <Select onValueChange={(next) => setNextType(next as JsonValueType)} value={nextType}>
                  <SelectTrigger id={`${id}-type`} size="xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {JSON_VALUE_TYPES.map((type) => (
                      <SelectItem key={type} value={type}>
                        {type[0].toUpperCase() + type.slice(1)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}

            {action === "add" && (nextType === "string" || nextType === "number") ? (
              <div className="grid gap-1">
                <FieldLabel htmlFor={`${id}-value`}>{t("jsonInitialValue")}</FieldLabel>
                <Input
                  aria-invalid={Boolean(valueError)}
                  id={`${id}-value`}
                  inputMode={nextType === "number" ? "decimal" : undefined}
                  onChange={(event) => setDraft(event.target.value)}
                  size="xs"
                  value={draft}
                />
                {valueError ? <FieldError>{valueError}</FieldError> : null}
              </div>
            ) : action === "add" && nextType === "boolean" ? (
              <div className="grid gap-1">
                <FieldLabel htmlFor={`${id}-value`}>{t("jsonInitialValue")}</FieldLabel>
                <Select onValueChange={setDraft} value={draft || "false"}>
                  <SelectTrigger id={`${id}-value`} size="xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="false">false</SelectItem>
                    <SelectItem value="true">true</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            ) : null}

            {action === "change-type" ? (
              <div className="flex gap-2 rounded-lg border border-border bg-muted/60 p-2.5 text-muted-foreground">
                <CircleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />
                <Caption>{t("jsonCompatibleValuesConvertAutomaticallyObjectAnd")}</Caption>
              </div>
            ) : action === "edit-key" && keyAvailable ? (
              <div className="flex gap-2 rounded-lg bg-success-soft p-2.5 text-foreground">
                <CircleCheck aria-hidden="true" className="mt-px size-3.5 shrink-0 text-success" />
                <div>
                  <P>
                    <Strong>{t("jsonKeyIsAvailable")}</Strong>
                  </P>
                  <Muted className="mt-0.5 text-muted-foreground">
                    {t("jsonUnchangedType", { type: jsonValueType(value) })}
                  </Muted>
                </div>
              </div>
            ) : null}
          </div>

          <div className="mt-4 flex justify-end gap-2">
            <PopoverPrimitive.Close asChild>
              <Button size="xs" type="button" variant="outline">
                {t("jsonCancel")}
              </Button>
            </PopoverPrimitive.Close>
            <Button
              disabled={
                Boolean(keyError) ||
                Boolean(valueError) ||
                sameType ||
                sameKey ||
                (!arrayParent && !objectParent && action === "add")
              }
              onClick={confirm}
              size="xs"
              type="button"
            >
              {action === "edit-key" ? <Check aria-hidden="true" /> : <ActionIcon aria-hidden="true" />}
              {action === "add" ? addActionLabel : action === "edit-key" ? t("jsonRenameKey") : t("jsonChangeType")}
            </Button>
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

function JsonTreeActions({
  editor,
  label,
  onDelete,
  onDuplicate,
  path,
  rootValue,
  value,
}: {
  editor: JsonEditorController;
  label: string;
  onDelete: () => void;
  onDuplicate: () => void;
  path: JsonTreePath;
  rootValue: unknown;
  value: unknown;
}) {
  const t = useTranslations("Workbench");
  return (
    <div className="ml-auto flex shrink-0 items-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100">
      {typeof path.at(-1) === "string" ? (
        <JsonNodeActionPopover
          action="edit-key"
          editor={editor}
          label={label}
          path={path}
          rootValue={rootValue}
          value={value}
        />
      ) : null}
      <JsonNodeActionPopover
        action="change-type"
        editor={editor}
        label={label}
        path={path}
        rootValue={rootValue}
        value={value}
      />
      <JsonTooltip label={t("jsonDuplicate")}>
        <button
          aria-label={t("jsonDuplicateLabel", { label })}
          className="flex size-6 items-center justify-center text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          onClick={(event) => {
            event.stopPropagation();
            onDuplicate();
          }}
          type="button"
        >
          <CopyPlus aria-hidden="true" className="size-3.5" />
        </button>
      </JsonTooltip>
      <JsonNodeActionPopover
        action="add"
        editor={editor}
        label={label}
        path={path}
        rootValue={rootValue}
        value={value}
      />
      <JsonTooltip label={t("jsonDelete")}>
        <button
          aria-label={t("jsonDeleteLabel", { label })}
          className="flex size-6 items-center justify-center text-muted-foreground hover:text-destructive focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          onClick={(event) => {
            event.stopPropagation();
            onDelete();
          }}
          type="button"
        >
          <Trash2 aria-hidden="true" className="size-3.5" />
        </button>
      </JsonTooltip>
    </div>
  );
}

function deleteJsonNode(value: unknown, path: JsonTreePath): unknown {
  if (path.length === 0) return value;
  const parentPath = path.slice(0, -1);
  const segment = path[path.length - 1];
  return updateJsonAtPath(value, parentPath, (parent) => {
    if (Array.isArray(parent) && typeof segment === "number") {
      return parent.filter((_, index) => index !== segment);
    }
    if (parent !== null && typeof parent === "object" && typeof segment === "string") {
      return Object.fromEntries(Object.entries(parent as Record<string, unknown>).filter(([key]) => key !== segment));
    }
    return parent;
  });
}

function duplicateJsonNode(value: unknown, path: JsonTreePath): unknown {
  if (path.length === 0) return value;
  const parentPath = path.slice(0, -1);
  const segment = path[path.length - 1];
  return updateJsonAtPath(value, parentPath, (parent) => {
    if (Array.isArray(parent) && typeof segment === "number") {
      const next = [...parent];
      next.splice(segment + 1, 0, structuredClone(parent[segment]));
      return next;
    }
    if (parent !== null && typeof parent === "object" && typeof segment === "string") {
      const object = parent as Record<string, unknown>;
      const duplicateKey = uniqueJsonKey(object, `${segment}Copy`);
      return Object.fromEntries(
        Object.entries(object).flatMap(([key, child]) =>
          key === segment
            ? [
                [key, child],
                [duplicateKey, structuredClone(child)],
              ]
            : [[key, child]],
        ),
      );
    }
    return parent;
  });
}

function renameJsonObjectKey(value: unknown, path: JsonTreePath, nextKey: string): unknown {
  const currentKey = path.at(-1);
  if (typeof currentKey !== "string") return value;
  return updateJsonAtPath(value, path.slice(0, -1), (parent) => {
    if (parent === null || typeof parent !== "object" || Array.isArray(parent)) {
      return parent;
    }
    return Object.fromEntries(
      Object.entries(parent).map(([key, child]) => (key === currentKey ? [nextKey, child] : [key, child])),
    );
  });
}

function nodeMatches(label: string, value: unknown, query: string): boolean {
  if (!query) return true;
  const pending: [string, unknown][] = [[label, value]];
  while (pending.length > 0) {
    const [currentLabel, currentValue] = pending.pop()!;
    if (currentLabel.toLocaleLowerCase().includes(query)) return true;
    if (currentValue === null || typeof currentValue !== "object") {
      if (String(currentValue).toLocaleLowerCase().includes(query)) return true;
      continue;
    }
    const entries = Array.isArray(currentValue)
      ? currentValue.map((child, index) => [String(index), child] as const)
      : Object.entries(currentValue);
    for (const [key, child] of entries) pending.push([key, child]);
  }
  return false;
}

function visibleTreePaths(value: unknown, query: string, limit: number) {
  const paths = new Set<string>();
  const pending: { path: JsonTreePath; query: string; value: unknown }[] = [
    { path: ROOT_JSON_TREE_PATH, query, value },
  ];

  while (pending.length > 0 && paths.size < limit) {
    const current = pending.pop()!;
    paths.add(pathKey(current.path));
    if (current.value === null || typeof current.value !== "object") continue;

    const entries = Array.isArray(current.value)
      ? current.value.map((child, index) => [index, child] as const)
      : Object.entries(current.value);
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const [key, child] = entries[index];
      if (current.query && !nodeMatches(String(key), child, current.query)) continue;
      pending.push({
        path: [...current.path, key],
        query: current.query && String(key).toLocaleLowerCase().includes(current.query) ? "" : current.query,
        value: child,
      });
    }
  }

  return { limit, paths, truncated: pending.length > 0 };
}

function matchingTreePaths(value: unknown, query: string) {
  if (!query) return [];
  const matches: JsonTreePath[] = [];
  const pending: { path: JsonTreePath; value: unknown }[] = [{ path: ROOT_JSON_TREE_PATH, value }];

  while (pending.length > 0) {
    const current = pending.pop()!;
    const label = current.path.length ? String(current.path[current.path.length - 1]) : "root";
    const scalar = current.value === null || typeof current.value !== "object";
    if (
      label.toLocaleLowerCase().includes(query) ||
      (scalar && String(current.value).toLocaleLowerCase().includes(query))
    ) {
      matches.push(current.path);
    }
    if (!scalar) {
      const entries = Array.isArray(current.value)
        ? current.value.map((child, index) => [index, child] as const)
        : Object.entries(current.value as Record<string, unknown>);
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        const [key, child] = entries[index];
        pending.push({ path: [...current.path, key], value: child });
      }
    }
  }

  return matches;
}

function JsonTreeNode({
  currentSearchPath,
  depth = 0,
  defaultOpenDepth,
  dragState,
  editMode,
  editor,
  expansion,
  isArrayItem = false,
  label,
  onCopy,
  onAddRootProperty,
  onSelect,
  path = ROOT_JSON_TREE_PATH,
  query,
  reorderDisabled = false,
  rootValue,
  searchMatchPaths,
  selectedPath,
  showNodeCopyActions,
  value,
  visiblePaths,
}: {
  currentSearchPath?: JsonTreePath;
  defaultOpenDepth?: number;
  depth?: number;
  dragState?: OrderableItemState;
  editMode?: JsonEditMode;
  editor?: JsonEditorController;
  expansion: TreeExpansion;
  isArrayItem?: boolean;
  label: string;
  onAddRootProperty?: () => void;
  onCopy: (value: string, label: string) => void;
  onSelect?: (selection: JsonTreeSelection) => void;
  path?: JsonTreePath;
  query: string;
  reorderDisabled?: boolean;
  rootValue: unknown;
  searchMatchPaths?: ReadonlySet<string>;
  selectedPath?: JsonTreePath;
  showNodeCopyActions: boolean;
  value: unknown;
  visiblePaths?: ReadonlySet<string>;
}) {
  const t = useTranslations("Workbench");
  const entries =
    value !== null && typeof value === "object"
      ? Array.isArray(value)
        ? value.map((child, index) => [String(index), child] as const)
        : Object.entries(value)
      : null;
  const nodeType = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
  const typeBadgeClassName =
    nodeType === "string"
      ? "bg-success-soft text-syntax-string"
      : nodeType === "number"
        ? "bg-warning-soft text-warning"
        : nodeType === "boolean"
          ? "bg-accent text-primary"
          : nodeType === "null"
            ? "bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300"
            : "bg-muted text-muted-foreground";
  const [open, setOpen] = useState(
    expansion.open ??
      (defaultOpenDepth === undefined ? depth === 0 || Array.isArray(value) : depth <= defaultOpenDepth),
  );
  const [valueError, setValueError] = useState<string | null>(null);
  const isRoot = depth === 0;
  const isEditing = Boolean(editMode && editor);
  const displayedLabel = isRoot ? "" : label;
  const treeItemLabel = isRoot ? "root" : isArrayItem ? `[${label}]` : label;
  const isSelected = Boolean(selectedPath && pathsEqual(path, selectedPath));
  const isSearchMatch = Boolean(searchMatchPaths?.has(pathKey(path)));
  const isCurrentSearchMatch = Boolean(currentSearchPath && pathsEqual(path, currentSearchPath));
  const copyLabel = isRoot ? t("jsonRootNode") : t("jsonLabelNode", { label });
  const descendantQuery = query && displayedLabel.toLocaleLowerCase().includes(query) ? "" : query;
  const matchingEntries =
    entries?.filter(([key, child]) => {
      const childPath = [...path, Array.isArray(value) ? Number(key) : key];
      return nodeMatches(key, child, descendantQuery) && (!visiblePaths || visiblePaths.has(pathKey(childPath)));
    }) ?? null;
  const canExpand = Boolean(matchingEntries?.length);
  const rowIndent = treeRowIndent(depth);

  useEffect(() => {
    if (expansion.open !== undefined) setOpen(expansion.open);
  }, [expansion.open, expansion.version]);

  useEffect(() => {
    if (query && canExpand) setOpen(true);
  }, [canExpand, query]);

  useEffect(() => setValueError(null), [value]);

  function selectNode() {
    onSelect?.({ key: isRoot ? "root" : label, path, value });
  }

  function updateValue(nextValue: unknown) {
    editor?.onValueChange(updateJsonAtPath(rootValue, path, () => nextValue));
  }

  function duplicateNode() {
    editor?.onValueChange(duplicateJsonNode(rootValue, path));
  }

  function deleteNode() {
    editor?.onValueChange(deleteJsonNode(rootValue, path));
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    const tree = event.currentTarget.closest('[role="tree"]');
    const items = tree ? Array.from(tree.querySelectorAll<HTMLElement>('[role="treeitem"]')) : [];
    const currentIndex = items.indexOf(event.currentTarget);

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      items[currentIndex + direction]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      items[event.key === "Home" ? 0 : items.length - 1]?.focus();
    } else if (event.key === "ArrowRight" && canExpand) {
      event.preventDefault();
      setOpen(true);
    } else if (event.key === "ArrowLeft" && canExpand) {
      event.preventDefault();
      setOpen(false);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      selectNode();
      if (canExpand) setOpen((current) => !current);
    }
  }

  const selectedClassName = isSearchMatch ? "bg-accent" : "bg-transparent hover:bg-muted/60 focus-visible:bg-muted/60";
  const currentSearchClassName = isCurrentSearchMatch ? "border-l-[3px] border-primary" : "";
  const keyText = isRoot ? (entries ? "root" : "") : displayedLabel;
  const keyLabel = keyText ? (
    <span
      className={`${isEditing ? "min-w-0 max-w-[92px] shrink truncate" : "min-w-0 max-w-[40%] break-all"} ${typographyStyles.strong} ${valueError ? "text-destructive" : "text-foreground"}`}
    >
      {keyText}
    </span>
  ) : null;
  const keyControl = keyLabel && valueError ? <JsonTooltip label={valueError}>{keyLabel}</JsonTooltip> : keyLabel;
  const dragHandle =
    editMode === "tree" && dragState && !isRoot ? (
      <button
        {...dragState.attributes}
        {...dragState.listeners}
        aria-label={t("jsonReorderLabel", { label: treeItemLabel })}
        className="flex size-6 shrink-0 cursor-grab items-center justify-center text-input hover:text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring active:cursor-grabbing"
        disabled={dragState.disabled}
        onClick={(event) => event.stopPropagation()}
        ref={dragState.setActivatorNodeRef}
        type="button"
      >
        <GripVertical aria-hidden="true" className="size-[13px]" />
      </button>
    ) : editMode === "tree" ? (
      <GripVertical
        aria-hidden="true"
        className="size-[13px] shrink-0 text-input group-hover:text-primary group-focus-within:text-primary"
      />
    ) : null;
  const copyButtonLabel = t("jsonCopyNode", { label: isRoot ? "root" : label });
  const copyButton = showNodeCopyActions ? (
    <JsonTooltip label={copyButtonLabel}>
      <ToolActionButton
        action="copy"
        iconOnly
        aria-label={copyButtonLabel}
        className="relative ml-auto size-6 shrink-0 text-muted-foreground opacity-0 before:absolute before:inset-[-6px] before:content-[''] group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
        onClick={(event) => {
          event.stopPropagation();
          onCopy(JSON.stringify(value, null, 2) ?? String(value), copyLabel);
        }}
        type="button"
      />
    </JsonTooltip>
  ) : null;

  if (!entries) {
    const displayedValue = nodeType === "string" ? JSON.stringify(value) : String(value);
    const ValueIcon = isArrayItem
      ? Brackets
      : nodeType === "string" && /(url|uri|href|link)/i.test(label)
        ? Link
        : nodeType === "string"
          ? Type
          : nodeType === "boolean"
            ? ToggleRight
            : nodeType === "null"
              ? CircleSlash2
              : Hash;
    const iconClassName =
      isArrayItem || nodeType === "string"
        ? "text-syntax-string"
        : nodeType === "number"
          ? "text-warning"
          : nodeType === "boolean"
            ? "text-primary"
            : "text-violet-700 dark:text-violet-400";
    return (
      <div
        aria-label={treeItemLabel}
        aria-selected={onSelect ? isSelected : undefined}
        className={`${JSON_TREE_TYPOGRAPHY} group flex w-full items-center gap-[7px] rounded-sm pr-1.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${isEditing ? "h-9 min-w-0" : "min-h-7 min-w-0"} ${rowIndent} ${selectedClassName} ${currentSearchClassName} ${dragState?.isDragging ? "bg-accent shadow-sm" : ""}`}
        data-json-search-current={isCurrentSearchMatch || undefined}
        onClick={selectNode}
        onFocus={selectNode}
        onKeyDown={handleKeyDown}
        role="treeitem"
        tabIndex={isRoot ? 0 : -1}
      >
        {dragHandle}
        <ValueIcon aria-hidden="true" className={`size-3.5 shrink-0 ${iconClassName}`} />
        {keyControl}
        <span className={`${JSON_TYPE_BADGE} ${typeBadgeClassName}`}>{nodeType.toUpperCase()}</span>
        {!isEditing && keyText ? <span>:</span> : null}
        {isEditing ? (
          <JsonScalarEditor
            label={treeItemLabel}
            onChange={updateValue}
            onErrorChange={setValueError}
            type={nodeType}
            value={value}
          />
        ) : (
          <span
            className={`min-w-0 flex-1 whitespace-pre-wrap break-all ${
              nodeType === "string"
                ? "text-syntax-string"
                : nodeType === "number"
                  ? "text-warning"
                  : nodeType === "boolean"
                    ? "text-primary"
                    : "text-violet-700 dark:text-violet-400"
            }`}
          >
            {displayedValue}
          </span>
        )}
        {editMode === "tree" && editor && !isRoot ? (
          <JsonTreeActions
            editor={editor}
            label={treeItemLabel}
            onDelete={deleteNode}
            onDuplicate={duplicateNode}
            path={path}
            rootValue={rootValue}
            value={value}
          />
        ) : editMode === "form" ? null : (
          copyButton
        )}
      </div>
    );
  }

  const countLabel = Array.isArray(value)
    ? t("jsonItemCount", { count: entries.length })
    : t("jsonKeyCount", { count: entries.length });

  return (
    <div className={`${JSON_TREE_TYPOGRAPHY} w-full min-w-0 text-foreground`}>
      <div
        aria-expanded={canExpand ? open : undefined}
        aria-label={treeItemLabel}
        aria-selected={onSelect ? isSelected : undefined}
        className={`group flex w-full items-center gap-[7px] rounded-sm pr-1.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${isEditing ? "h-7 min-w-0" : "min-h-7 min-w-0"} ${rowIndent} ${selectedClassName} ${currentSearchClassName} ${dragState?.isDragging ? "bg-accent shadow-sm" : ""}`}
        data-json-search-current={isCurrentSearchMatch || undefined}
        onClick={selectNode}
        onFocus={selectNode}
        onKeyDown={handleKeyDown}
        role="treeitem"
        tabIndex={isRoot ? 0 : -1}
      >
        {dragHandle}
        <button
          aria-expanded={open}
          aria-label={t("jsonToggleNode", { action: open ? "collapse" : "expand", label: isRoot ? "root" : label })}
          className="relative flex size-3.5 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground before:absolute before:-inset-[5px] before:content-[''] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-40"
          disabled={!canExpand}
          onClick={(event) => {
            event.stopPropagation();
            setOpen((current) => !current);
          }}
          type="button"
        >
          {open ? (
            <ChevronDown aria-hidden="true" className="size-3.5" />
          ) : (
            <ChevronRight aria-hidden="true" className="size-3.5" />
          )}
        </button>
        {keyControl}
        <span className={`${JSON_TYPE_BADGE} ${typeBadgeClassName}`}>{nodeType.toUpperCase()}</span>
        {!isEditing ? <span>:</span> : null}
        <span className="text-muted-foreground">{countLabel}</span>
        {editMode === "tree" && editor && !isRoot ? (
          <JsonTreeActions
            editor={editor}
            label={treeItemLabel}
            onDelete={deleteNode}
            onDuplicate={duplicateNode}
            path={path}
            rootValue={rootValue}
            value={value}
          />
        ) : editMode === "form" ? null : (
          copyButton
        )}
      </div>
      {open && (canExpand || (isRoot && (onAddRootProperty || editMode === "tree"))) ? (
        <div className="mt-0.5 flex w-full flex-col gap-0.5" role="group">
          {editMode === "tree" && editor && matchingEntries ? (
            <OrderableList
              ariaLabel={t("jsonItemsIn", { label: treeItemLabel })}
              className="flex w-full min-w-0 flex-col gap-0.5"
              disabled={reorderDisabled}
              getId={([key]) => pathKey([...path, Array.isArray(value) ? Number(key) : key])}
              getLabel={([key]) => (Array.isArray(value) ? `item ${key}` : key)}
              items={matchingEntries}
              onReorder={(orderedEntries) => {
                const reorderedValue = Array.isArray(value)
                  ? orderedEntries.map(([, child]) => child)
                  : Object.fromEntries(orderedEntries);
                editor.onValueChange(updateJsonAtPath(rootValue, path, () => reorderedValue));
              }}
              renderItem={([key, child], state) => {
                const childPath = [...path, Array.isArray(value) ? Number(key) : key] as const;
                return (
                  <JsonTreeNode
                    currentSearchPath={currentSearchPath}
                    depth={depth + 1}
                    defaultOpenDepth={defaultOpenDepth}
                    dragState={state}
                    editMode={editMode}
                    editor={editor}
                    expansion={expansion}
                    isArrayItem={Array.isArray(value)}
                    label={key}
                    onCopy={onCopy}
                    onSelect={onSelect}
                    path={childPath}
                    query={descendantQuery}
                    reorderDisabled={reorderDisabled}
                    rootValue={rootValue}
                    searchMatchPaths={searchMatchPaths}
                    selectedPath={selectedPath}
                    showNodeCopyActions={showNodeCopyActions}
                    value={child}
                    visiblePaths={visiblePaths}
                  />
                );
              }}
            />
          ) : (
            matchingEntries?.map(([key, child]) => {
              const childPath = [...path, Array.isArray(value) ? Number(key) : key] as const;
              return (
                <JsonTreeNode
                  currentSearchPath={currentSearchPath}
                  depth={depth + 1}
                  defaultOpenDepth={defaultOpenDepth}
                  editMode={editMode}
                  editor={editor}
                  expansion={expansion}
                  isArrayItem={Array.isArray(value)}
                  key={pathKey(childPath)}
                  label={key}
                  onCopy={onCopy}
                  onSelect={onSelect}
                  path={childPath}
                  query={descendantQuery}
                  reorderDisabled={reorderDisabled}
                  rootValue={rootValue}
                  searchMatchPaths={searchMatchPaths}
                  selectedPath={selectedPath}
                  showNodeCopyActions={showNodeCopyActions}
                  value={child}
                  visiblePaths={visiblePaths}
                />
              );
            })
          )}
          {isRoot && editMode === "tree" && editor ? (
            <JsonNodeActionPopover
              action="add"
              editor={editor}
              label="root"
              path={path}
              rootValue={rootValue}
              triggerText={Array.isArray(value) ? t("jsonAddRootItem") : t("jsonAddRootProperty")}
              value={value}
            />
          ) : isRoot && onAddRootProperty ? (
            <Button
              size="xs"
              variant="ghost"
              className="h-7 w-fit gap-[7px] pr-1.5 pl-[26px]"
              onClick={onAddRootProperty}
              type="button"
            >
              <Plus aria-hidden="true" className="size-3.5" />
              {t("jsonAddRootProperty")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function JsonResultRenderer({
  artifactValue,
  className = "",
  defaultOpenDepth,
  defaultView = "code",
  downloadName = "smarttools-result.json",
  editor,
  formattedValue,
  header = "visible",
  headerActions,
  headerStart,
  label: labelProp,
  maxVisibleEntries,
  onSearchMatchIndexChange,
  onSearchQueryChange,
  onCopy,
  onSelect,
  onViewChange,
  persistentSearch = true,
  searchMatchIndex: controlledSearchMatchIndex,
  searchQuery: controlledSearchQuery,
  selectedPath,
  value,
  view: controlledView,
  views = ["code", "tree", "form", "read-only"],
}: {
  artifactValue?: string;
  className?: string;
  defaultOpenDepth?: number;
  defaultView?: JsonResultView;
  downloadName?: string;
  editor?: JsonEditorController;
  formattedValue?: string;
  header?: "hidden" | "visible";
  headerActions?: ReactNode;
  headerStart?: ReactNode;
  label?: string;
  maxVisibleEntries?: number;
  onSearchMatchIndexChange?: (index: number) => void;
  onSearchQueryChange?: (query: string) => void;
  onCopy?: (value: string, label: string) => void;
  onSelect?: (selection: JsonTreeSelection) => void;
  onViewChange?: (view: JsonResultView) => void;
  persistentSearch?: boolean;
  searchMatchIndex?: number;
  searchQuery?: string;
  selectedPath?: JsonTreePath;
  value: unknown;
  view?: JsonResultView;
  views?: readonly JsonResultView[];
}) {
  const t = useTranslations("Workbench");
  const label = labelProp ?? t("jsonResult");
  const resultId = useId().replaceAll(":", "");
  const initialCode = formattedValue ?? JSON.stringify(value, null, 2) ?? String(value);
  const [internalView, setInternalView] = useState<JsonResultView>(defaultView);
  const [internalEditor, setInternalEditor] = useState<InternalJsonEditor>(() => ({
    code: initialCode,
    future: [],
    past: [],
    value,
  }));
  const view = controlledView ?? internalView;
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [internalQuery, setInternalQuery] = useState("");
  const [internalSearchMatchIndex, setInternalSearchMatchIndex] = useState(0);
  const query = controlledSearchQuery ?? internalQuery;
  const searchMatchIndex = controlledSearchMatchIndex ?? internalSearchMatchIndex;
  const [expansion, setExpansion] = useState<TreeExpansion>({ version: 0 });
  const [internalSelectedPath, setInternalSelectedPath] = useState<JsonTreePath | undefined>(selectedPath);
  const internalEditorController = useMemo<JsonEditorController>(
    () => ({
      canRedo: internalEditor.future.length > 0,
      canUndo: internalEditor.past.length > 0,
      code: internalEditor.code,
      onRedo: () =>
        setInternalEditor((current) => {
          const next = current.future.at(-1);
          if (!next) return current;
          return {
            ...next,
            future: current.future.slice(0, -1),
            past: [...current.past, { code: current.code, value: current.value }],
          };
        }),
      onUndo: () =>
        setInternalEditor((current) => {
          const previous = current.past.at(-1);
          if (!previous) return current;
          return {
            ...previous,
            future: [...current.future, { code: current.code, value: current.value }],
            past: current.past.slice(0, -1),
          };
        }),
      onValueChange: (nextValue) =>
        setInternalEditor((current) => {
          const code = JSON.stringify(nextValue, null, 2) ?? String(nextValue);
          if (code === current.code) return current;
          return {
            code,
            future: [],
            past: [...current.past, { code: current.code, value: current.value }],
            value: nextValue,
          };
        }),
    }),
    [internalEditor],
  );
  const resolvedEditor = editor ?? internalEditorController;
  const resolvedValue = editor ? value : internalEditor.value;
  const isStructuredView = view !== "code";
  const formatted = editor?.code ?? internalEditor.code;
  const searchTerm = query.trim();
  const normalizedQuery = searchTerm.toLocaleLowerCase();
  const formattedMatches = useMemo(() => {
    if (!searchTerm) return [];
    const pattern = new RegExp(searchTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
    return Array.from(formatted.matchAll(pattern), (match) => ({
      from: match.index,
      to: match.index + match[0].length,
    }));
  }, [formatted, searchTerm]);
  const treeMatches = useMemo(
    () => matchingTreePaths(resolvedValue, normalizedQuery),
    [normalizedQuery, resolvedValue],
  );
  const activeSearchCount = view === "code" ? formattedMatches.length : treeMatches.length;
  const resolvedSearchMatchIndex = activeSearchCount ? Math.min(searchMatchIndex, activeSearchCount - 1) : 0;
  const currentFormattedMatch = formattedMatches[resolvedSearchMatchIndex];
  const currentTreeSearchPath = treeMatches[resolvedSearchMatchIndex];
  const treeMatchPaths = useMemo(() => new Set(treeMatches.map(pathKey)), [treeMatches]);
  const artifact = artifactValue ?? formatted;

  function moveSearchMatch(direction: -1 | 1) {
    if (!activeSearchCount) return;
    updateSearchMatchIndex((resolvedSearchMatchIndex + direction + activeSearchCount) % activeSearchCount);
  }

  useEffect(() => {
    if (editor) return;
    setInternalEditor({ code: initialCode, future: [], past: [], value });
  }, [editor, initialCode, value]);

  const treeView = useMemo(
    () =>
      maxVisibleEntries === undefined
        ? null
        : visibleTreePaths(resolvedValue, normalizedQuery, Math.max(1, Math.floor(maxVisibleEntries))),
    [maxVisibleEntries, normalizedQuery, resolvedValue],
  );
  const resolvedSelectedPath = onSelect ? selectedPath : internalSelectedPath;
  const handleSelect =
    onSelect ??
    (selectedPath !== undefined
      ? (selection: JsonTreeSelection) => setInternalSelectedPath(selection.path)
      : undefined);

  useEffect(() => {
    if (!onSelect && selectedPath !== undefined) setInternalSelectedPath(selectedPath);
  }, [onSelect, resolvedValue, selectedPath]);

  useEffect(() => {
    if (!persistentSearch || !normalizedQuery || view === "code") return;
    const match = document.querySelector(`#${resultId}-${view} [data-json-search-current=true]`);
    match?.scrollIntoView({ block: "nearest" });
  }, [currentTreeSearchPath, normalizedQuery, persistentSearch, resultId, searchMatchIndex, view]);

  async function copyValue(copyValue: string, copyLabel: string) {
    if (onCopy) {
      onCopy(copyValue, copyLabel);
      return;
    }
    await navigator.clipboard.writeText(copyValue);
  }

  function setAll(open: boolean) {
    setExpansion(({ version }) => ({ version: version + 1, open }));
  }

  function updateSearchQuery(nextQuery: string) {
    if (controlledSearchQuery === undefined) setInternalQuery(nextQuery);
    onSearchQueryChange?.(nextQuery);
  }

  function updateSearchMatchIndex(nextIndex: number) {
    if (controlledSearchMatchIndex === undefined) {
      setInternalSearchMatchIndex(nextIndex);
    }
    onSearchMatchIndexChange?.(nextIndex);
  }

  function activateView(nextView: JsonResultView) {
    if (controlledView === undefined) setInternalView(nextView);
    updateSearchMatchIndex(0);
    onViewChange?.(nextView);
    if (!persistentSearch && nextView !== "tree") {
      updateSearchQuery("");
      setSearchOpen(false);
    }
  }

  function downloadValue() {
    const url = URL.createObjectURL(new Blob([artifact], { type: "application/json;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = downloadName;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <TooltipProvider>
      <section
        aria-label={label}
        className={`flex min-h-0 flex-1 flex-col overflow-hidden bg-card ${className}`}
        data-testid="json-result-renderer"
      >
        {header === "visible" ? (
          <WorkspacePanelHeader>
            <div className="flex min-w-0 items-center justify-between gap-2 sm:gap-3">
              <div className={mobileSearchOpen ? "max-[42rem]:hidden" : "shrink-0"}>
                {headerStart ?? (
                  <Select onValueChange={(nextView) => activateView(nextView as JsonResultView)} value={view}>
                    <SelectTrigger
                      aria-label={t("jsonResultView")}
                      className="w-[104px] shrink-0 min-[42rem]:w-[132px]"
                      id={`${resultId}-view-select`}
                      size="xs"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {views.map((nextView) => (
                        <SelectItem key={nextView} value={nextView}>
                          {t(
                            nextView === "read-only"
                              ? "jsonView"
                              : nextView === "code"
                                ? "jsonCode"
                                : nextView === "form"
                                  ? "jsonForm"
                                  : "jsonTree",
                          )}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>

              <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 min-[42rem]:gap-3">
                {persistentSearch ? (
                  <>
                    <div
                      className={`h-8 min-w-0 items-center gap-[7px] rounded-lg border border-border bg-muted px-[9px] focus-within:border-primary ${
                        mobileSearchOpen
                          ? "flex flex-1 min-[42rem]:w-[218px] min-[42rem]:flex-none min-[42rem]:shrink"
                          : "hidden min-[42rem]:flex min-[42rem]:w-[218px] min-[42rem]:shrink"
                      }`}
                      data-testid="json-search-control"
                    >
                      <Search aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                      <Input
                        aria-label={t("jsonSearchJsonResult")}
                        autoFocus={mobileSearchOpen}
                        size="sm"
                        className="h-full min-w-0 flex-1 appearance-none border-0 bg-transparent !p-0 shadow-none focus-visible:ring-0 [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
                        onChange={(event) => {
                          updateSearchQuery(event.target.value);
                          updateSearchMatchIndex(0);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Escape" && mobileSearchOpen) {
                            event.preventDefault();
                            updateSearchQuery("");
                            updateSearchMatchIndex(0);
                            setMobileSearchOpen(false);
                            return;
                          }
                          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                          event.preventDefault();
                          moveSearchMatch(event.shiftKey ? -1 : 1);
                        }}
                        placeholder={t("jsonSearchKeysOrValues")}
                        type="search"
                        value={query}
                      />
                      {normalizedQuery ? (
                        <div className="ml-auto flex shrink-0 items-center gap-1">
                          <Caption aria-live="polite" className="shrink-0 text-foreground">
                            {t("jsonSearchPosition", {
                              index: activeSearchCount ? resolvedSearchMatchIndex + 1 : 0,
                              count: activeSearchCount,
                            })}
                          </Caption>
                          <div className="flex shrink-0 items-center">
                            <JsonTooltip label={t("jsonPreviousMatchShiftEnter")}>
                              <button
                                aria-label={t("jsonPreviousJsonSearchMatch")}
                                className="flex size-6 shrink-0 items-center justify-center p-0 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-40"
                                disabled={activeSearchCount === 0}
                                onClick={() => moveSearchMatch(-1)}
                                type="button"
                              >
                                <ChevronUp aria-hidden="true" className="size-3.5" />
                              </button>
                            </JsonTooltip>
                            <JsonTooltip label={t("jsonNextMatchEnter")}>
                              <button
                                aria-label={t("jsonNextJsonSearchMatch")}
                                className="flex size-6 shrink-0 items-center justify-center p-0 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-40"
                                disabled={activeSearchCount === 0}
                                onClick={() => moveSearchMatch(1)}
                                type="button"
                              >
                                <ChevronDown aria-hidden="true" className="size-3.5" />
                              </button>
                            </JsonTooltip>
                          </div>
                        </div>
                      ) : null}
                      {mobileSearchOpen ? (
                        <button
                          aria-label={t("jsonCloseJsonSearch")}
                          className="ml-auto flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none min-[42rem]:hidden"
                          onClick={() => {
                            updateSearchQuery("");
                            updateSearchMatchIndex(0);
                            setMobileSearchOpen(false);
                          }}
                          type="button"
                        >
                          <X aria-hidden="true" className="size-3.5" />
                        </button>
                      ) : null}
                    </div>
                    {!mobileSearchOpen ? (
                      <JsonTooltip label={t("jsonSearchJsonResult")}>
                        <Button
                          aria-label={t("jsonSearchJsonResult")}
                          className="shrink-0 min-[42rem]:hidden"
                          onClick={() => setMobileSearchOpen(true)}
                          size="icon-xs"
                          type="button"
                          variant="ghost"
                        >
                          <Search aria-hidden="true" className="size-4" />
                        </Button>
                      </JsonTooltip>
                    ) : null}
                  </>
                ) : isStructuredView && searchOpen ? (
                  <div className="relative flex min-w-0 flex-1 items-center gap-1 min-[42rem]:flex-none">
                    <Input
                      aria-label={t("jsonSearchJsonResult")}
                      autoFocus
                      className="h-8 w-[210px] appearance-none max-[42rem]:w-full [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
                      onChange={(event) => updateSearchQuery(event.target.value)}
                      placeholder={t("jsonSearchKeysOrValues")}
                      type="search"
                      value={query}
                    />
                    <Button
                      aria-label={t("jsonCloseJsonSearch")}
                      onClick={() => {
                        updateSearchQuery("");
                        setSearchOpen(false);
                      }}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <X aria-hidden="true" className="size-4" />
                    </Button>
                  </div>
                ) : isStructuredView ? (
                  <JsonTooltip label={t("jsonSearchJsonResult")}>
                    <Button
                      aria-label={t("jsonSearchJsonResult")}
                      className="shrink-0"
                      onClick={() => setSearchOpen(true)}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <Search aria-hidden="true" className="size-4" />
                    </Button>
                  </JsonTooltip>
                ) : null}
                {isStructuredView ? (
                  <ButtonGroup
                    aria-label={t("jsonTreeExpansionControls")}
                    className={mobileSearchOpen ? "shrink-0 max-[42rem]:hidden" : "shrink-0"}
                  >
                    <JsonTooltip label={t("jsonExpandAll")}>
                      <Button
                        aria-label={t("jsonExpandAllJsonNodes")}
                        onClick={() => setAll(true)}
                        size="icon-xs"
                        type="button"
                        variant="outline"
                      >
                        <ChevronsDown aria-hidden="true" />
                      </Button>
                    </JsonTooltip>
                    <JsonTooltip label={t("jsonCollapseAll")}>
                      <Button
                        aria-label={t("jsonCollapseAllJsonNodes")}
                        onClick={() => setAll(false)}
                        size="icon-xs"
                        type="button"
                        variant="outline"
                      >
                        <ChevronsUp aria-hidden="true" />
                      </Button>
                    </JsonTooltip>
                  </ButtonGroup>
                ) : null}
                {isStructuredView && view !== "read-only" ? (
                  <ButtonGroup
                    aria-label={t("jsonEditHistory")}
                    className={mobileSearchOpen ? "shrink-0 max-[42rem]:hidden" : "shrink-0"}
                  >
                    <JsonTooltip label={t("jsonUndo")}>
                      <Button
                        aria-label={t("jsonUndoJsonEdit")}
                        disabled={!resolvedEditor.canUndo}
                        onClick={resolvedEditor.onUndo}
                        size="icon-xs"
                        type="button"
                        variant="outline"
                      >
                        <Undo2 aria-hidden="true" />
                      </Button>
                    </JsonTooltip>
                    <JsonTooltip label={t("jsonRedo")}>
                      <Button
                        aria-label={t("jsonRedoJsonEdit")}
                        disabled={!resolvedEditor.canRedo}
                        onClick={resolvedEditor.onRedo}
                        size="icon-xs"
                        type="button"
                        variant="outline"
                      >
                        <Redo2 aria-hidden="true" />
                      </Button>
                    </JsonTooltip>
                  </ButtonGroup>
                ) : null}
                {mobileSearchOpen ? <div className="contents max-[42rem]:hidden">{headerActions}</div> : headerActions}
                <JsonTooltip label={t("jsonCopyJsonResult")}>
                  <ToolActionButton
                    action="copy"
                    iconOnly
                    aria-label={t("jsonCopyJsonResult")}
                    className={`shrink-0 text-muted-foreground ${mobileSearchOpen ? "max-[42rem]:hidden" : ""}`}
                    onClick={() => void copyValue(artifact, t("jsonResult"))}
                    type="button"
                  />
                </JsonTooltip>
                <JsonTooltip label={t("jsonDownloadJsonResult")}>
                  <ToolActionButton
                    action="download"
                    iconOnly
                    aria-label={t("jsonDownloadJsonResult")}
                    className={`shrink-0 text-muted-foreground ${mobileSearchOpen ? "max-[42rem]:hidden" : ""}`}
                    onClick={downloadValue}
                    type="button"
                  />
                </JsonTooltip>
              </div>
            </div>
          </WorkspacePanelHeader>
        ) : null}

        {isStructuredView ? (
          <div
            aria-label={headerStart || header === "hidden" ? label : undefined}
            aria-labelledby={headerStart || header === "hidden" ? undefined : `${resultId}-view-select`}
            className="flex min-h-0 flex-1 flex-col"
            id={`${resultId}-${view}`}
            role="tabpanel"
          >
            <ScrollArea className="min-h-0 flex-1" viewportClassName="[&>div]:!block">
              <div className="p-1.5 pb-4">
                {normalizedQuery && !nodeMatches("root", resolvedValue, normalizedQuery) ? (
                  <Muted className="p-4 text-center text-muted-foreground" role="status">
                    {t("jsonNoKeysOrValuesMatch", { query })}
                  </Muted>
                ) : (
                  <div
                    aria-label={
                      view === "read-only"
                        ? t("jsonReadOnlyValues")
                        : view === "form"
                          ? t("jsonValueEditor")
                          : t("jsonTreeEditor")
                    }
                    className="w-full min-w-0"
                    role="tree"
                  >
                    <JsonTreeNode
                      currentSearchPath={persistentSearch ? currentTreeSearchPath : undefined}
                      defaultOpenDepth={defaultOpenDepth}
                      editMode={view === "tree" || view === "form" ? view : undefined}
                      editor={view === "read-only" ? undefined : resolvedEditor}
                      expansion={expansion}
                      label="root"
                      onCopy={copyValue}
                      onSelect={handleSelect}
                      query={normalizedQuery}
                      reorderDisabled={Boolean(normalizedQuery || treeView?.truncated)}
                      rootValue={resolvedValue}
                      searchMatchPaths={persistentSearch ? treeMatchPaths : undefined}
                      selectedPath={resolvedSelectedPath}
                      showNodeCopyActions={view === "read-only"}
                      value={resolvedValue}
                      visiblePaths={treeView?.paths}
                    />
                    {treeView?.truncated ? (
                      <Muted className="px-2 py-3 text-muted-foreground" role="status">
                        {t("jsonVisibleNodes", { count: treeView.limit })}
                      </Muted>
                    ) : null}
                  </div>
                )}
              </div>
              <ScrollBar orientation="horizontal" />
            </ScrollArea>
          </div>
        ) : view === "code" ? (
          <div
            className="min-h-0 flex-1 bg-muted/20"
            aria-label={headerStart ? t("jsonResult") : undefined}
            aria-labelledby={headerStart ? undefined : `${resultId}-view-select`}
            id={`${resultId}-${view}`}
            role="tabpanel"
          >
            <CodeEditor
              activeMatch={persistentSearch ? currentFormattedMatch : undefined}
              aria-label={t("jsonResultCode")}
              className="h-full min-h-0"
              language="json"
              readOnly
              searchQuery={persistentSearch ? searchTerm : undefined}
              showLineNumbers={false}
              value={formatted}
            />
          </div>
        ) : null}
      </section>
    </TooltipProvider>
  );
}
