"use client";

import { useEffect, useId, useState } from "react";
import { CopyButton } from "@/components/ResultView";
import { SplitStack, Stack } from "@/components/Stacks";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  AlertBanner,
  Badge,
  Button,
  Caption,
  Checkbox,
  CheckboxControl,
  CodeBlock,
  Field,
  H3,
  InlineCode,
  Input,
  Muted,
  SectionHeading,
  StatusBadge,
  Strong,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
} from "@/components/ui/index.tsx";
import {
  CHMOD_PRESETS,
  DEFAULT_CHMOD_OCTAL,
  describeRole,
  describeSpecialBits,
  formatOctal,
  formatSymbolic,
  formatSymbolicClause,
  getSecurityNotice,
  parseChmodMode,
  roleToDigit,
  type ChmodBits,
  type RoleBits,
  type SpecialBits,
} from "./mode";

const DEFAULT_BITS = parseChmodMode(DEFAULT_CHMOD_OCTAL)!;

type RoleKey = "owner" | "group" | "public";
type PermKey = keyof RoleBits;

const ROLE_ROWS: readonly { readonly key: RoleKey; readonly label: string; readonly code: string }[] = [
  { key: "owner", label: "Owner", code: "u" },
  { key: "group", label: "Group", code: "g" },
  { key: "public", label: "Public", code: "o" },
];

const PERM_COLS: readonly { readonly key: PermKey; readonly label: string; readonly weight: number }[] = [
  { key: "read", label: "Read", weight: 4 },
  { key: "write", label: "Write", weight: 2 },
  { key: "execute", label: "Execute", weight: 1 },
];

