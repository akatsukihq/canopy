"use client";

import { useTranslations } from "next-intl";
import { Check, Eye, EyeOff, Lock, ShieldCheck } from "lucide-react";
import { useId, useState } from "react";

import { PdfFileWorkspace } from "@/components/PdfFileWorkspace";
import type { WorkspaceProps } from "@/components/ToolWorkspace";
import {
  Button,
  Caption,
  FieldDescription,
  FieldLabel,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/index.tsx";
import { ToolError } from "@/lib/tool-framework/run";
import { parseSettings } from "@/lib/tool-framework/settings";
import { evaluatePasswordStrength, validate, type ProtectPdfSettings } from "./hooks";

const STRENGTH_BAR_TONES = {
  weak: "bg-destructive",
  fair: "bg-warning",
  good: "bg-primary",
  strong: "bg-success",
} as const;

const STRENGTH_TEXT_TONES = {
  weak: "text-destructive",
  fair: "text-warning",
  good: "text-primary",
  strong: "text-success",
} as const;

function PasswordField({
  id,
  label,
  help,
  placeholder,
  value,
  disabled,
  invalid,
  onChange,
  onSubmit,
  showLabel,
  hideLabel,
  trailingFeedback,
}: {
  id: string;
  label: string;
  help?: string;
  placeholder?: string;
  value: string;
  disabled?: boolean;
  invalid?: boolean;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  showLabel: string;
  hideLabel: string;
  trailingFeedback?: React.ReactNode;
}) {
  const [revealed, setRevealed] = useState(false);

  return (
    <div className="grid gap-1.5">
      <FieldLabel className="text-muted-foreground" htmlFor={id}>
        {label}
      </FieldLabel>
      <div className="relative">
        <Input
          aria-describedby={help ? `${id}-help` : undefined}
          aria-invalid={invalid || undefined}
          autoComplete="new-password"
          className="pr-10"
          disabled={disabled}
          id={id}
          onChange={(event) => onChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && onSubmit) {
              event.preventDefault();
              onSubmit();
            }
          }}
          placeholder={placeholder}
          type={revealed ? "text" : "password"}
          value={value}
        />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label={revealed ? hideLabel : showLabel}
              aria-pressed={revealed}
              className="absolute top-1/2 right-1 -translate-y-1/2"
              disabled={disabled}
              onClick={() => setRevealed((prev) => !prev)}
              size="icon-xs"
              type="button"
              variant="ghost"
            >
              {revealed ? (
                <EyeOff aria-hidden="true" className="size-3.5" />
              ) : (
                <Eye aria-hidden="true" className="size-3.5" />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{revealed ? hideLabel : showLabel}</TooltipContent>
        </Tooltip>
      </div>
      {trailingFeedback}
      {help ? (
        <FieldDescription className="text-muted-foreground" id={`${id}-help`}>
          {help}
        </FieldDescription>
      ) : null}
    </div>
  );
}

export default function ProtectPdfWorkspace(props: WorkspaceProps) {
  const t = useTranslations("Tool.runtime");
  const idPrefix = useId();
  const settings = parseSettings(props.spec.settings, props.settings) as ProtectPdfSettings;
  const strength = evaluatePasswordStrength(settings.userPassword);
  const hasUserPassword = settings.userPassword.length > 0;
  const confirmTyped = settings.confirmPassword.length > 0;
  const passwordsMatch = hasUserPassword && settings.userPassword === settings.confirmPassword;
  const passwordMismatch = hasUserPassword && confirmTyped && !passwordsMatch;

  const trySubmit = () => {
    if (!props.primaryAction || props.primaryAction.disabled || props.primaryAction.running) return;
    props.primaryAction.onRun();
  };

  return (
    <PdfFileWorkspace
      {...props}
      definitionKey="protect-pdf"
      optionsTitle={t("workspace.options")}
      getPlan={(values, pageCount) => {
        const parsed = parseSettings(props.spec.settings, values) as ProtectPdfSettings;
        const issue = validate(parsed, []);
        if (issue) {
          throw typeof issue === "string"
            ? new Error(issue)
            : new ToolError("invalid-settings", issue.message, undefined, { messageRef: issue.messageRef });
        }
        const bitsLabel = parsed.encryptionLevel === "128" ? "AES-128" : "AES-256";
        const summaryParts: string[] = [];
        if (parsed.userPassword) {
          summaryParts.push(t("workspace.summaryOpenPassword"));
        } else {
          summaryParts.push(t("workspace.summaryRestrictionsOnly"));
        }
        if (parsed.restrictPermissions) {
          if (parsed.printPermission === "none") summaryParts.push(t("workspace.summaryNoPrint"));
          else if (parsed.printPermission === "low") summaryParts.push(t("workspace.summaryLowPrint"));
          if (parsed.modifyPermission === "none") summaryParts.push(t("workspace.summaryNoModify"));
          if (!parsed.allowExtract) summaryParts.push(t("workspace.summaryNoCopy"));
        }
        return {
          title: t("workspace.pagesProtected", { count: pageCount, encryption: bitsLabel }),
          detail: summaryParts.join(" · "),
        };
      }}
      renderOptions={() => (
        <TooltipProvider>
          <div className="grid gap-4">
            <PasswordField
              disabled={props.disabled}
              help={
                settings.restrictPermissions ? t("workspace.userPasswordOptionalHelp") : t("workspace.userPasswordHelp")
              }
              hideLabel={t("workspace.hidePassword")}
              id={`${idPrefix}-user-password`}
              label={
                settings.restrictPermissions
                  ? t("workspace.userPasswordOptionalLabel")
                  : t("workspace.userPasswordLabel")
              }
              onChange={(value) => props.onSettingChange("userPassword", value)}
              onSubmit={trySubmit}
              placeholder={t("workspace.userPasswordPlaceholder")}
              showLabel={t("workspace.showPassword")}
              value={settings.userPassword}
              trailingFeedback={
                strength ? (
                  <div className="grid gap-1 pt-0.5" aria-live="polite">
                    <div className="grid grid-cols-4 gap-1" aria-hidden="true">
                      {[1, 2, 3, 4].map((segment) => (
                        <span
                          className={`h-1 rounded-full transition-colors ${
                            segment <= strength.score ? STRENGTH_BAR_TONES[strength.level] : "bg-muted"
                          }`}
                          key={segment}
                        />
                      ))}
                    </div>
                    <Caption className={STRENGTH_TEXT_TONES[strength.level]}>
                      {t(`workspace.strength.${strength.level}`)}
                    </Caption>
                  </div>
                ) : null
              }
            />

            {hasUserPassword ? (
              <PasswordField
                disabled={props.disabled}
                hideLabel={t("workspace.hidePassword")}
                id={`${idPrefix}-confirm-password`}
                invalid={passwordMismatch}
                label={t("workspace.confirmPasswordLabel")}
                onChange={(value) => props.onSettingChange("confirmPassword", value)}
                onSubmit={trySubmit}
                placeholder={t("workspace.confirmPasswordPlaceholder")}
                showLabel={t("workspace.showPassword")}
                value={settings.confirmPassword}
                trailingFeedback={
                  passwordMismatch ? (
                    <Caption className="text-destructive" role="alert">
                      {t("readiness.passwordMismatch")}
                    </Caption>
                  ) : passwordsMatch ? (
                    <Caption className="inline-flex items-center gap-1 text-success">
                      <Check aria-hidden="true" className="size-3.5" />
                      {t("workspace.passwordsMatch")}
                    </Caption>
                  ) : null
                }
              />
            ) : null}

            <div className="grid gap-1.5">
              <FieldLabel className="text-muted-foreground" htmlFor={`${idPrefix}-encryption`}>
                {t("workspace.encryptionLabel")}
              </FieldLabel>
              <Select
                disabled={props.disabled}
                onValueChange={(value) => props.onSettingChange("encryptionLevel", value)}
                value={settings.encryptionLevel}
              >
                <SelectTrigger className="w-full" id={`${idPrefix}-encryption`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="256">{t("workspace.encryption256")}</SelectItem>
                  <SelectItem value="128">{t("workspace.encryption128")}</SelectItem>
                </SelectContent>
              </Select>
              <FieldDescription className="text-muted-foreground">{t("workspace.encryptionHelp")}</FieldDescription>
            </div>

            <Separator />

            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <FieldLabel className="text-foreground" htmlFor={`${idPrefix}-restrict`}>
                  {t("workspace.restrictPermissionsLabel")}
                </FieldLabel>
                <FieldDescription className="mt-0.5 text-muted-foreground" id={`${idPrefix}-restrict-help`}>
                  {t("workspace.restrictPermissionsHelp")}
                </FieldDescription>
              </div>
              <Switch
                aria-describedby={`${idPrefix}-restrict-help`}
                checked={settings.restrictPermissions}
                className="shrink-0"
                disabled={props.disabled}
                id={`${idPrefix}-restrict`}
                onCheckedChange={(checked) => props.onSettingChange("restrictPermissions", checked)}
              />
            </div>

            {settings.restrictPermissions ? (
              <div className="grid gap-4 pl-0.5">
                <PasswordField
                  disabled={props.disabled}
                  help={
                    hasUserPassword
                      ? t("workspace.ownerPasswordOptionalHelp")
                      : t("workspace.ownerPasswordRequiredHelp")
                  }
                  hideLabel={t("workspace.hidePassword")}
                  id={`${idPrefix}-owner-password`}
                  label={t("workspace.ownerPasswordLabel")}
                  onChange={(value) => props.onSettingChange("ownerPassword", value)}
                  onSubmit={trySubmit}
                  placeholder={t("workspace.ownerPasswordPlaceholder")}
                  showLabel={t("workspace.showPassword")}
                  value={settings.ownerPassword}
                />

                <div className="grid gap-1.5">
                  <FieldLabel className="text-muted-foreground" htmlFor={`${idPrefix}-print`}>
                    {t("workspace.printPermissionLabel")}
                  </FieldLabel>
                  <Select
                    disabled={props.disabled}
                    onValueChange={(value) => props.onSettingChange("printPermission", value)}
                    value={settings.printPermission}
                  >
                    <SelectTrigger className="w-full" id={`${idPrefix}-print`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="full">{t("workspace.printFull")}</SelectItem>
                      <SelectItem value="low">{t("workspace.printLow")}</SelectItem>
                      <SelectItem value="none">{t("workspace.printNone")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid gap-1.5">
                  <FieldLabel className="text-muted-foreground" htmlFor={`${idPrefix}-modify`}>
                    {t("workspace.modifyPermissionLabel")}
                  </FieldLabel>
                  <Select
                    disabled={props.disabled}
                    onValueChange={(value) => props.onSettingChange("modifyPermission", value)}
                    value={settings.modifyPermission}
                  >
                    <SelectTrigger className="w-full" id={`${idPrefix}-modify`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">{t("workspace.modifyAll")}</SelectItem>
                      <SelectItem value="annotate">{t("workspace.modifyAnnotate")}</SelectItem>
                      <SelectItem value="form">{t("workspace.modifyForm")}</SelectItem>
                      <SelectItem value="assembly">{t("workspace.modifyAssembly")}</SelectItem>
                      <SelectItem value="none">{t("workspace.modifyNone")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <FieldLabel className="text-foreground" htmlFor={`${idPrefix}-extract`}>
                      {t("workspace.allowExtractLabel")}
                    </FieldLabel>
                    <FieldDescription className="mt-0.5 text-muted-foreground">
                      {t("workspace.allowExtractHelp")}
                    </FieldDescription>
                  </div>
                  <Switch
                    checked={settings.allowExtract}
                    className="shrink-0"
                    disabled={props.disabled}
                    id={`${idPrefix}-extract`}
                    onCheckedChange={(checked) => props.onSettingChange("allowExtract", checked)}
                  />
                </div>

                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <FieldLabel className="text-foreground" htmlFor={`${idPrefix}-accessibility`}>
                      {t("workspace.allowAccessibilityLabel")}
                    </FieldLabel>
                    <FieldDescription className="mt-0.5 text-muted-foreground">
                      {t("workspace.allowAccessibilityHelp")}
                    </FieldDescription>
                  </div>
                  <Switch
                    checked={settings.allowAccessibility}
                    className="shrink-0"
                    disabled={props.disabled}
                    id={`${idPrefix}-accessibility`}
                    onCheckedChange={(checked) => props.onSettingChange("allowAccessibility", checked)}
                  />
                </div>
              </div>
            ) : null}

            <div className="flex items-start gap-2 pt-1 text-muted-foreground">
              {settings.userPassword ? (
                <Lock aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" />
              ) : (
                <ShieldCheck aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" />
              )}
              <Caption className="text-muted-foreground">{t("workspace.localPrivacyNote")}</Caption>
            </div>
          </div>
        </TooltipProvider>
      )}
    />
  );
}
