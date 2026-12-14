"use client";

import { useId } from "react";

import { ToolWorkspace, type WorkspaceProps } from "@/components/ToolWorkspace";
import { FieldLabel, Select } from "@/components/ui/index.tsx";

import { isCodeTarget, type CodeTarget } from "./generators";

const TARGET_OPTIONS: readonly { readonly value: CodeTarget; readonly label: string }[] = [
  { value: "python-requests", label: "Python (requests)" },
  { value: "go-http", label: "Go (net/http)" },
  { value: "php-curl", label: "PHP (cURL)" },
  { value: "node-fetch", label: "Node.js (fetch)" },
  { value: "rust-reqwest", label: "Rust (reqwest)" },
];

export default function CurlToCodeWorkspace(props: WorkspaceProps) {
  const targetId = useId();
  const rawTarget = typeof props.settings.target === "string" ? props.settings.target : "python-requests";
  const target: CodeTarget = isCodeTarget(rawTarget) ? rawTarget : "python-requests";
  const { target: _target, ...remainingFields } = props.spec.settings.fields;

  return (
    <ToolWorkspace
      {...props}
      spec={{
        ...props.spec,
        settings: { ...props.spec.settings, fields: remainingFields },
      }}
      resultHeaderActions={
        <>
          <FieldLabel className="sr-only" htmlFor={targetId}>
            Target language
          </FieldLabel>
          <Select
            className="w-44"
            disabled={props.disabled}
            id={targetId}
            onChange={(event) => props.onSettingChange("target", event.currentTarget.value)}
            size="xs"
            value={target}
          >
            {TARGET_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </>
      }
    />
  );
}
