import { describe, expect, test } from "vitest";
import { ANON_HASH_PREFIX, MAX_SAVE_PAYLOAD_BYTES, SAVE_SLUG_PATTERN } from "../lib/tool-saves/constants.ts";
import { generateSaveSlug } from "../lib/tool-saves/slug.ts";
import {
  assertSameOriginWrite,
  buildClearSaveCookieHeader,
  buildSaveCookieHeader,
  hashAnonToken,
  mintAnonSession,
  parseAnonCookieHeader,
  ToolSaveSessionError,
} from "../lib/tool-saves/session.ts";
import {
  createSaveBodySchema,
  isToolSaveEligible,
  normalizeTags,
  reportSaveBodySchema,
  validateSavePayload,
} from "../lib/tool-saves/validation.ts";

const eligibleSpec = {
  toolId: "devtools.python-compiler",
  app: "devtools",
  input: { kind: "text", label: "Code", required: false },
  settings: {
    fields: {
      version: {
        kind: "select",
        label: "Version",
        default: "3.12",
        choices: [
          { value: "3.12", label: "Python 3.12" },
          { value: "3.11", label: "Python 3.11" },
        ],
      },
      strict: { kind: "toggle", label: "Strict", default: false },
    },
  },
};

describe("tool-saves eligibility and validation", () => {
  test("rejects binary file tools, secret fields, and non-devtools suites", () => {
    expect(isToolSaveEligible(eligibleSpec)).toBe(true);
    expect(
      isToolSaveEligible({
        app: "devtools",
        input: { kind: "files", label: "Files", accept: "*/*", multiple: false, engine: "image" },
      }),
    ).toBe(false);
    expect(
      isToolSaveEligible({
        app: "devtools",
        input: {
          kind: "fields",
          label: "Auth",
          fields: [{ channel: "text", label: "API Key", secret: true }],
        },
      }),
    ).toBe(false);
    expect(isToolSaveEligible({ app: "media", input: { kind: "text", label: "Text" } })).toBe(false);
  });

  test("normalizes, deduplicates, and bounds tags", () => {
    expect(normalizeTags([" #Python ", "python", "Web-Dev", "c++", "  "])).toEqual({
      tags: ["python", "web-dev", "c++"],
    });
    expect(normalizeTags(["a", "b", "c", "d", "e", "f"])).toEqual({ error: expect.any(String) });
    expect(normalizeTags(["invalid tag with spaces"])).toEqual({ error: expect.any(String) });
    expect(normalizeTags(["x".repeat(33)])).toEqual({ error: expect.any(String) });
  });

  test("validates payloads against spec and enforces 256 KiB UTF-8 cap", () => {
    const valid = validateSavePayload(eligibleSpec, {
      v: 1,
      input: { text: 'print("hello")', secondary: "stdin data" },
      settings: { version: "3.12", strict: true },
    });
    expect("payload" in valid).toBe(true);
    if ("payload" in valid) {
      expect(valid.byteSize).toBeGreaterThan(0);
      expect(valid.byteSize).toBeLessThanOrEqual(MAX_SAVE_PAYLOAD_BYTES);
    }

    const tooLarge = validateSavePayload(eligibleSpec, {
      v: 1,
      input: { text: "a".repeat(MAX_SAVE_PAYLOAD_BYTES + 10) },
      settings: { version: "3.12", strict: false },
    });
    expect(tooLarge).toMatchObject({ code: "payload-too-large" });

    const invalidSetting = validateSavePayload(eligibleSpec, {
      v: 1,
      input: { text: "print(1)" },
      settings: { version: "99.99" },
    });
    expect(invalidSetting).toMatchObject({ code: "invalid-payload" });

    const protoPolluted = JSON.parse('{"input":{"text":"hi"},"settings":{"__proto__":{"polluted":true}}}');
    expect(validateSavePayload(eligibleSpec, protoPolluted)).toMatchObject({ code: "invalid-payload" });
  });

  test("validates metadata bounds for create and report schemas", () => {
    expect(
      createSaveBodySchema.safeParse({
        toolId: "devtools.python-compiler",
        title: "  ",
        payload: {},
      }).success,
    ).toBe(false);

    expect(
      createSaveBodySchema.safeParse({
        toolId: "devtools.python-compiler",
        title: "x".repeat(101),
        payload: {},
      }).success,
    ).toBe(false);

    expect(
      createSaveBodySchema.safeParse({
        toolId: "devtools.python-compiler",
        title: "Valid title",
        description: "d".repeat(501),
        payload: {},
      }).success,
    ).toBe(false);

    expect(reportSaveBodySchema.safeParse({ reason: "phishing", note: "Fake login form" }).success).toBe(true);
    expect(reportSaveBodySchema.safeParse({ reason: "bogus", note: "" }).success).toBe(false);
  });

  test("generates valid 10-char base62 slugs and hashes anon cookies safely", () => {
    const slugs = new Set();
    for (let i = 0; i < 50; i++) {
      const slug = generateSaveSlug();
      expect(slug).toMatch(SAVE_SLUG_PATTERN);
      slugs.add(slug);
    }
    expect(slugs.size).toBe(50);

    const session = mintAnonSession();
    expect(session.token).toMatch(/^[a-f0-9]{64}$/);
    expect(session.anonHash).toBe(hashAnonToken(session.token));
    expect(session.anonHash.startsWith(ANON_HASH_PREFIX)).toBe(true);
    expect(session.anonHash).not.toContain(session.token);

    const parsed = parseAnonCookieHeader(`foo=bar; canopy_save_session=${session.token}; theme=dark`);
    expect(parsed).toEqual(session);
    expect(parseAnonCookieHeader("canopy_save_session=not-hex")).toBeNull();

    const cookieHeader = buildSaveCookieHeader(session.token, "https://smarttools.example/api/saves");
    expect(cookieHeader).toContain("HttpOnly");
    expect(cookieHeader).toContain("SameSite=Lax");
    expect(cookieHeader).toContain("Path=/");
    expect(cookieHeader).toContain("Secure");

    const cleared = buildClearSaveCookieHeader("https://smarttools.example/api/saves/claim");
    expect(cleared).toContain("Max-Age=0");
  });

  test("enforces same-origin writes including behind a reverse proxy", () => {
    const sameOriginReq = new Request("https://smarttools.example/api/saves", {
      method: "POST",
      headers: { origin: "https://smarttools.example", "sec-fetch-site": "same-origin" },
    });
    expect(() => assertSameOriginWrite(sameOriginReq)).not.toThrow();

    // Reverse-proxied standalone Next.js container: internal request.url differs from public Host/Origin.
    const proxiedReq = new Request("http://0.0.0.0:3000/api/saves", {
      method: "POST",
      headers: {
        host: "smarttools.lol",
        origin: "https://smarttools.lol",
        "sec-fetch-site": "same-origin",
      },
    });
    expect(() => assertSameOriginWrite(proxiedReq)).not.toThrow();

    const crossOriginReq = new Request("http://0.0.0.0:3000/api/saves", {
      method: "POST",
      headers: {
        host: "smarttools.lol",
        origin: "https://evil.example",
        "sec-fetch-site": "cross-site",
      },
    });
    expect(() => assertSameOriginWrite(crossOriginReq)).toThrow(ToolSaveSessionError);
  });
});
