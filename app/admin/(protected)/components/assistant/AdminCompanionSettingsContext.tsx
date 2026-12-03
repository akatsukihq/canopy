"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

export const COMPANION_DISPLAY_SETTINGS = ["pet", "mini", "hidden"] as const;
export type CompanionDisplaySetting = (typeof COMPANION_DISPLAY_SETTINGS)[number];

export const COMPANION_PET_SIZES = ["sm", "md", "lg"] as const;
export type CompanionPetSize = (typeof COMPANION_PET_SIZES)[number];

export const COMPANION_ANIMATION_LEVELS = ["lively", "subtle", "off"] as const;
export type CompanionAnimationLevel = (typeof COMPANION_ANIMATION_LEVELS)[number];

export const COMPANION_CORNERS = ["bottom-right", "bottom-left", "top-right", "top-left"] as const;
export type CompanionCorner = (typeof COMPANION_CORNERS)[number];

export type CompanionSettings = {
  displayMode: CompanionDisplaySetting;
  petSize: CompanionPetSize;
  eyeTracking: boolean;
  animations: CompanionAnimationLevel;
  petReaction: boolean;
  autoShowStatus: boolean;
  keyboardShortcut: boolean;
  defaultCorner: CompanionCorner;
};

export const COMPANION_SETTINGS_STORAGE_KEY = "smarttools.admin.companion.settings";
const LEGACY_MODE_STORAGE_KEY = "smarttools.admin.companion.mode";

export const DEFAULT_COMPANION_SETTINGS: CompanionSettings = {
  displayMode: "pet",
  petSize: "md",
  eyeTracking: true,
  animations: "lively",
  petReaction: true,
  autoShowStatus: true,
  keyboardShortcut: true,
  defaultCorner: "bottom-right",
};

function oneOf<const T extends readonly string[]>(value: unknown, allowed: T, fallback: T[number]): T[number] {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T[number]) : fallback;
}

export function parseCompanionSettings(raw: unknown, legacyMode?: string | null): CompanionSettings {
  const baseMode: CompanionDisplaySetting = legacyMode === "mini" ? "mini" : DEFAULT_COMPANION_SETTINGS.displayMode;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_COMPANION_SETTINGS, displayMode: baseMode };
  }
  const data = raw as Record<string, unknown>;
  return {
    displayMode: oneOf(data.displayMode, COMPANION_DISPLAY_SETTINGS, baseMode),
    petSize: oneOf(data.petSize, COMPANION_PET_SIZES, DEFAULT_COMPANION_SETTINGS.petSize),
    eyeTracking: typeof data.eyeTracking === "boolean" ? data.eyeTracking : DEFAULT_COMPANION_SETTINGS.eyeTracking,
    animations: oneOf(data.animations, COMPANION_ANIMATION_LEVELS, DEFAULT_COMPANION_SETTINGS.animations),
    petReaction: typeof data.petReaction === "boolean" ? data.petReaction : DEFAULT_COMPANION_SETTINGS.petReaction,
    autoShowStatus:
      typeof data.autoShowStatus === "boolean" ? data.autoShowStatus : DEFAULT_COMPANION_SETTINGS.autoShowStatus,
    keyboardShortcut:
      typeof data.keyboardShortcut === "boolean" ? data.keyboardShortcut : DEFAULT_COMPANION_SETTINGS.keyboardShortcut,
    defaultCorner: oneOf(data.defaultCorner, COMPANION_CORNERS, DEFAULT_COMPANION_SETTINGS.defaultCorner),
  };
}

export type AdminCompanionSettingsContextValue = {
  settings: CompanionSettings;
  settingsHydrated: boolean;
  updateSettings: (patch: Partial<CompanionSettings>) => void;
  resetSettings: () => void;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  restoreCompanion: () => void;
  resetPositionsNonce: number;
  requestResetPositions: () => void;
};

