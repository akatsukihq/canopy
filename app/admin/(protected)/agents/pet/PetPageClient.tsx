"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Button,
  Caption,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  SegmentedControl,
  StatusBadge,
} from "@/components/ui/index.tsx";
import { appHref } from "@/lib/routing/subdomains.ts";
import { useAdminCompanionSettings } from "@/app/admin/(protected)/components/assistant/AdminCompanionSettingsContext";
import { CanopyPetAvatar, type CompanionMood } from "@/app/admin/(protected)/components/assistant/CanopyPetAvatar";
import { PetSettingsFields } from "@/app/admin/(protected)/components/assistant/PetSettingsFields";
import { Bot, Sparkles } from "lucide-react";

const PREVIEW_MOODS: readonly { value: CompanionMood; label: string }[] = [
  { value: "idle", label: "Idle" },
  { value: "thinking", label: "Working" },
  { value: "approval", label: "Approval" },
  { value: "done", label: "Done" },
];

const PET_SCALE: Record<"sm" | "md" | "lg", number> = {
  sm: 0.85,
  md: 1,
  lg: 1.15,
};

export function PetPageClient({ adminAgent }: { adminAgent: { id: string; name: string; key: string } | null }) {
  const { settings, restoreCompanion } = useAdminCompanionSettings();
  const [previewMood, setPreviewMood] = useState<CompanionMood>("idle");
  const [petted, setPetted] = useState(false);

  const scale = PET_SCALE[settings.petSize];

  return (
    <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto overscroll-contain pb-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Card>
        <CardHeader>
          <CardTitle>Appearance &amp; behavior</CardTitle>
          <CardDescription>
            Preferences save automatically to this browser and sync live with the floating companion.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PetSettingsFields />
        </CardContent>
      </Card>

      <div className="space-y-5">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Live preview</CardTitle>
              <StatusBadge variant={settings.displayMode === "hidden" ? "neutral" : "success"}>
                {settings.displayMode === "hidden"
                  ? "Hidden"
                  : settings.displayMode === "mini"
                    ? "Mini bar"
                    : "Pet active"}
              </StatusBadge>
            </div>
            <CardDescription>Click the mascot to test its reaction across moods.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex min-h-[156px] flex-col items-center justify-center rounded-xl border border-border bg-muted/40 p-6">
              <button
                type="button"
                aria-label="Test pet reaction"
                onClick={() => {
                  if (!settings.petReaction || settings.animations === "off") return;
                  setPetted(true);
                  window.setTimeout(() => setPetted(false), 1100);
                }}
                style={{ transform: `scale(${scale})` }}
                className="inline-flex cursor-pointer items-center justify-center rounded-2xl border-0 bg-transparent p-2 outline-none transition-transform focus-visible:ring-2 focus-visible:ring-ring"
              >
                <CanopyPetAvatar
                  mood={previewMood}
                  mode={settings.displayMode === "mini" ? "mini" : "pet"}
                  size="md"
                  petted={petted}
                  animationLevel={settings.animations}
                />
              </button>
              <Caption className="mt-2 text-muted-foreground">
                Size: {settings.petSize.toUpperCase()} · Motion: {settings.animations}
              </Caption>
            </div>

            <SegmentedControl
              aria-label="Preview mood"
              value={previewMood}
              onValueChange={(value) => setPreviewMood(value as CompanionMood)}
              items={PREVIEW_MOODS.map((item) => ({ value: item.value, label: item.label }))}
            />

            {settings.displayMode === "hidden" && (
              <Button type="button" size="sm" className="w-full" onClick={restoreCompanion}>
                <Sparkles className="size-4" aria-hidden="true" />
                Show companion again
              </Button>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Backed by admin agent</CardTitle>
            <CardDescription>
              The floating pet runs the default agent assigned to the Admin assistant section.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex items-center justify-between gap-3">
            {adminAgent ? (
              <>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Bot className="size-4 shrink-0 text-primary" aria-hidden="true" />
                    <span className="truncate font-medium text-foreground">{adminAgent.name}</span>
                  </div>
                  <Caption className="block truncate text-muted-foreground">Key: {adminAgent.key}</Caption>
                </div>
                <Button asChild size="sm" variant="outline">
                  <Link href={appHref(`/admin/agents/${adminAgent.id}`)}>Configure agent</Link>
                </Button>
              </>
            ) : (
              <div className="flex w-full items-center justify-between gap-3">
                <Caption className="text-muted-foreground">
                  No agent is currently assigned to the Admin assistant section.
                </Caption>
                <Button asChild size="sm" variant="outline">
                  <Link href={appHref("/admin/agents/new")}>Create agent</Link>
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
