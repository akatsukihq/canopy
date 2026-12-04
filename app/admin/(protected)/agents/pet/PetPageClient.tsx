"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import Link from "next/link";
import { useReducedMotion } from "motion/react";
import {
  Button,
  Caption,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  SegmentedControl,
  StatusBadge,
} from "@/components/ui/index.tsx";
import { appHref } from "@/lib/routing/subdomains.ts";
import { useAdminCompanionSettings } from "@/app/admin/(protected)/components/assistant/AdminCompanionSettingsContext";
import {
  CanopyPetAvatar,
  MASCOT_CATALOG,
  measureInputCaretGazeX,
  type AmbientIdleState,
  type CompanionMood,
  type CompanionPetReaction,
} from "@/app/admin/(protected)/components/assistant/CanopyPetAvatar";
import { PetSettingsFields } from "@/app/admin/(protected)/components/assistant/PetSettingsFields";
import { Bot, Sparkles } from "lucide-react";

const PREVIEW_MOODS: readonly { value: CompanionMood; label: string }[] = [
  { value: "idle", label: "Idle" },
  { value: "composing", label: "Type" },
  { value: "thinking", label: "Work" },
  { value: "approval", label: "Alert" },
  { value: "done", label: "Done" },
];

const IDLE_PREVIEW_ACTIONS: readonly { value: AmbientIdleState; label: string; durationMs: number }[] = [
  { value: "lookAround", label: "Look", durationMs: 2300 },
  { value: "hop", label: "Hop", durationMs: 1150 },
  { value: "wave", label: "Wave", durationMs: 1700 },
  { value: "stretch", label: "Stretch", durationMs: 2100 },
  { value: "groove", label: "Groove", durationMs: 2200 },
  { value: "sleepy", label: "Nap", durationMs: 4200 },
];

const POWERUP_PREVIEW_ACTIONS: Record<
  "spark" | "minato" | "goku" | "pain",
  readonly { reaction: Extract<CompanionPetReaction, "petted" | "excited">; label: string; durationMs: number }[]
> = {
  spark: [
    { reaction: "petted", label: "Visor Scan", durationMs: 2200 },
    { reaction: "excited", label: "Star Overdrive", durationMs: 2600 },
  ],
  minato: [
    { reaction: "petted", label: "Flying Raijin", durationMs: 2200 },
    { reaction: "excited", label: "Raijin Rasengan", durationMs: 2600 },
  ],
  goku: [
    { reaction: "petted", label: "Super Saiyan", durationMs: 2200 },
    { reaction: "excited", label: "SSB Kamehameha", durationMs: 2600 },
  ],
  pain: [
    { reaction: "petted", label: "Shinra Tensei", durationMs: 2200 },
    { reaction: "excited", label: "Chibaku Tensei", durationMs: 2600 },
  ],
};

const PET_SCALE: Record<"sm" | "md" | "lg", number> = {
  sm: 0.85,
  md: 1,
  lg: 1.15,
};

