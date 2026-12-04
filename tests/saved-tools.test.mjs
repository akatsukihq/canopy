// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { getCommonMessages } from "../lib/i18n/messages.ts";
import { afterEach, expect, test, vi } from "vitest";
import { SavedToolsProvider, SavedToolsTrigger, SaveToolButton } from "../components/ui/components/SavedTools.tsx";
import { SavedToolsStore, requestSavedTools, STORAGE_KEY } from "../components/ui/lib/saved-tools.ts";

const tools = ["devtools.json-formatter", "media.merge-pdf"].map((toolId) => ({
  toolId,
  name: toolId,
  href: `/${toolId.replace(".", "/")}`,
  category: "Tools",
}));
function setup({ userId = null, savedTools = [], failMerge = false, now = () => 1_000 } = {}) {
  const values = new Map();
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const account = { userId, savedTools, failMerge };
  const calls = [];
  const request = async (operation) => {
    calls.push(operation);
    if (operation) {
      expect(operation.userId).toBe(account.userId);
      if (account.failMerge) throw new Error("Offline");
      account.savedTools =
        operation.operation === "remove"
          ? account.savedTools.filter((id) => !operation.toolIds.includes(id))
          : [...new Set([...account.savedTools, ...operation.toolIds])];
    }
    return { userId: account.userId, savedTools: account.savedTools, tools };
  };
  return { store: new SavedToolsStore(storage, request, now), account, storage, values, calls };
}

test("guest save, deduplication, removal and reload use localStorage only", async () => {
  const { store, storage, calls } = setup();
  await store.refresh();
  await store.change(tools[0].toolId, true);
  await store.change(tools[0].toolId, true);
  expect(store.getSnapshot().ids).toEqual([tools[0].toolId]);
  expect(JSON.parse(storage.getItem(STORAGE_KEY)).ids).toEqual([tools[0].toolId]);
  await store.refresh();
  expect(store.getSnapshot().ids).toEqual([tools[0].toolId]);
  await store.change(tools[0].toolId, false);
  expect(store.getSnapshot().ids).toEqual([]);
  expect(calls.filter(Boolean).length).toBe(0);
});

test("sign-in unions guest and account lists without duplicates; success clears staged import", async () => {
  const { store, account, storage } = setup();
  await store.refresh();
  await store.change(tools[0].toolId, true);
  account.userId = "user-a";
  account.savedTools = [tools[0].toolId, tools[1].toolId];
  await store.refresh();
  expect(new Set(store.getSnapshot().ids)).toEqual(new Set(tools.map((t) => t.toolId)));
  expect(JSON.parse(storage.getItem(STORAGE_KEY))).toEqual({ ids: [], imports: {} });
});

test("failed merge remains staged for its owner and cannot leak to another account", async () => {
  const { store, account, storage } = setup();
  await store.refresh();
  await store.change(tools[0].toolId, true);
  account.userId = "user-a";
  account.failMerge = true;
  await store.refresh();
  expect(store.getSnapshot().error).toBeTruthy();
  expect(JSON.parse(storage.getItem(STORAGE_KEY)).imports["user-a"]).toEqual([tools[0].toolId]);
  account.userId = "user-b";
  account.failMerge = false;
  account.savedTools = [];
  await store.refresh();
  expect(store.getSnapshot().ids).toEqual([]);
  account.userId = "user-a";
  await store.refresh();
  expect(store.getSnapshot().ids).toEqual([tools[0].toolId]);
});

test("logout does not copy account bookmarks into guest storage", async () => {
  const { store, account } = setup({ userId: "user-a", savedTools: [tools[0].toolId] });
  await store.refresh();
  account.userId = null;
  account.savedTools = [];
  await store.refresh();
  expect(store.getSnapshot().ids).toEqual([]);
});

test("storage failures and malformed storage do not claim a successful save", async () => {
  const { store, storage } = setup();
  storage.setItem(STORAGE_KEY, "{invalid");
  await store.refresh();
  expect(store.getSnapshot().error).toBeTruthy();
  storage.setItem(STORAGE_KEY, JSON.stringify({ ids: [], imports: {} }));
  await store.refresh();
  storage.setItem = () => {
    throw new Error("Quota exceeded");
  };
  expect(await store.change(tools[0].toolId, true)).toBe(false);
  expect(store.getSnapshot().ids).toEqual([]);
  expect(store.getSnapshot().error).toBeTruthy();
});

test("failed account mutation retains the confirmed list", async () => {
  const { store, account } = setup({ userId: "user-a", savedTools: [tools[0].toolId] });
  await store.refresh();
  account.failMerge = true;
  expect(await store.change(tools[0].toolId, false)).toBe(false);
  expect(store.getSnapshot().ids).toEqual([tools[0].toolId]);
});

