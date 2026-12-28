export type EditorTheme = "light" | "dark";

export const EDITOR_FONT_SIZES = [12, 14, 16] as const;

export type EditorFontSize = (typeof EDITOR_FONT_SIZES)[number];

export type EditorPrefs = {
  readonly theme: EditorTheme;
  readonly fontSize: EditorFontSize;
};

export const DEFAULT_EDITOR_PREFS: EditorPrefs = Object.freeze({
  theme: "light",
  fontSize: 14,
});

export type PrefsStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const STORAGE_KEY = "canopy:code-editor-prefs";

function isEditorTheme(value: unknown): value is EditorTheme {
  return value === "light" || value === "dark";
}

function isEditorFontSize(value: unknown): value is EditorFontSize {
  return (
    typeof value === "number" && Number.isFinite(value) && (EDITOR_FONT_SIZES as readonly number[]).includes(value)
  );
}

/** The browser's localStorage, or null when running on the server or when blocked. */
export function browserPrefsStorage(): PrefsStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function loadEditorPrefs(storage: PrefsStorage | null): EditorPrefs {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_EDITOR_PREFS;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return DEFAULT_EDITOR_PREFS;
    }
    const record = parsed as Record<string, unknown>;
    return {
      theme: isEditorTheme(record.theme) ? record.theme : DEFAULT_EDITOR_PREFS.theme,
      fontSize: isEditorFontSize(record.fontSize) ? record.fontSize : DEFAULT_EDITOR_PREFS.fontSize,
    };
  } catch {
    return DEFAULT_EDITOR_PREFS;
  }
}

export function saveEditorPrefs(storage: PrefsStorage | null, prefs: EditorPrefs): void {
  try {
    const normalized: EditorPrefs = {
      theme: isEditorTheme(prefs.theme) ? prefs.theme : DEFAULT_EDITOR_PREFS.theme,
      fontSize: isEditorFontSize(prefs.fontSize) ? prefs.fontSize : DEFAULT_EDITOR_PREFS.fontSize,
    };
    storage?.setItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Quota or blocked storage: keep editing without persistence.
  }
}
