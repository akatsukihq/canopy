/**
 * Per-tool source draft kept in localStorage so a reload does not lose work.
 * Storage can be missing or throw (private windows, blocked site data), so every
 * access is guarded and the page works without it.
 */

import { isValidProjectFileName, MAX_PROJECT_FILES, type CodeProjectFile } from "./projectFiles";

export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type ProjectDraft = {
  readonly text: string;
  readonly extraFiles: readonly CodeProjectFile[];
  readonly argsText: string;
};

const PREFIX = "canopy:code-draft:";
const PREFIX_V2 = "canopy:code-draft-v2:";

/** The browser's storage, or null when it is unavailable. */
export function browserDraftStorage(): DraftStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function loadDraft(storage: DraftStorage | null, definitionKey: string): string | null {
  try {
    const value = storage?.getItem(PREFIX + definitionKey);
    return value && value.trim() !== "" ? value : null;
  } catch {
    return null;
  }
}

/** Saves the draft, or removes it when there is nothing worth restoring. */
export function saveDraft(storage: DraftStorage | null, definitionKey: string, text: string, starter: string): void {
  try {
    if (text.trim() === "" || text === starter) storage?.removeItem(PREFIX + definitionKey);
    else storage?.setItem(PREFIX + definitionKey, text);
  } catch {
    // Quota or blocked storage: the editor keeps working, only the reload restore is lost.
  }
}

export function clearDraft(storage: DraftStorage | null, definitionKey: string): void {
  saveDraft(storage, definitionKey, "", "");
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeExtraFiles(raw: unknown, entryFileName: string): readonly CodeProjectFile[] {
  if (!Array.isArray(raw)) return [];
  const maxExtras = Math.max(0, MAX_PROJECT_FILES - 1);
  const seen = new Set<string>([entryFileName.toLowerCase()]);
  const files: CodeProjectFile[] = [];

  for (const item of raw) {
    if (files.length >= maxExtras) break;
    if (!isPlainRecord(item)) continue;
    if (typeof item.name !== "string" || typeof item.content !== "string") continue;
    if (!isValidProjectFileName(item.name)) continue;
    const lower = item.name.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    files.push({ name: item.name, content: item.content });
  }

  return files;
}

function parseProjectDraftV2(raw: string, entryFileName: string): ProjectDraft | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed)) return null;
    if (parsed.v !== undefined && parsed.v !== 2) return null;
    if (typeof parsed.text !== "string") return null;

    const argsText = typeof parsed.argsText === "string" ? parsed.argsText : "";
    const extraFiles = sanitizeExtraFiles(parsed.extraFiles, entryFileName);
    if (parsed.text.trim() === "" && extraFiles.length === 0 && argsText.trim() === "") {
      return null;
    }

    return { text: parsed.text, extraFiles, argsText };
  } catch {
    return null;
  }
}

/**
 * Loads a v2 multi-file + CLI args project draft, falling back to legacy v1
 * single-file storage when v2 is absent or corrupt.
 */
export function loadProjectDraft(
  storage: DraftStorage | null,
  definitionKey: string,
  entryFileName: string,
): ProjectDraft | null {
  if (!storage) return null;

  try {
    const rawV2 = storage.getItem(PREFIX_V2 + definitionKey);
    if (rawV2 !== null) {
      const parsed = parseProjectDraftV2(rawV2, entryFileName);
      if (parsed) return parsed;
    }
  } catch {
    return null;
  }

  const legacy = loadDraft(storage, definitionKey);
  return legacy !== null ? { text: legacy, extraFiles: [], argsText: "" } : null;
}

/**
 * Saves a v2 project draft when any field differs from the default starter state,
 * or removes both v2 and legacy v1 keys when there is nothing worth restoring.
 */
export function saveProjectDraft(
  storage: DraftStorage | null,
  definitionKey: string,
  draft: ProjectDraft,
  starter: string,
): void {
  if (!storage) return;

  const isDefaultText = draft.text.trim() === "" || draft.text === starter;
  const isDefaultExtras = draft.extraFiles.length === 0;
  const isDefaultArgs = draft.argsText.trim() === "";

  if (isDefaultText && isDefaultExtras && isDefaultArgs) {
    clearProjectDraft(storage, definitionKey);
    return;
  }

  try {
    const payload = JSON.stringify({
      v: 2,
      text: draft.text,
      extraFiles: draft.extraFiles,
      argsText: draft.argsText,
    });
    storage.setItem(PREFIX_V2 + definitionKey, payload);
    storage.removeItem(PREFIX + definitionKey);
  } catch {
    // Quota or blocked storage: the editor keeps working, only the reload restore is lost.
  }
}

/** Removes both v2 and legacy v1 draft keys safely. */
export function clearProjectDraft(storage: DraftStorage | null, definitionKey: string): void {
  if (!storage) return;
  try {
    storage.removeItem(PREFIX_V2 + definitionKey);
  } catch {
    // Blocked storage: ignore.
  }
  try {
    storage.removeItem(PREFIX + definitionKey);
  } catch {
    // Blocked storage: ignore.
  }
}