test("delayed responses cannot reveal the previous account after invalidation", async () => {
  let resolve;
  const store = new SavedToolsStore(
    { getItem: () => null, setItem: () => {} },
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  const refresh = store.refresh();
  store.invalidate();
  resolve({ userId: "old-user", savedTools: [tools[0].toolId], tools });
  await refresh;
  expect(store.getSnapshot().ids).toEqual([]);
  expect(store.getSnapshot().userId).toBe(undefined);
});

test("refreshIfStale skips fresh loads, deduplicates concurrent calls, and reloads after expiry or invalidation", async () => {
  let clock = 10_000;
  const { store, calls } = setup({ userId: "user-a", savedTools: [tools[0].toolId], now: () => clock });

  await Promise.all([store.refreshIfStale(60_000), store.refreshIfStale(60_000)]);
  expect(calls).toHaveLength(1);

  clock += 30_000;
  await store.refreshIfStale(60_000);
  expect(calls).toHaveLength(1);

  clock += 30_000;
  await store.refreshIfStale(60_000);
  expect(calls).toHaveLength(2);

  store.invalidate();
  await store.refreshIfStale(60_000);
  expect(calls).toHaveLength(3);
});

test("refreshIfStale recovers immediately after a failed change even within the freshness window", async () => {
  let clock = 10_000;
  const { store, account, calls } = setup({ userId: "user-a", savedTools: [tools[0].toolId], now: () => clock });

  await store.refreshIfStale(60_000);
  expect(calls).toHaveLength(1);

  account.failMerge = true;
  expect(await store.change(tools[0].toolId, false)).toBe(false);
  expect(store.getSnapshot().ids).toEqual([tools[0].toolId]);
  expect(store.getSnapshot().error).toBeTruthy();

  account.failMerge = false;
  clock += 1_000;
  await store.refreshIfStale(60_000);
  expect(calls).toHaveLength(3); // initial GET + failed POST + recovery GET
  expect(store.getSnapshot().error).toBe("");
  expect(store.getSnapshot().status).toBe("ready");
});

test("401 and 409 mutation errors clear stale account bookmarks instead of retaining them", async () => {
  for (const status of [401, 409]) {
    const nextUser = status === 401 ? null : "user-b";
    const nextSaved = status === 401 ? [] : [tools[1].toolId];
    let currentUser = "user-a";
    let currentSaved = [tools[0].toolId];
    const request = async (operation) => {
      if (operation) {
        throw Object.assign(new Error(`HTTP ${status}`), { status });
      }
      return { userId: currentUser, savedTools: currentSaved, tools };
    };
    const store = new SavedToolsStore({ getItem: () => null, setItem: () => {} }, request);
    await store.refresh();
    expect(store.getSnapshot().ids).toEqual([tools[0].toolId]);

    currentUser = nextUser;
    currentSaved = nextSaved;
    expect(await store.change(tools[0].toolId, false)).toBe(false);
    expect(store.getSnapshot().ids).toEqual(nextSaved);
    expect(store.getSnapshot().userId).toBe(nextUser);
    expect(store.getSnapshot().ids).not.toContain(tools[0].toolId);
  }
});

test("requestSavedTools preserves HTTP status on non-ok responses", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: false, status: 401, json: async () => ({ error: "Unauthorized" }) })),
  );
  await expect(
    requestSavedTools({ userId: "user-a", operation: "remove", toolIds: [tools[0].toolId] }),
  ).rejects.toMatchObject({
    status: 401,
  });
});

test("untouched invalidate is a no-op, in-flight refreshIfStale awaits completion, and busy refresh drains one follow-up", async () => {
  let resolveFirst;
  let callCount = 0;
  let savedList = [tools[0].toolId];
  const store = new SavedToolsStore({ getItem: () => null, setItem: () => {} }, () => {
    callCount += 1;
    if (callCount === 1) {
      return new Promise((r) => {
        resolveFirst = () => r({ userId: "user-a", savedTools: savedList, tools });
      });
    }
    return Promise.resolve({ userId: "user-a", savedTools: savedList, tools });
  });

  const listener = vi.fn();
  store.subscribe(listener);
  store.invalidate();
  expect(listener).not.toHaveBeenCalled();

  const first = store.refreshIfStale(60_000);
  let secondSettled = false;
  const second = store.refreshIfStale(60_000).then(() => {
    secondSettled = true;
  });
  await Promise.resolve();
  expect(secondSettled).toBe(false);

  // A cross-tab refresh arrives while the first request is still busy.
  savedList = [tools[0].toolId, tools[1].toolId];
  const queued = store.refresh();
  resolveFirst();
  await Promise.all([first, second, queued]);

  expect(secondSettled).toBe(true);
  expect(callCount).toBe(2);
  expect(store.getSnapshot().ids).toEqual([tools[0].toolId, tools[1].toolId]);
});

let mountedRoot;
let mountedContainer;

