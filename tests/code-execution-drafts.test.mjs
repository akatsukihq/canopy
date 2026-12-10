import { describe, expect, test } from "vitest";

import {
  clearDraft,
  clearProjectDraft,
  loadDraft,
  loadProjectDraft,
  saveDraft,
  saveProjectDraft,
} from "@/lib/code-execution/draft.ts";
import { MAX_PROJECT_FILES } from "@/lib/code-execution/projectFiles.ts";

function createMemoryStorage() {
  const data = new Map();
  return {
    data,
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
    removeItem(key) {
      data.delete(key);
    },
  };
}

describe("v2 multi-file + CLI args project draft persistence", () => {
  const KEY = "python-compiler";
  const V1_KEY = `canopy:code-draft:${KEY}`;
  const V2_KEY = `canopy:code-draft-v2:${KEY}`;
  const STARTER = 'print("hello")\n';

  test("round-trips text, extraFiles, and argsText under the v2 key", () => {
    const storage = createMemoryStorage();
    const draft = {
      text: "import utils\nprint(utils.VALUE)\n",
      extraFiles: [
        { name: "utils.py", content: "VALUE = 42\n" },
        { name: "data/input.txt", content: "alpha\nbeta\n" },
      ],
      argsText: '--mode fast "hello world"',
    };

    saveProjectDraft(storage, KEY, draft, STARTER);

    expect(storage.data.has(V2_KEY)).toBe(true);
    expect(JSON.parse(storage.data.get(V2_KEY))).toEqual({ v: 2, ...draft });
    expect(loadProjectDraft(storage, KEY, "main.py")).toEqual(draft);
    expect(loadProjectDraft(storage, "java-compiler", "Main.java")).toBeNull();
  });

  test("saves and restores when text equals starter but extraFiles is non-empty", () => {
    const storage = createMemoryStorage();
    const draft = {
      text: STARTER,
      extraFiles: [{ name: "helper.py", content: "x = 1\n" }],
      argsText: "",
    };

    saveProjectDraft(storage, KEY, draft, STARTER);
    expect(loadProjectDraft(storage, KEY, "main.py")).toEqual(draft);
  });

  test("saves and restores when text equals starter but argsText is non-empty", () => {
    const storage = createMemoryStorage();
    const draft = {
      text: STARTER,
      extraFiles: [],
      argsText: "--verbose 10",
    };

    saveProjectDraft(storage, KEY, draft, STARTER);
    expect(loadProjectDraft(storage, KEY, "main.py")).toEqual(draft);
  });

  test("clears both v2 and legacy v1 keys when text is starter/blank, extraFiles empty, and argsText whitespace", () => {
    const storage = createMemoryStorage();
    storage.setItem(V1_KEY, "legacy code");
    saveProjectDraft(
      storage,
      KEY,
      { text: "custom", extraFiles: [{ name: "a.py", content: "1" }], argsText: "--x" },
      STARTER,
    );
    // Saving v2 already removes stale v1.
    expect(storage.data.has(V1_KEY)).toBe(false);
    expect(storage.data.has(V2_KEY)).toBe(true);

    // Re-seed v1 too and verify default save removes BOTH keys.
    storage.setItem(V1_KEY, "stale legacy");
    saveProjectDraft(storage, KEY, { text: STARTER, extraFiles: [], argsText: "   \t\n " }, STARTER);
    expect(storage.data.has(V2_KEY)).toBe(false);
    expect(storage.data.has(V1_KEY)).toBe(false);
    expect(loadProjectDraft(storage, KEY, "main.py")).toBeNull();

    // Blank text with empty extras & whitespace args also clears both.
    storage.setItem(V1_KEY, "stale legacy");
    storage.setItem(V2_KEY, JSON.stringify({ v: 2, text: "x", extraFiles: [], argsText: "" }));
    saveProjectDraft(storage, KEY, { text: "   \n", extraFiles: [], argsText: "" }, STARTER);
    expect(storage.data.has(V2_KEY)).toBe(false);
    expect(storage.data.has(V1_KEY)).toBe(false);
  });

  test("clearProjectDraft removes both v2 and legacy v1 keys", () => {
    const storage = createMemoryStorage();
    storage.setItem(V1_KEY, "old");
    storage.setItem(V2_KEY, JSON.stringify({ v: 2, text: "new", extraFiles: [], argsText: "--a" }));

    clearProjectDraft(storage, KEY);
    expect(storage.data.has(V1_KEY)).toBe(false);
    expect(storage.data.has(V2_KEY)).toBe(false);
  });

  test("falls back to legacy v1 draft when v2 is absent", () => {
    const storage = createMemoryStorage();
    saveDraft(storage, KEY, "print('legacy')", STARTER);

    expect(loadProjectDraft(storage, KEY, "main.py")).toEqual({
      text: "print('legacy')",
      extraFiles: [],
      argsText: "",
    });
  });

  test("falls back cleanly to legacy v1 or null when v2 JSON is corrupt", () => {
    const storage = createMemoryStorage();
    storage.setItem(V2_KEY, "{not valid json");
    expect(loadProjectDraft(storage, KEY, "main.py")).toBeNull();

    storage.setItem(V1_KEY, "print('from v1')");
    expect(loadProjectDraft(storage, KEY, "main.py")).toEqual({
      text: "print('from v1')",
      extraFiles: [],
      argsText: "",
    });

    // Wrong shape (non-string text, wrong version, array) also falls back.
    for (const bad of ["[]", "null", JSON.stringify({ v: 2, text: 123 }), JSON.stringify({ v: 99, text: "ok" })]) {
      storage.setItem(V2_KEY, bad);
      expect(loadProjectDraft(storage, KEY, "main.py")).toEqual({
        text: "print('from v1')",
        extraFiles: [],
        argsText: "",
      });
    }
  });

  test("defaults missing or non-string argsText to empty string", () => {
    const storage = createMemoryStorage();
    storage.setItem(V2_KEY, JSON.stringify({ v: 2, text: "print(1)", extraFiles: [], argsText: 42 }));
    expect(loadProjectDraft(storage, KEY, "main.py")).toEqual({
      text: "print(1)",
      extraFiles: [],
      argsText: "",
    });
  });

  test("strips invalid, colliding, duplicate, and malformed extraFiles safely on load", () => {
    const storage = createMemoryStorage();
    storage.setItem(
      V2_KEY,
      JSON.stringify({
        v: 2,
        text: "print(1)",
        argsText: "--flag",
        extraFiles: [
          null,
          "bad",
          { name: 123, content: "x" },
          { name: "missing-content.py" },
          { name: "../evil.py", content: "pwn" },
          { name: "/abs/path.py", content: "pwn" },
          { name: "a//b.py", content: "bad" },
          { name: "MAIN.PY", content: "entry collision" },
          { name: "utils.py", content: "first" },
          { name: "Utils.py", content: "duplicate case-insensitive" },
          { name: "sub/helper.py", content: "kept" },
        ],
      }),
    );

    expect(loadProjectDraft(storage, KEY, "main.py")).toEqual({
      text: "print(1)",
      argsText: "--flag",
      extraFiles: [
        { name: "utils.py", content: "first" },
        { name: "sub/helper.py", content: "kept" },
      ],
    });
  });

  test("truncates extraFiles exceeding MAX_PROJECT_FILES - 1 safely", () => {
    const storage = createMemoryStorage();
    const tooMany = Array.from({ length: MAX_PROJECT_FILES + 5 }, (_, i) => ({
      name: `file${i}.py`,
      content: `v = ${i}`,
    }));
    storage.setItem(V2_KEY, JSON.stringify({ v: 2, text: "print(1)", extraFiles: tooMany, argsText: "" }));

    const loaded = loadProjectDraft(storage, KEY, "main.py");
    expect(loaded).not.toBeNull();
    expect(loaded.extraFiles).toHaveLength(MAX_PROJECT_FILES - 1);
    expect(loaded.extraFiles[0]).toEqual({ name: "file0.py", content: "v = 0" });
    expect(loaded.extraFiles[MAX_PROJECT_FILES - 2]).toEqual({
      name: `file${MAX_PROJECT_FILES - 2}.py`,
      content: `v = ${MAX_PROJECT_FILES - 2}`,
    });
  });

  test("never throws on null storage or QuotaExceededError / SecurityError", () => {
    const throwing = {
      getItem() {
        throw new DOMException("Access denied", "SecurityError");
      },
      setItem() {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      },
      removeItem() {
        throw new DOMException("Access denied", "SecurityError");
      },
    };

    const draft = { text: "print(1)", extraFiles: [{ name: "a.py", content: "1" }], argsText: "--a" };

    expect(loadProjectDraft(null, KEY, "main.py")).toBeNull();
    expect(() => saveProjectDraft(null, KEY, draft, STARTER)).not.toThrow();
    expect(() => clearProjectDraft(null, KEY)).not.toThrow();

    expect(loadProjectDraft(throwing, KEY, "main.py")).toBeNull();
    expect(() => saveProjectDraft(throwing, KEY, draft, STARTER)).not.toThrow();
    expect(() =>
      saveProjectDraft(throwing, KEY, { text: STARTER, extraFiles: [], argsText: "" }, STARTER),
    ).not.toThrow();
    expect(() => clearProjectDraft(throwing, KEY)).not.toThrow();
  });

  test("keeps legacy loadDraft, saveDraft, and clearDraft completely unaffected", () => {
    const storage = createMemoryStorage();
    saveDraft(storage, KEY, "print(99)", STARTER);
    expect(loadDraft(storage, KEY)).toBe("print(99)");
    saveDraft(storage, KEY, STARTER, STARTER);
    expect(loadDraft(storage, KEY)).toBeNull();
    saveDraft(storage, KEY, "print(100)", STARTER);
    clearDraft(storage, KEY);
    expect(loadDraft(storage, KEY)).toBeNull();
  });
});
