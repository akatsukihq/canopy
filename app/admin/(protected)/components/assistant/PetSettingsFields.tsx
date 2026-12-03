"use client";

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
import { RotateCcw } from "lucide-react";
import {
  useAdminCompanionSettings,
  type CompanionAnimationLevel,
  type CompanionCorner,
  type CompanionDisplaySetting,
  type CompanionPetSize,
} from "./AdminCompanionSettingsContext";

const DISPLAY_MODE_ITEMS: readonly { value: CompanionDisplaySetting; label: string }[] = [
  { value: "pet", label: "Pet" },
  { value: "mini", label: "Mini bar" },
  { value: "hidden", label: "Hidden" },
];

const PET_SIZE_ITEMS: readonly { value: CompanionPetSize; label: string }[] = [
  { value: "sm", label: "Compact" },
  { value: "md", label: "Standard" },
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

function SettingRow({ title, description, control }: { title: string; description: string; control: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <div className="min-w-0 space-y-0.5">
        <Strong className="block text-sm font-medium text-foreground">{title}</Strong>
        <Caption className="block text-muted-foreground">{description}</Caption>
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

export function PetSettingsFields({ compact = false }: { compact?: boolean }) {
  const { settings, updateSettings, resetSettings, requestResetPositions } = useAdminCompanionSettings();

  return (
    <div className={compact ? "space-y-3" : "space-y-4"}>
      <div className="space-y-3">
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <Strong className="text-sm font-medium text-foreground">Display mode</Strong>
            <Caption className="text-muted-foreground">
              {settings.displayMode === "hidden"
                ? "Restore anytime from the top bar or shortcut"
                : settings.displayMode === "mini"
                  ? "Compact floating action bar"
                  : "Interactive floating mascot"}
            </Caption>
          </div>
          <SegmentedControl
            aria-label="Pet display mode"
            value={settings.displayMode}
            onValueChange={(value) => updateSettings({ displayMode: value as CompanionDisplaySetting })}
            items={DISPLAY_MODE_ITEMS.map((item) => ({ value: item.value, label: item.label }))}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Strong className="block text-sm font-medium text-foreground">Pet size</Strong>
            <SegmentedControl
              aria-label="Pet size"
              value={settings.petSize}
              onValueChange={(value) => updateSettings({ petSize: value as CompanionPetSize })}
              items={PET_SIZE_ITEMS.map((item) => ({ value: item.value, label: item.label }))}
            />
          </div>

          <div className="space-y-1.5">
            <Strong className="block text-sm font-medium text-foreground">Animations</Strong>
            <SegmentedControl
              aria-label="Pet animations"
              value={settings.animations}
              onValueChange={(value) => updateSettings({ animations: value as CompanionAnimationLevel })}
              items={ANIMATION_ITEMS.map((item) => ({ value: item.value, label: item.label }))}
            />
          </div>
        </div>
      </div>

      <Separator />

      <div className="divide-y divide-border/60">
        <SettingRow
          title="Eye tracking"
          description="Follow your pointer while resting on the page."
          control={
            <Switch
              aria-label="Eye tracking"
              checked={settings.eyeTracking}
              disabled={settings.animations === "off"}
              onCheckedChange={(checked) => updateSettings({ eyeTracking: checked })}
            />
          }
        />

        <SettingRow
          title="Click-to-pet reaction"
          description="Play a playful bounce and blush when clicked."
          control={
            <Switch
              aria-label="Click-to-pet reaction"
              checked={settings.petReaction}
              disabled={settings.animations === "off"}
              onCheckedChange={(checked) => updateSettings({ petReaction: checked })}
            />
          }
        />

        <SettingRow
          title="Auto-show status pill"
          description="Pop up completion previews and approval cards automatically."
          control={
            <Switch
              aria-label="Auto-show status pill"
              checked={settings.autoShowStatus}
              onCheckedChange={(checked) => updateSettings({ autoShowStatus: checked })}
            />
          }
        />

        <SettingRow
          title="Keyboard shortcut"
          description="Toggle the assistant with Alt+Space or Cmd+."
          control={
            <Switch
              aria-label="Keyboard shortcut"
              checked={settings.keyboardShortcut}
              onCheckedChange={(checked) => updateSettings({ keyboardShortcut: checked })}
            />
          }
        />

        <SettingRow
          title="Default corner"
          description="Where the pet anchors initially and after a position reset."
          control={
            <Select
              value={settings.defaultCorner}
              onValueChange={(value) => updateSettings({ defaultCorner: value as CompanionCorner })}
            >
              <SelectTrigger aria-label="Default corner" className="w-[152px]">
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
          }
        />
      </div>

      <Separator />

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <Button type="button" variant="outline" size="sm" onClick={requestResetPositions}>
          <RotateCcw className="size-3.5" aria-hidden="true" />
          Reset pet &amp; window position
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={resetSettings}>
          Reset defaults
        </Button>
      </div>
    </div>
  );
}
