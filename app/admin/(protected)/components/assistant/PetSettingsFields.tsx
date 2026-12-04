"use client";

import { useCallback, useRef, type KeyboardEvent, type ReactNode } from "react";
import {
  Button,
  Caption,
  SegmentedControl,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Strong,
  Switch,
} from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import { RotateCcw } from "lucide-react";
import {
  useAdminCompanionSettings,
  type CompanionAnimationLevel,
  type CompanionCorner,
  type CompanionDisplaySetting,
  type CompanionMascot,
  type CompanionPetSize,
} from "./AdminCompanionSettingsContext";
import { CanopyPetAvatar, MASCOT_CATALOG } from "./CanopyPetAvatar";

const DISPLAY_MODE_ITEMS: readonly { value: CompanionDisplaySetting; label: string }[] = [
  { value: "pet", label: "Pet" },
  { value: "mini", label: "Mini" },
  { value: "hidden", label: "Hidden" },
];

const PET_SIZE_ITEMS: readonly { value: CompanionPetSize; label: string }[] = [
  { value: "sm", label: "Small" },
  { value: "md", label: "Medium" },
  { value: "lg", label: "Large" },
];

const ANIMATION_ITEMS: readonly { value: CompanionAnimationLevel; label: string }[] = [
  { value: "lively", label: "Lively" },
  { value: "subtle", label: "Subtle" },
  { value: "off", label: "Off" },
];

const CORNER_OPTIONS: readonly { value: CompanionCorner; label: string }[] = [
  { value: "bottom-right", label: "Bottom right" },
  { value: "bottom-left", label: "Bottom left" },
  { value: "top-right", label: "Top right" },
  { value: "top-left", label: "Top left" },
];

const MOTION_HINTS: Record<CompanionAnimationLevel, string> = {
  lively: "Idle antics, napping, typing gaze, and pet reactions.",
  subtle: "Gentle breathing and typing gaze without idle antics.",
  off: "Static companion with animations turned off.",
};

function FieldBlock({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Strong className="block text-sm font-medium text-foreground">{label}</Strong>
      {children}
      {hint ? <Caption className="block text-muted-foreground">{hint}</Caption> : null}
    </div>
  );
}

function ToggleTile({
  label,
  hint,
  checked,
  onCheckedChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-muted/25 px-3 py-2.5">
      <div className="min-w-0 space-y-0.5">
        <Strong className="block text-sm font-medium text-foreground">{label}</Strong>
        <Caption className="block text-muted-foreground">{hint}</Caption>
      </div>
      <Switch aria-label={label} checked={checked} onCheckedChange={onCheckedChange} className="shrink-0" />
    </div>
  );
}