export function PetPageClient({ adminAgent }: { adminAgent: { id: string; name: string; key: string } | null }) {
  const { settings, restoreCompanion } = useAdminCompanionSettings();
  const prefersReducedMotion = useReducedMotion() ?? false;
  const [previewMood, setPreviewMood] = useState<CompanionMood>("idle");
  const [hovered, setHovered] = useState(false);
  const [reaction, setReaction] = useState<CompanionPetReaction>("none");
  const [charging, setCharging] = useState(false);
  const [forcedIdle, setForcedIdle] = useState<AmbientIdleState | null>(null);
  const [sampleInput, setSampleInput] = useState("");
  const [typingGazeX, setTypingGazeX] = useState(-0.9);

  const sampleInputRef = useRef<HTMLInputElement>(null);
  const reactionTimerRef = useRef<number | null>(null);
  const chargeTimerRef = useRef<number | null>(null);
  const didChargeReleaseRef = useRef(false);
  const chargingRef = useRef(false);
  const idleDemoTimerRef = useRef<number | null>(null);
  const lastClickAtRef = useRef(0);
  const gazeRafRef = useRef<number | null>(null);
  const pendingGazeInputRef = useRef<HTMLInputElement | null>(null);

  const clearReactionTimer = useCallback(() => {
    if (reactionTimerRef.current !== null) {
      window.clearTimeout(reactionTimerRef.current);
      reactionTimerRef.current = null;
    }
  }, []);

  const clearChargeTimer = useCallback(() => {
    if (chargeTimerRef.current !== null) {
      window.clearTimeout(chargeTimerRef.current);
      chargeTimerRef.current = null;
    }
  }, []);

  const clearIdleDemoTimer = useCallback(() => {
    if (idleDemoTimerRef.current !== null) {
      window.clearTimeout(idleDemoTimerRef.current);
      idleDemoTimerRef.current = null;
    }
  }, []);

  const clearGazeRaf = useCallback(() => {
    if (gazeRafRef.current !== null) {
      window.cancelAnimationFrame(gazeRafRef.current);
      gazeRafRef.current = null;
    }
    pendingGazeInputRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      clearReactionTimer();
      clearChargeTimer();
      clearIdleDemoTimer();
      clearGazeRaf();
    };
  }, [clearReactionTimer, clearChargeTimer, clearIdleDemoTimer, clearGazeRaf]);

  useEffect(() => {
    if (!prefersReducedMotion) return;
    clearChargeTimer();
    clearIdleDemoTimer();
    clearReactionTimer();
    chargingRef.current = false;
    didChargeReleaseRef.current = false;
    setCharging(false);
    setForcedIdle(null);
    setReaction("none");
  }, [prefersReducedMotion, clearChargeTimer, clearIdleDemoTimer, clearReactionTimer]);

  const syncSampleGaze = useCallback((input: HTMLInputElement | null) => {
    if (!input) return;
    pendingGazeInputRef.current = input;
    if (gazeRafRef.current !== null) return;
    gazeRafRef.current = window.requestAnimationFrame(() => {
      gazeRafRef.current = null;
      const target = pendingGazeInputRef.current;
      pendingGazeInputRef.current = null;
      if (!target) return;
      setTypingGazeX(measureInputCaretGazeX(target, 0));
    });
  }, []);

  useEffect(() => {
    if (previewMood === "composing") {
      const input = sampleInputRef.current;
      input?.focus();
      syncSampleGaze(input);
      return;
    }
    clearGazeRaf();
  }, [previewMood, syncSampleGaze, clearGazeRaf]);

  const handlePreviewPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) return;
      if (settings.animations !== "lively" || prefersReducedMotion) return;
      clearChargeTimer();
      didChargeReleaseRef.current = false;
      chargeTimerRef.current = window.setTimeout(() => {
        chargeTimerRef.current = null;
        chargingRef.current = true;
        setCharging(true);
      }, 340);
    },
    [settings.animations, prefersReducedMotion, clearChargeTimer],
  );

  const handlePreviewPointerCancel = useCallback(() => {
    clearChargeTimer();
    didChargeReleaseRef.current = false;
    if (chargingRef.current) {
      chargingRef.current = false;
      setCharging(false);
    }
  }, [clearChargeTimer]);

  const handlePreviewPointerUp = useCallback(() => {
    clearChargeTimer();
    if (chargingRef.current) {
      chargingRef.current = false;
      setCharging(false);
      if (prefersReducedMotion || settings.animations !== "lively") return;
      didChargeReleaseRef.current = true;
      clearIdleDemoTimer();
      setForcedIdle(null);
      clearReactionTimer();
      setPreviewMood("idle");
      setReaction("excited");
      reactionTimerRef.current = window.setTimeout(() => {
        reactionTimerRef.current = null;
        setReaction("none");
      }, 2400);
    }
  }, [prefersReducedMotion, settings.animations, clearChargeTimer, clearIdleDemoTimer, clearReactionTimer]);

  const handleTestClick = useCallback(() => {
    if (settings.animations !== "lively" || prefersReducedMotion) return;
    if (didChargeReleaseRef.current) {
      didChargeReleaseRef.current = false;
      return;
    }
    clearIdleDemoTimer();
    setForcedIdle(null);
    clearReactionTimer();

    const now = Date.now();
    const isCombo = now - lastClickAtRef.current <= 1400;
    lastClickAtRef.current = now;
    const nextReaction: CompanionPetReaction = isCombo ? "excited" : "petted";
    setReaction(nextReaction);
    reactionTimerRef.current = window.setTimeout(
      () => {
        reactionTimerRef.current = null;
        setReaction("none");
      },
      isCombo ? 2100 : 1500,
    );
  }, [settings.animations, prefersReducedMotion, clearIdleDemoTimer, clearReactionTimer]);

  const handleTriggerIdleDemo = useCallback(
    (action: (typeof IDLE_PREVIEW_ACTIONS)[number]) => {
      if (settings.animations !== "lively" || prefersReducedMotion) return;
      clearReactionTimer();
      setReaction("none");
      clearIdleDemoTimer();
      setPreviewMood("idle");
      setForcedIdle(action.value);
      idleDemoTimerRef.current = window.setTimeout(() => {
        idleDemoTimerRef.current = null;
        setForcedIdle(null);
      }, action.durationMs);
    },
    [settings.animations, prefersReducedMotion, clearReactionTimer, clearIdleDemoTimer],
  );

  const handleTriggerPowerup = useCallback(
    (nextReaction: Extract<CompanionPetReaction, "petted" | "excited">, durationMs: number) => {
      if (settings.animations !== "lively" || prefersReducedMotion) return;
      clearIdleDemoTimer();
      setForcedIdle(null);
      clearReactionTimer();
      setPreviewMood("idle");
      setReaction(nextReaction);
      reactionTimerRef.current = window.setTimeout(() => {
        reactionTimerRef.current = null;
        setReaction("none");
      }, durationMs);
    },
    [settings.animations, prefersReducedMotion, clearIdleDemoTimer, clearReactionTimer],
  );

  const scale = PET_SCALE[settings.petSize];
  const canDemoIdle = settings.displayMode !== "mini" && settings.animations === "lively" && !prefersReducedMotion;
  const mascotName = MASCOT_CATALOG.find((item) => item.id === settings.mascot)?.name ?? "Spark";
  const powerupActions = POWERUP_PREVIEW_ACTIONS[settings.mascot];
  const activePowerupLabel = charging
    ? "Charging..."
    : powerupActions.find((item) => item.reaction === reaction)?.label;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4">
      <div className="grid w-full items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(380px,440px)]">
        <Card className="min-w-0">
          <CardHeader className="pb-3">
            <CardTitle>Preferences</CardTitle>
            <CardDescription>Saves automatically in this browser and updates the floating pet live.</CardDescription>
          </CardHeader>
          <CardContent>
            <PetSettingsFields />
          </CardContent>
        </Card>

        <div className="min-w-0 space-y-4">
          <Card className="min-w-0">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle>Live preview</CardTitle>
                <StatusBadge variant={settings.displayMode === "hidden" ? "neutral" : "success"}>
                  {settings.displayMode === "hidden" ? "Hidden" : settings.displayMode === "mini" ? "Mini" : "Active"}
                </StatusBadge>
              </div>
              <CardDescription>
                {settings.mascot === "minato"
                  ? "Click for Flying Raijin, hold or rapid-click for Rasengan. Teleports autonomously when idle."
                  : settings.mascot === "goku"
                    ? "Click for Super Saiyan, hold or rapid-click for SSB Kamehameha. Cruises on Nimbus when idle."
                    : settings.mascot === "pain"
                      ? "Click for Shinra Tensei, hold or rapid-click for Chibaku Tensei. Levitates autonomously when idle."
                      : "Click for Visor Scan, hold or rapid-click for Star Overdrive. Patrols autonomously when idle."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex min-h-[144px] flex-col items-center justify-center rounded-xl border border-border bg-muted/40 p-5">
                <button
                  type="button"
                  aria-label="Test pet reaction"
                  onMouseEnter={() => setHovered(true)}
                  onMouseLeave={() => {
                    setHovered(false);
                    handlePreviewPointerCancel();
                  }}
                  onPointerDown={handlePreviewPointerDown}
                  onPointerUp={handlePreviewPointerUp}
                  onPointerCancel={handlePreviewPointerCancel}
                  onClick={handleTestClick}
                  style={{ transform: `scale(${scale})` }}
                  className="inline-flex cursor-pointer items-center justify-center rounded-2xl border-0 bg-transparent p-2 outline-none transition-transform focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <CanopyPetAvatar
                    mascot={settings.mascot}
                    mood={previewMood}
                    mode={settings.displayMode === "mini" ? "mini" : "pet"}
                    size="md"
                    hovered={hovered && !forcedIdle}
                    charging={charging}
                    reaction={reaction}
                    forcedIdleState={forcedIdle}
                    typingActive={previewMood === "composing" && sampleInput.trim().length > 0}
                    typingGazeX={typingGazeX}
                    animationLevel={settings.animations}
                  />
                </button>
                <Caption className="mt-1.5 text-muted-foreground">
                  {activePowerupLabel
                    ? `${mascotName} · ${activePowerupLabel}`
                    : forcedIdle === "sleepy"
                      ? `${mascotName} · Napping`
                      : forcedIdle
                        ? `${mascotName} · ${IDLE_PREVIEW_ACTIONS.find((a) => a.value === forcedIdle)?.label ?? forcedIdle}`
                        : `${mascotName} · ${settings.petSize.toUpperCase()} · ${settings.animations}`}
                </Caption>
              </div>

              <SegmentedControl
                size="field"
                aria-label="Preview mood"
                value={previewMood}
                onValueChange={(value) => {
                  clearIdleDemoTimer();
                  setForcedIdle(null);
                  setPreviewMood(value as CompanionMood);
                }}
                items={PREVIEW_MOODS.map((item) => ({ value: item.value, label: item.label }))}
              />

              {previewMood === "composing" && (
                <div className="space-y-1">
                  <Input
                    ref={sampleInputRef}
                    value={sampleInput}
                    onChange={(event) => {
                      setSampleInput(event.target.value);
                      syncSampleGaze(event.currentTarget);
                    }}
                    onSelect={(event) => syncSampleGaze(event.currentTarget)}
                    onKeyUp={(event) => syncSampleGaze(event.currentTarget)}
                    onClick={(event) => syncSampleGaze(event.currentTarget)}
                    placeholder="Type here to watch eyes follow…"
                    className="h-8 text-xs"
                  />
                </div>
              )}

              {prefersReducedMotion && (
                <Caption className="block rounded-lg border border-border/70 bg-muted/35 px-2.5 py-2 text-muted-foreground">
                  Reduced motion is active in your system settings. Idle motion and powerup previews are disabled.
                </Caption>
              )}

              {previewMood === "idle" && canDemoIdle && (
                <div className="space-y-2.5 pt-0.5">
                  {powerupActions && (
                    <div className="space-y-1.5">
                      <Caption className="block text-muted-foreground">Try a powerup</Caption>
                      <div className="flex flex-wrap gap-1.5">
                        {powerupActions.map((powerup) => (
                          <Button
                            key={powerup.label}
                            type="button"
                            size="xs"
                            variant={reaction === powerup.reaction ? "default" : "outline"}
                            onClick={() => handleTriggerPowerup(powerup.reaction, powerup.durationMs)}
                            className="rounded-full"
                          >
                            {powerup.label}
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Caption className="block text-muted-foreground">Try an idle motion</Caption>
                    <div className="flex flex-wrap gap-1.5">
                      {IDLE_PREVIEW_ACTIONS.map((action) => (
                        <Button
                          key={action.value}
                          type="button"
                          size="xs"
                          variant={forcedIdle === action.value ? "default" : "outline"}
                          onClick={() => handleTriggerIdleDemo(action)}
                          className="rounded-full"
                        >
                          {action.label}
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {settings.displayMode === "hidden" && (
                <Button type="button" size="sm" className="w-full" onClick={restoreCompanion}>
                  <Sparkles className="size-4" aria-hidden="true" />
                  Show companion again
                </Button>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex items-center justify-between gap-3 py-3.5">
              {adminAgent ? (
                <>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Bot className="size-4 shrink-0 text-primary" aria-hidden="true" />
                      <span className="truncate text-sm font-medium text-foreground">{adminAgent.name}</span>
                    </div>
                    <Caption className="block truncate text-muted-foreground">Admin assistant agent</Caption>
                  </div>
                  <Button asChild size="sm" variant="outline">
                    <Link href={appHref(`/admin/agents/${adminAgent.id}`)}>Configure</Link>
                  </Button>
                </>
              ) : (
                <>
                  <Caption className="text-muted-foreground">No admin assistant agent assigned.</Caption>
                  <Button asChild size="sm" variant="outline">
                    <Link href={appHref("/admin/agents/new")}>Create</Link>
                  </Button>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