const AdminCompanionSettingsContext = createContext<AdminCompanionSettingsContextValue | null>(null);

export function AdminCompanionSettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<CompanionSettings>(DEFAULT_COMPANION_SETTINGS);
  const [settingsHydrated, setSettingsHydrated] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [resetPositionsNonce, setResetPositionsNonce] = useState(0);
  const lastVisibleModeRef = useRef<"pet" | "mini">("pet");

  useEffect(() => {
    try {
      const storedRaw = window.localStorage.getItem(COMPANION_SETTINGS_STORAGE_KEY);
      const legacyMode = window.localStorage.getItem(LEGACY_MODE_STORAGE_KEY);
      const parsed = parseCompanionSettings(storedRaw ? JSON.parse(storedRaw) : null, legacyMode);
      if (parsed.displayMode !== "hidden") {
        lastVisibleModeRef.current = parsed.displayMode;
      }
      setSettings(parsed);
    } catch {
      setSettings(DEFAULT_COMPANION_SETTINGS);
    } finally {
      setSettingsHydrated(true);
    }
  }, []);

  const persistSettings = useCallback((next: CompanionSettings) => {
    if (next.displayMode !== "hidden") {
      lastVisibleModeRef.current = next.displayMode;
    }
    try {
      window.localStorage.setItem(COMPANION_SETTINGS_STORAGE_KEY, JSON.stringify(next));
      if (next.displayMode !== "hidden") {
        window.localStorage.setItem(LEGACY_MODE_STORAGE_KEY, next.displayMode);
      }
    } catch {
      // Ignore storage quota or private-mode errors.
    }
  }, []);

  const updateSettings = useCallback(
    (patch: Partial<CompanionSettings>) => {
      setSettings((current) => {
        const next: CompanionSettings = { ...current, ...patch };
        persistSettings(next);
        return next;
      });
    },
    [persistSettings],
  );

  const resetSettings = useCallback(() => {
    const next: CompanionSettings = { ...DEFAULT_COMPANION_SETTINGS };
    persistSettings(next);
    setSettings(next);
    setResetPositionsNonce((count) => count + 1);
  }, [persistSettings]);

  const restoreCompanion = useCallback(() => {
    setSettings((current) => {
      const targetMode: CompanionDisplaySetting =
        current.displayMode === "hidden" ? lastVisibleModeRef.current : current.displayMode;
      const next: CompanionSettings = { ...current, displayMode: targetMode };
      persistSettings(next);
      return next;
    });
  }, [persistSettings]);

  const requestResetPositions = useCallback(() => {
    setResetPositionsNonce((count) => count + 1);
  }, []);

  const value = useMemo<AdminCompanionSettingsContextValue>(
    () => ({
      settings,
      settingsHydrated,
      updateSettings,
      resetSettings,
      settingsOpen,
      setSettingsOpen,
      restoreCompanion,
      resetPositionsNonce,
      requestResetPositions,
    }),
    [
      settings,
      settingsHydrated,
      updateSettings,
      resetSettings,
      settingsOpen,
      restoreCompanion,
      resetPositionsNonce,
      requestResetPositions,
    ],
  );

  return <AdminCompanionSettingsContext.Provider value={value}>{children}</AdminCompanionSettingsContext.Provider>;
}

const FALLBACK_SETTINGS_CONTEXT: AdminCompanionSettingsContextValue = {
  settings: DEFAULT_COMPANION_SETTINGS,
  settingsHydrated: false,
  updateSettings: () => {},
  resetSettings: () => {},
  settingsOpen: false,
  setSettingsOpen: () => {},
  restoreCompanion: () => {},
  resetPositionsNonce: 0,
  requestResetPositions: () => {},
};

export function useAdminCompanionSettings(): AdminCompanionSettingsContextValue {
  return useContext(AdminCompanionSettingsContext) ?? FALLBACK_SETTINGS_CONTEXT;
}
