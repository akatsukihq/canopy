"use client";

import { Check, ChevronDown, X } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { cn } from "../lib/utils.ts";
import { Button } from "./button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./dropdown-menu.tsx";
import { Caption } from "./typography.tsx";

export interface ChipOption {
  value: string;
  label: string;
  description?: ReactNode;
}

/** Pick several options from a fixed list: chosen ones show as removable chips, and the menu stays open to toggle multiple items. */
export function ChipMultiSelect({
  options,
  value,
  onChange,
  disabled = false,
  placeholder = "Add…",
  emptyText = "Nothing selected yet.",
  allSelectedText = "All added",
  "aria-label": label,
  className,
}: {
  options: readonly ChipOption[];
  value: readonly string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
  placeholder?: string;
  emptyText?: string;
  allSelectedText?: string;
  "aria-label": string;
  className?: string;
}) {
  const field = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState({ width: 0, offset: 0 });
  // The list should line up with the whole field, not the small inline trigger.
  const measure = (open: boolean) => {
    if (!open || !field.current || !trigger.current) return;
    const box = field.current.getBoundingClientRect();
    setMenu({ width: box.width, offset: box.left - trigger.current.getBoundingClientRect().left });
  };
  const labels = new Map(options.map((option) => [option.value, option.label]));
  const selectedSet = new Set(value);
  const remaining = options.length - options.filter((option) => selectedSet.has(option.value)).length;

  const toggle = (optionValue: string) => {
    if (selectedSet.has(optionValue)) {
      onChange(value.filter((entry) => entry !== optionValue));
    } else {
      onChange([...value, optionValue]);
    }
  };

  return (
    <div
      ref={field}
      className={cn(
        "flex min-h-9 flex-wrap items-center gap-1.5 rounded-lg border border-input bg-card px-2 py-1 transition-[border-color,box-shadow] focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20",
        disabled && "bg-muted opacity-60",
        className,
      )}
    >
      <ul aria-label={`Selected: ${label}`} className="contents">
        {value.map((id) => {
          const name = labels.get(id) ?? id;
          return (
            <li key={id}>
              <Caption className="inline-flex min-h-6 max-w-full items-center gap-0.5 rounded-full bg-accent pr-0.5 pl-2.5 text-xs text-primary">
                <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
                <Button
                  aria-label={`Remove ${name}`}
                  className="size-5 rounded-full text-muted-foreground hover:text-foreground"
                  disabled={disabled}
                  onClick={() => onChange(value.filter((entry) => entry !== id))}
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
      {options.length ? (
        <DropdownMenu onOpenChange={measure}>
          <DropdownMenuTrigger asChild disabled={disabled}>
            <button
              aria-label={label}
              className="group/chip-trigger flex h-6 min-w-28 flex-1 items-center justify-between gap-2 rounded-sm px-1 text-left text-[13px] text-muted-foreground outline-none hover:text-foreground disabled:pointer-events-none"
              disabled={disabled}
              ref={trigger}
              type="button"
            >
              <span className="min-w-0 truncate">{remaining > 0 ? placeholder : allSelectedText}</span>
              <ChevronDown
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/chip-trigger:rotate-180 group-data-[state=open]/chip-trigger:text-primary"
              />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            alignOffset={menu.offset}
            className="max-h-72 max-w-none"
            size="sm"
            style={{ width: menu.width || undefined }}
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
                {allSelectedText}. Uncheck an item above to remove it.
              </Caption>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : value.length === 0 ? (
        <Caption className="px-1 text-muted-foreground">{emptyText}</Caption>
      ) : null}
    </div>
  );
}