afterEach(() => {
  if (mountedRoot) {
    act(() => mountedRoot.unmount());
    mountedRoot = undefined;
  }
  mountedContainer?.remove();
  mountedContainer = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

function mountSavedTree(children, fetchImpl) {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    media: "",
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal("fetch", fetchImpl);
  mountedContainer = document.createElement("div");
  document.body.appendChild(mountedContainer);
  mountedRoot = createRoot(mountedContainer);
  act(() => {
    mountedRoot.render(
      React.createElement(
        NextIntlClientProvider,
        { locale: "en", messages: getCommonMessages("en"), timeZone: "UTC" },
        React.createElement(SavedToolsProvider, null, children),
      ),
    );
  });
}

test("SavedToolsProvider does not fetch on pages without SaveToolButton (e.g. admin) even on focus or tab switch", async () => {
  const fetchSpy = vi.fn(async () => ({
    ok: true,
    json: async () => ({ userId: null, savedTools: [], tools }),
  }));

  mountSavedTree(React.createElement("main", null, "Admin page"), fetchSpy);
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY }));
  });

  expect(fetchSpy).not.toHaveBeenCalled();
});

test("SavedToolsProvider fetches once for multiple SaveToolButtons, skips focus refetches, and refreshes on visibilitychange", async () => {
  const fetchSpy = vi.fn(async () => ({
    ok: true,
    json: async () => ({ userId: "user-a", savedTools: [tools[0].toolId], tools }),
  }));

  mountSavedTree(
    React.createElement(
      React.Fragment,
      null,
      React.createElement(SaveToolButton, { href: tools[0].href }),
      React.createElement(SaveToolButton, { href: tools[1].href }),
      React.createElement(SavedToolsTrigger, null),
    ),
    fetchSpy,
  );
  await act(async () => {
    await Promise.resolve();
  });
  expect(fetchSpy).toHaveBeenCalledTimes(1);

  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    await Promise.resolve();
  });
  expect(fetchSpy).toHaveBeenCalledTimes(1);

  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
  });
  expect(fetchSpy).toHaveBeenCalledTimes(2);
});

test("SaveToolButton without href does not register a consumer or fetch", async () => {
  const fetchSpy = vi.fn(async () => ({
    ok: true,
    json: async () => ({ userId: null, savedTools: [], tools }),
  }));

  mountSavedTree(
    React.createElement(
      React.Fragment,
      null,
      React.createElement(SaveToolButton, null),
      React.createElement(SaveToolButton, { href: "" }),
    ),
    fetchSpy,
  );
  await act(async () => {
    await Promise.resolve();
  });

  expect(fetchSpy).not.toHaveBeenCalled();
});

test("SavedToolsTrigger fetches on demand, dedupes reopen within 2s, and refetches after 2s or error", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
  let failNext = false;
  const fetchSpy = vi.fn(async () => {
    if (failNext) return { ok: false, status: 503, json: async () => ({ error: "Unavailable" }) };
    return { ok: true, json: async () => ({ userId: null, savedTools: [], tools }) };
  });

  mountSavedTree(React.createElement(SavedToolsTrigger, null), fetchSpy);
  expect(fetchSpy).not.toHaveBeenCalled();

  const trigger = mountedContainer.querySelector("[data-saved-trigger]");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");

  // Open -> fetches
  await act(async () => {
    trigger.click();
    await Promise.resolve();
  });
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(fetchSpy).toHaveBeenCalledTimes(1);

  // Close in its own act()
  await act(async () => {
    trigger.click();
    await Promise.resolve();
  });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");

  // Reopen within 2s dedupe window -> skips repeat fetch
  vi.advanceTimersByTime(500);
  await act(async () => {
    trigger.click();
    await Promise.resolve();
  });
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(fetchSpy).toHaveBeenCalledTimes(1);

  // Close and advance past 2s -> refetches
  await act(async () => {
    trigger.click();
    await Promise.resolve();
  });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");

  vi.advanceTimersByTime(2_100);
  failNext = true;
  await act(async () => {
    trigger.click();
    await Promise.resolve();
  });
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(fetchSpy).toHaveBeenCalledTimes(2);

  // Close and immediately reopen after error (within 2s) -> refetches to recover
  await act(async () => {
    trigger.click();
    await Promise.resolve();
  });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");

  failNext = false;
  await act(async () => {
    trigger.click();
    await Promise.resolve();
  });
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(fetchSpy).toHaveBeenCalledTimes(3);
});

test("storage event while inactive invalidates silently (0 fetches) and forces next trigger click to fetch", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
  const fetchSpy = vi.fn(async () => ({
    ok: true,
    json: async () => ({ userId: null, savedTools: [], tools }),
  }));

  mountSavedTree(React.createElement(SavedToolsTrigger, null), fetchSpy);
  const trigger = mountedContainer.querySelector("[data-saved-trigger]");

  // Open -> initial fetch, then close so provider is inactive
  await act(async () => {
    trigger.click();
    await Promise.resolve();
  });
  expect(fetchSpy).toHaveBeenCalledTimes(1);

  await act(async () => {
    trigger.click();
    await Promise.resolve();
  });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");

  // Cross-tab storage event while inactive: must NOT fetch, only invalidate
  await act(async () => {
    window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY }));
    await Promise.resolve();
  });
  expect(fetchSpy).toHaveBeenCalledTimes(1);

  // Immediate reopen (even within 2s dedupe window) MUST fetch because store was invalidated
  await act(async () => {
    trigger.click();
    await Promise.resolve();
  });
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(fetchSpy).toHaveBeenCalledTimes(2);
});
