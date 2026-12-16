// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getCommonMessages } from "../lib/i18n/messages.ts";

const sessionState = vi.hoisted(() => ({ session: null, calls: 0 }));

vi.mock("@/lib/auth/session.ts", () => ({
  getOptionalSession: async () => {
    sessionState.calls += 1;
    return sessionState.session;
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("../lib/i18n/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

import { GET as getNavSession } from "../app/api/auth/nav-session/route.ts";
import { AccountNavigation, resetNavSessionCache } from "../components/ui/components/AccountNavigation.tsx";
import { GlobalToolSearchProvider } from "../components/ui/components/GlobalToolSearch.tsx";
import { MobileNavigation } from "../components/ui/components/MobileNavigation.tsx";

function wrap(node) {
  return React.createElement(
    NextIntlClientProvider,
    { locale: "en", messages: getCommonMessages("en"), timeZone: "UTC" },
    React.createElement(GlobalToolSearchProvider, null, node),
  );
}

let container;
let root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  sessionState.session = null;
  sessionState.calls = 0;
  resetNavSessionCache();
  container = document.createElement("div");
  document.body.append(container);
});

afterEach(() => {
  if (root) {
    act(() => root.unmount());
    root = null;
  }
  container?.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("GET /api/auth/nav-session returns private no-store JSON with only display name and admin flag", async () => {
  const guestResponse = await getNavSession(new Request("https://example.test/api/auth/nav-session"));
  expect(guestResponse.status).toBe(200);
  expect(guestResponse.headers.get("cache-control")).toBe("private, no-store");
  expect(await guestResponse.json()).toEqual({ user: null });

  sessionState.session = {
    session: { id: "secret-session-id" },
    user: { id: "user-42", name: "Jordan Chen", status: "active", isAdmin: true },
  };
  const authedResponse = await getNavSession(new Request("https://example.test/api/auth/nav-session"));
  expect(authedResponse.status).toBe(200);
  expect(authedResponse.headers.get("cache-control")).toBe("private, no-store");
  expect(await authedResponse.json()).toEqual({ user: { name: "Jordan Chen", isAdmin: true } });
});

test("AccountNavigation renders unauthenticated SSR HTML without fetching when user is omitted", () => {
  const fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);

  const html = renderToStaticMarkup(
    React.createElement(
      NextIntlClientProvider,
      { locale: "en", messages: getCommonMessages("en"), timeZone: "UTC" },
      React.createElement(AccountNavigation, { returnTo: "/devtools" }),
    ),
  );
  expect(html).toContain("Sign in");
  expect(html).toContain('href="/auth?returnTo=%2Fdevtools"');
  expect(fetchSpy).not.toHaveBeenCalled();
});

test("public pages with user omitted hydrate desktop and mobile navigation in a single deduplicated client fetch", async () => {
  const fetchSpy = vi.fn(async () => Response.json({ user: { name: "Jordan Chen", isAdmin: true } }, { status: 200 }));
  vi.stubGlobal("fetch", fetchSpy);

  root = createRoot(container);
  await act(async () => {
    root.render(
      wrap(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(AccountNavigation, { returnTo: "/devtools" }),
          React.createElement(MobileNavigation, {
            currentHref: "/devtools",
            account: { returnTo: "/devtools" },
          }),
        ),
      ),
    );
  });

  expect(fetchSpy).toHaveBeenCalledTimes(1);
  expect(fetchSpy).toHaveBeenCalledWith("/api/auth/nav-session", { credentials: "same-origin" });
  expect(container.textContent).toContain("Jordan Chen");
  expect(container.querySelector('[aria-label="Open navigation and account menu for Jordan Chen"]')).not.toBeNull();
});

test("explicit user prop skips client session fetching", async () => {
  const fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);

  root = createRoot(container);
  await act(async () => {
    root.render(
      wrap(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(AccountNavigation, { returnTo: "/auth", user: null }),
          React.createElement(MobileNavigation, { currentHref: "/auth", account: { returnTo: "/auth", user: null } }),
        ),
      ),
    );
  });

  expect(fetchSpy).not.toHaveBeenCalled();
  expect(container.textContent).toContain("Sign in");
});