export default function ChmodCalculatorWorkspace(props: WorkspaceProps) {
  const id = useId();
  const rawInput = props.input.text.trim();
  const parsedFromInput = parseChmodMode(rawInput || DEFAULT_CHMOD_OCTAL);
  const [lastValidBits, setLastValidBits] = useState<ChmodBits>(parsedFromInput ?? DEFAULT_BITS);
  const bits = parsedFromInput ?? lastValidBits;

  const [octalDraft, setOctalDraft] = useState(() => formatOctal(bits));
  const [symbolicDraft, setSymbolicDraft] = useState(() => formatSymbolic(bits, true));
  const [octalError, setOctalError] = useState<string | undefined>(undefined);
  const [symbolicError, setSymbolicError] = useState<string | undefined>(undefined);
  const [targetPath, setTargetPath] = useState("");

  useEffect(() => {
    const parsed = parseChmodMode(rawInput || DEFAULT_CHMOD_OCTAL);
    if (parsed) {
      setLastValidBits(parsed);
      setOctalDraft(formatOctal(parsed));
      setSymbolicDraft(formatSymbolic(parsed, true));
      setOctalError(undefined);
      setSymbolicError(undefined);
    }
  }, [rawInput]);

  function applyBits(next: ChmodBits) {
    const nextOctal = formatOctal(next);
    setLastValidBits(next);
    setOctalDraft(nextOctal);
    setSymbolicDraft(formatSymbolic(next, true));
    setOctalError(undefined);
    setSymbolicError(undefined);
    props.onInputChange({ ...props.input, text: nextOctal });
  }

  function toggleRolePerm(role: RoleKey, perm: PermKey, checked: boolean) {
    applyBits({
      ...bits,
      [role]: { ...bits[role], [perm]: checked },
    });
  }

  function toggleSpecial(key: keyof SpecialBits, checked: boolean) {
    applyBits({
      ...bits,
      special: { ...bits.special, [key]: checked },
    });
  }

  function handleOctalChange(value: string) {
    setOctalDraft(value);
    const trimmed = value.trim();
    if (!trimmed) {
      setOctalError(undefined);
      props.onInputChange({ ...props.input, text: "" });
      return;
    }
    if (!/^[0-7]{3,4}$/.test(trimmed)) {
      setOctalError("Use 3 or 4 octal digits (0–7), e.g. 755 or 4755.");
      return;
    }
    const parsed = parseChmodMode(trimmed);
    if (parsed) {
      setLastValidBits(parsed);
      setSymbolicDraft(formatSymbolic(parsed, true));
      setOctalError(undefined);
      setSymbolicError(undefined);
      props.onInputChange({ ...props.input, text: trimmed });
    }
  }

  function handleSymbolicChange(value: string) {
    setSymbolicDraft(value);
    const trimmed = value.trim();
    if (!trimmed) {
      setSymbolicError(undefined);
      props.onInputChange({ ...props.input, text: "" });
      return;
    }
    const parsed = parseChmodMode(trimmed);
    if (!parsed) {
      setSymbolicError("Use 9 or 10 symbolic characters, e.g. rwxr-xr-x or -rwxr-xr-x.");
      return;
    }
    setLastValidBits(parsed);
    setOctalDraft(formatOctal(parsed));
    setOctalError(undefined);
    setSymbolicError(undefined);
    props.onInputChange({ ...props.input, text: formatOctal(parsed) });
  }

  const activeOctal = formatOctal(bits);
  const fourDigitOctal = formatOctal(bits, true);
  const symbolicNine = formatSymbolic(bits, false);
  const symbolicTen = formatSymbolic(bits, true);
  const symbolicClause = formatSymbolicClause(bits);
  const security = getSecurityNotice(bits);
  const specialNotes = describeSpecialBits(bits.special);

  const fileTarget = targetPath.trim() || "<path>";
  const dirTarget = targetPath.trim() || "<dir>";
  const commands = [
    { label: "File / path", command: `chmod ${activeOctal} ${fileTarget}` },
    { label: "Recursive directory", command: `chmod -R ${activeOctal} ${dirTarget}` },
    { label: "Symbolic form", command: `chmod ${symbolicClause} ${fileTarget}` },
  ];

  return (
    <SplitStack className="h-full" defaultSize={54} minSize={35}>
      <div className="h-full overflow-y-auto bg-card p-5">
        <Stack gap="lg">
          <section aria-label="Direct permission inputs" className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field
              description="3-digit (755) or 4-digit (0644, 4755)"
              error={octalError}
              htmlFor={`${id}-octal`}
              label="Octal mode"
            >
              <Input
                autoCapitalize="off"
                autoComplete="off"
                disabled={props.disabled}
                maxLength={4}
                onChange={(event) => handleOctalChange(event.target.value)}
                placeholder="755"
                spellCheck={false}
                value={octalDraft}
                variant="expression"
              />
            </Field>

            <Field
              description="9-char (rwxr-xr-x) or 10-char (-rwxr-xr-x)"
              error={symbolicError}
              htmlFor={`${id}-symbolic`}
              label="Symbolic mode"
            >
              <Input
                autoCapitalize="off"
                autoComplete="off"
                disabled={props.disabled}
                maxLength={10}
                onChange={(event) => handleSymbolicChange(event.target.value)}
                placeholder="-rwxr-xr-x"
                spellCheck={false}
                value={symbolicDraft}
                variant="expression"
              />
            </Field>
          </section>

          <section aria-label="Quick presets" className="space-y-2.5">
            <SectionHeading title="Quick presets" />
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {CHMOD_PRESETS.map((preset) => {
                const isSelected = activeOctal === preset.octal;
                const parsedPreset = parseChmodMode(preset.octal);
                const symbolic = parsedPreset ? formatSymbolic(parsedPreset, false) : "";
                return (
                  <button
                    aria-pressed={isSelected}
                    className={`group flex flex-col items-start gap-1 rounded-xl border px-3 py-2.5 text-left transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 ${
                      isSelected
                        ? "border-primary/35 bg-accent"
                        : "border-border bg-card hover:border-primary/35 hover:bg-accent/50"
                    }`}
                    disabled={props.disabled}
                    key={preset.octal}
                    onClick={() => {
                      if (parsedPreset) applyBits(parsedPreset);
                    }}
                    type="button"
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span
                        className={`font-mono text-sm font-semibold tabular-nums ${
                          isSelected ? "text-primary" : "text-foreground"
                        }`}
                      >
                        {preset.octal}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">{symbolic}</span>
                    </div>
                    <span className="truncate text-xs font-medium text-muted-foreground group-hover:text-foreground">
                      {preset.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section aria-label="Permission matrix" className="space-y-2.5">
            <SectionHeading title="Permission matrix" />
            <div className="overflow-x-auto rounded-xl border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Role</TableHead>
                    {PERM_COLS.map((col) => (
                      <TableHead className="text-center" key={col.key}>
                        {col.label} ({col.weight})
                      </TableHead>
                    ))}
                    <TableHead className="text-right">Octal</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ROLE_ROWS.map((row) => (
                    <TableRow key={row.key}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Strong>{row.label}</Strong>
                          <Badge variant="secondary">{row.code}</Badge>
                        </div>
                      </TableCell>
                      {PERM_COLS.map((col) => {
                        const checked = bits[row.key][col.key];
                        const checkboxId = `${id}-${row.key}-${col.key}`;
                        return (
                          <TableCell className="text-center" key={col.key}>
                            <div className="inline-flex items-center justify-center">
                              <CheckboxControl
                                aria-label={`${row.label} ${col.label}`}
                                checked={checked}
                                disabled={props.disabled}
                                id={checkboxId}
                                onCheckedChange={(value) => toggleRolePerm(row.key, col.key, value === true)}
                              />
                            </div>
                          </TableCell>
                        );
                      })}
                      <TableCell className="text-right font-mono font-semibold">{roleToDigit(bits[row.key])}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </section>

          <section aria-label="Special permission bits" className="space-y-2.5">
            <SectionHeading title="Special bits" />
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-muted/30 p-4 sm:grid-cols-3">
              <Checkbox
                checked={bits.special.setuid}
                description="Run executable as file owner (s/S)"
                disabled={props.disabled}
                id={`${id}-setuid`}
                label="Setuid (4)"
                onCheckedChange={(value) => toggleSpecial("setuid", value === true)}
              />
              <Checkbox
                checked={bits.special.setgid}
                description="Run as group or inherit dir group (s/S)"
                disabled={props.disabled}
                id={`${id}-setgid`}
                label="Setgid (2)"
                onCheckedChange={(value) => toggleSpecial("setgid", value === true)}
              />
              <Checkbox
                checked={bits.special.sticky}
                description="Only owner can delete files in dir (t/T)"
                disabled={props.disabled}
                id={`${id}-sticky`}
                label="Sticky bit (1)"
                onCheckedChange={(value) => toggleSpecial("sticky", value === true)}
              />
            </div>
          </section>
        </Stack>
      </div>

      <div className="h-full overflow-y-auto border-t border-border bg-background p-5 lg:border-t-0 lg:border-l">
        <Stack gap="lg">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
            <div className="space-y-1">
              <Caption className="text-muted-foreground">Active Permission</Caption>
              <div className="flex flex-wrap items-baseline gap-3">
                <H3 className="font-mono text-2xl">{activeOctal}</H3>
                <InlineCode className="text-sm">{symbolicTen}</InlineCode>
                {activeOctal !== fourDigitOctal ? (
                  <Muted className="font-mono text-xs">({fourDigitOctal})</Muted>
                ) : null}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <CopyButton content={activeOctal} label="Copy octal" />
              <CopyButton content={symbolicTen} label="Copy symbolic" />
            </div>
          </div>

          <AlertBanner
            action={
              <StatusBadge variant={security.level === "ok" ? "success" : "warning"}>
                {security.level === "ok" ? "Standard" : "Caution"}
              </StatusBadge>
            }
            title={security.label}
            variant={security.level === "ok" ? "success" : "warning"}
          >
            {security.detail}
          </AlertBanner>

          <section aria-label="Ready-to-copy chmod commands" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SectionHeading className="mb-0" title="Ready-to-copy commands" />
              <div className="w-full sm:w-52">
                <Input
                  aria-label="Optional target path"
                  disabled={props.disabled}
                  onChange={(event) => setTargetPath(event.target.value)}
                  placeholder="Optional path (e.g. deploy.sh)"
                  size="sm"
                  value={targetPath}
                />
              </div>
            </div>

            <div className="space-y-2.5">
              {commands.map((item) => (
                <div
                  className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-3.5 py-2.5"
                  key={item.label}
                >
                  <div className="min-w-0 space-y-0.5">
                    <Caption className="text-muted-foreground">{item.label}</Caption>
                    <CodeBlock className="truncate bg-transparent p-0 text-sm">{item.command}</CodeBlock>
                  </div>
                  <CopyButton content={item.command} iconOnly label={`Copy ${item.label} command`} />
                </div>
              ))}
            </div>
          </section>

          <section aria-label="Plain-English explanation" className="space-y-2.5">
            <SectionHeading title="What each role can do" />
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
              {ROLE_ROWS.map((row, index) => {
                const slice = symbolicNine.slice(index * 3, index * 3 + 3);
                return (
                  <div className="flex items-start justify-between gap-4 px-4 py-3" key={row.key}>
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <Strong>{row.label}</Strong>
                        <InlineCode>{slice}</InlineCode>
                      </div>
                      <Text className="text-muted-foreground">{describeRole(bits[row.key])}</Text>
                    </div>
                    <Badge className="shrink-0 font-mono" variant="secondary">
                      {roleToDigit(bits[row.key])}
                    </Badge>
                  </div>
                );
              })}
            </div>
            {specialNotes.length > 0 ? (
              <div className="space-y-1.5 rounded-xl border border-border bg-card p-4">
                <Strong>Special bits enabled</Strong>
                {specialNotes.map((note) => (
                  <Muted key={note}>{note}</Muted>
                ))}
              </div>
            ) : null}
          </section>
        </Stack>
      </div>
    </SplitStack>
  );
}
