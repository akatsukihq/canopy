export type ToolHandoffPayload = {
  readonly targetToolId: string;
  readonly targetDefinitionKey?: string;
  readonly text?: string;
  readonly files?: readonly File[];
  readonly sourceLabel?: string;
};

type StoredHandoff = ToolHandoffPayload & {
  readonly createdAt: number;
};

const STORAGE_KEY = "canopy.tool-handoff.v1";
const IDB_NAME = "canopy-tool-handoff";
const IDB_STORE = "pending";
const IDB_RECORD_KEY = "latest";
const HANDOFF_TTL_MS = 60_000;
const MAX_SESSION_TEXT_CHARS = 512_000;

let memoryHandoff: StoredHandoff | null = null;

function matchesTarget(candidate: StoredHandoff, toolId: string, definitionKey?: string): boolean {
  return (
    candidate.targetToolId === toolId || (Boolean(definitionKey) && candidate.targetDefinitionKey === definitionKey)
  );
}

function readSessionHandoff(): StoredHandoff | null {
  if (typeof window === "undefined" || !("sessionStorage" in window)) return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.targetToolId !== "string" || typeof record.createdAt !== "number") return null;
    return {
      targetToolId: record.targetToolId,
      targetDefinitionKey: typeof record.targetDefinitionKey === "string" ? record.targetDefinitionKey : undefined,
      text: typeof record.text === "string" ? record.text : undefined,
      sourceLabel: typeof record.sourceLabel === "string" ? record.sourceLabel : undefined,
      createdAt: record.createdAt,
    };
  } catch {
    return null;
  }
}

function writeSessionHandoff(entry: StoredHandoff | null): void {
  if (typeof window === "undefined" || !("sessionStorage" in window)) return;
  try {
    if (!entry) {
      window.sessionStorage.removeItem(STORAGE_KEY);
      return;
    }
    if (entry.text && entry.text.length <= MAX_SESSION_TEXT_CHARS) {
      window.sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          targetToolId: entry.targetToolId,
          targetDefinitionKey: entry.targetDefinitionKey,
          text: entry.text,
          sourceLabel: entry.sourceLabel,
          createdAt: entry.createdAt,
        }),
      );
    } else {
      window.sessionStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / private mode failures; memory handoff still works for SPA navigation.
  }
}

function openHandoffDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = window.indexedDB.open(IDB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeIdbHandoff(entry: StoredHandoff | null): Promise<void> {
  const db = await openHandoffDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      if (entry) {
        store.put(entry, IDB_RECORD_KEY);
      } else {
        store.delete(IDB_RECORD_KEY);
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function readIdbHandoff(): Promise<StoredHandoff | null> {
  const db = await openHandoffDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(IDB_RECORD_KEY);
      req.onsuccess = () => {
        db.close();
        const result = req.result as StoredHandoff | undefined;
        if (!result || typeof result.targetToolId !== "string" || typeof result.createdAt !== "number") {
          resolve(null);
          return;
        }
        resolve(result);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export function setToolHandoff(payload: ToolHandoffPayload, now = Date.now()): void {
  const entry: StoredHandoff = {
    targetToolId: payload.targetToolId,
    targetDefinitionKey: payload.targetDefinitionKey,
    text: payload.text,
    files: payload.files ? [...payload.files] : undefined,
    sourceLabel: payload.sourceLabel,
    createdAt: now,
  };
  memoryHandoff = entry;
  writeSessionHandoff(entry);
}

/**
 * Stores handoff in memory + sessionStorage AND persists File[] payloads to
 * IndexedDB so binary files survive cross-layout navigations and reloads.
 */
export async function persistToolHandoff(payload: ToolHandoffPayload, now = Date.now()): Promise<void> {
  setToolHandoff(payload, now);
  if (payload.files && payload.files.length > 0) {
    await writeIdbHandoff({
      targetToolId: payload.targetToolId,
      targetDefinitionKey: payload.targetDefinitionKey,
      text: payload.text,
      files: [...payload.files],
      sourceLabel: payload.sourceLabel,
      createdAt: now,
    });
  } else {
    await writeIdbHandoff(null);
  }
}

export function clearToolHandoff(): void {
  memoryHandoff = null;
  writeSessionHandoff(null);
}

export async function clearToolHandoffAsync(): Promise<void> {
  clearToolHandoff();
  await writeIdbHandoff(null);
}

/**
 * Reads a pending handoff targeting this tool without clearing it yet
 * (safe under React Strict Mode mount/remount; caller clears once applied).
 */
export async function readToolHandoffAsync(
  toolId: string,
  definitionKey?: string,
  now = Date.now(),
): Promise<ToolHandoffPayload | null> {
  const syncCandidate = memoryHandoff ?? readSessionHandoff();
  if (syncCandidate) {
    if (now - syncCandidate.createdAt > HANDOFF_TTL_MS) {
      await clearToolHandoffAsync();
      return null;
    }
    if (matchesTarget(syncCandidate, toolId, definitionKey)) {
      return {
        targetToolId: syncCandidate.targetToolId,
        targetDefinitionKey: syncCandidate.targetDefinitionKey,
        text: syncCandidate.text,
        files: syncCandidate.files,
        sourceLabel: syncCandidate.sourceLabel,
      };
    }
  }

  const idbCandidate = await readIdbHandoff();
  if (!idbCandidate) return null;
  if (now - idbCandidate.createdAt > HANDOFF_TTL_MS) {
    await clearToolHandoffAsync();
    return null;
  }
  if (!matchesTarget(idbCandidate, toolId, definitionKey)) return null;

  return {
    targetToolId: idbCandidate.targetToolId,
    targetDefinitionKey: idbCandidate.targetDefinitionKey,
    text: idbCandidate.text,
    files: idbCandidate.files,
    sourceLabel: idbCandidate.sourceLabel,
  };
}

/**
 * Single-use synchronous consumption of a pending handoff targeting this tool.
 * Expired entries are discarded automatically.
 */
export function consumeToolHandoff(
  toolId: string,
  definitionKey?: string,
  now = Date.now(),
): ToolHandoffPayload | null {
  const candidate = memoryHandoff ?? readSessionHandoff();
  if (!candidate) return null;

  if (now - candidate.createdAt > HANDOFF_TTL_MS) {
    clearToolHandoff();
    return null;
  }

  if (!matchesTarget(candidate, toolId, definitionKey)) return null;

  clearToolHandoff();
  return {
    targetToolId: candidate.targetToolId,
    targetDefinitionKey: candidate.targetDefinitionKey,
    text: candidate.text,
    files: candidate.files,
    sourceLabel: candidate.sourceLabel,
  };
}