export function PetSettingsFields({ compact = false }: { compact?: boolean }) {
  const { settings, updateSettings, resetSettings, requestResetPositions } = useAdminCompanionSettings();
  const isPetMode = settings.displayMode === "pet";
  const selectedIndex = MASCOT_CATALOG.findIndex((item) => item.id === settings.mascot);
  const focusableIndex = selectedIndex >= 0 ? selectedIndex : 0;
  const selectedMascot = selectedIndex >= 0 ? MASCOT_CATALOG[selectedIndex] : undefined;
  const mascotRadioRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleMascotKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
      let delta = 0;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        delta = 1;
      } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        delta = -1;
      } else {
        return;
      }
      event.preventDefault();
      const count = MASCOT_CATALOG.length;
      const nextIndex = (currentIndex + delta + count) % count;
      const nextMascot = MASCOT_CATALOG[nextIndex];
      if (!nextMascot) return;
      updateSettings({ mascot: nextMascot.id as CompanionMascot });
      mascotRadioRefs.current[nextIndex]?.focus();
    },
    [updateSettings],
  );

  return (
    <div className={compact ? "space-y-3" : "space-y-4"}>
      <div className="space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <Strong className="text-sm font-medium text-foreground">Mascot</Strong>
          <Caption className="text-muted-foreground">{selectedMascot?.subtitle ?? "Cobalt bot"}</Caption>
        </div>
        <div role="radiogroup" aria-label="Pet mascot" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {MASCOT_CATALOG.map((item, index) => {
            const selected = settings.mascot === item.id;
            return (
              <button
                key={item.id}
                ref={(node) => {
                  mascotRadioRefs.current[index] = node;
                }}
                type="button"
                role="radio"
                aria-checked={selected}
                tabIndex={index === focusableIndex ? 0 : -1}
                onClick={() => updateSettings({ mascot: item.id as CompanionMascot })}
                onKeyDown={(event) => handleMascotKeyDown(event, index)}
                className={cn(
                  "flex flex-col items-center gap-1.5 rounded-lg border px-2 py-2.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  selected
                    ? "border-primary bg-primary/5 text-foreground shadow-xs"
                    : "border-border bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                <CanopyPetAvatar mascot={item.id} mood="idle" mode="pet" size="sm" animationLevel="off" />
                <div className="space-y-0.5">
                  <span className="block text-xs font-semibold leading-none text-foreground">{item.name}</span>
                  {!compact && (
                    <span className="block text-[11px] leading-none text-muted-foreground">{item.subtitle}</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <Separator />

      <div className="grid gap-3.5 sm:grid-cols-2">
        <FieldBlock
          label="Display"
          hint={
            settings.displayMode === "hidden"
              ? "Restore anytime from the top bar or shortcut."
              : settings.displayMode === "mini"
                ? "Floating action bar without the mascot."
                : "Floating mascot with hover controls."
          }
        >
          <SegmentedControl
            size="field"
            aria-label="Pet display mode"
            value={settings.displayMode}
            onValueChange={(value) => updateSettings({ displayMode: value as CompanionDisplaySetting })}
            items={DISPLAY_MODE_ITEMS.map((item) => ({ value: item.value, label: item.label }))}
          />
        </FieldBlock>

        <FieldBlock label="Size" hint={isPetMode ? "Scale of the floating mascot." : "Available in Pet display mode."}>
          <SegmentedControl
            size="field"
            aria-label="Pet size"
            value={settings.petSize}
            onValueChange={(value) => updateSettings({ petSize: value as CompanionPetSize })}
            items={PET_SIZE_ITEMS.map((item) => ({
              value: item.value,
              label: item.label,
              disabled: !isPetMode,
            }))}
          />
        </FieldBlock>

        <FieldBlock label="Motion" hint={MOTION_HINTS[settings.animations]}>
          <SegmentedControl
            size="field"
            aria-label="Pet motion"
            value={settings.animations}
            onValueChange={(value) => updateSettings({ animations: value as CompanionAnimationLevel })}
            items={ANIMATION_ITEMS.map((item) => ({ value: item.value, label: item.label }))}
          />
        </FieldBlock>

        <FieldBlock label="Default corner" hint="Anchor corner initially and after a position reset.">
          <Select
            value={settings.defaultCorner}
            onValueChange={(value) => updateSettings({ defaultCorner: value as CompanionCorner })}
          >
            <SelectTrigger aria-label="Default corner" className="h-[45px] w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CORNER_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldBlock>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2">
        <ToggleTile
          label="Auto-show status"
          hint="Pop up approvals and completed replies."
          checked={settings.autoShowStatus}
          onCheckedChange={(checked) => updateSettings({ autoShowStatus: checked })}
        />

        <ToggleTile
          label="Keyboard shortcut"
          hint="Toggle quick chat with Alt+Space or Cmd+."
          checked={settings.keyboardShortcut}
          onCheckedChange={(checked) => updateSettings({ keyboardShortcut: checked })}
        />
      </div>

      <Separator />

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={requestResetPositions}>
          <RotateCcw className="size-3.5" aria-hidden="true" />
          Reset position
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={resetSettings}>
          Reset defaults
        </Button>
      </div>
    </div>
  );
}
