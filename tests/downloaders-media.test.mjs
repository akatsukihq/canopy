import { beforeEach, describe, expect, test } from "vitest";
import { fileStreamResponse, safeRangeHeader, sanitizeDownloadFilename } from "../lib/downloaders/mediaProxy.ts";
import {
  clearMediaCapabilityStore,
  issueMediaCapability,
  signSegmentUrl,
  verifyMediaCapability,
  verifySegmentSignature,
} from "../lib/downloaders/mediaTokens.ts";
import { extractClientIp } from "../lib/rateLimit.ts";

beforeEach(() => {
  clearMediaCapabilityStore();
});

describe("Cloudflare client IP", () => {
  test("prefers CF-Connecting-IP over forwarded headers", () => {
    const headers = new Headers({
      "cf-connecting-ip": "203.0.113.42",
      "x-forwarded-for": "198.51.100.7, 10.0.0.1",
    });
    expect(extractClientIp(headers)).toBe("203.0.113.42");
  });
});

describe("HMAC capability tokens", () => {
  const env = { DOWNLOADER_SIGNING_SECRET: "test-signing-secret-at-least-32-chars" };
  const IP = "203.0.113.5";

  test("verifies valid IP-bound tokens and rejects tampering, wrong IP, or expiry", () => {
    const { token } = issueMediaCapability(
      {
        upstreamUrl: "https://d.terabox.com/file/sample.mp4",
        cookieHeader: "ndus=testcookievalue123456",
        fileName: "sample.mp4",
        mime: "video/mp4",
        sizeBytes: 1024,
        clientIp: "203.0.113.5",
        mode: "stream",
      },
      { now: 1_000, ttlMs: 60_000, env },
    );

    const valid = verifyMediaCapability(token, "203.0.113.5", { now: 10_000, env });
    expect(valid.ok).toBe(true);

    const wrongIp = verifyMediaCapability(token, "203.0.113.99", { now: 10_000, env });
    expect(wrongIp).toMatchObject({ ok: false, code: "INVALID_TOKEN" });

    const tampered = verifyMediaCapability(`${token}x`, "203.0.113.5", { now: 10_000, env });
    expect(tampered).toMatchObject({ ok: false, code: "INVALID_TOKEN" });

    const expired = verifyMediaCapability(token, "203.0.113.5", { now: 62_000, env });
    expect(expired).toMatchObject({ ok: false, code: "TOKEN_EXPIRED" });
  });

  test("segment signatures are bound to URL, client IP, and expiry", () => {
    const url = "https://v4.freeterabox.com/seg/0.ts";
    const { s, e } = signSegmentUrl(url, IP, 60_000, { env });
    expect(verifySegmentSignature(url, IP, e, s, { now: 1_000, env })).toEqual({ ok: true });
    expect(verifySegmentSignature(`${url}?x=1`, IP, e, s, { now: 1_000, env })).toMatchObject({
      ok: false,
      code: "INVALID_TOKEN",
    });
    expect(verifySegmentSignature(url, "198.51.100.1", e, s, { now: 1_000, env })).toMatchObject({
      ok: false,
      code: "INVALID_TOKEN",
    });
    expect(verifySegmentSignature(url, IP, e + 1, s, { now: 1_000, env })).toMatchObject({
      ok: false,
      code: "INVALID_TOKEN",
    });
    expect(verifySegmentSignature(url, IP, e, s, { now: 60_000, env })).toMatchObject({
      ok: false,
      code: "TOKEN_EXPIRED",
    });
  });
});

describe("media proxy helpers", () => {
  test("only plain byte ranges are forwarded", () => {
    expect(safeRangeHeader("bytes=0-99")).toBe("bytes=0-99");
    expect(safeRangeHeader("bytes=0-99,200-300")).toBeNull();
    expect(safeRangeHeader(null)).toBeNull();
  });

  test("download filenames cannot break out of the header", () => {
    expect(sanitizeDownloadFilename('a"\r\nb/c.mp4').ascii).toBe("a___b_c.mp4");
  });

  test("file responses use the trusted mime, sandbox non-PDF media, and carry range headers", () => {
    const upstream = new Response("x", {
      status: 206,
      headers: { "content-range": "bytes 0-0/9", "content-length": "1" },
    });
    const response = fileStreamResponse(upstream, "GET", { mime: "video/mp4", fileName: "v.mp4", download: true });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-type")).toBe("video/mp4");
    expect(response.headers.get("content-security-policy")).toContain("sandbox");
    expect(response.headers.get("content-disposition")).toContain("attachment");
    expect(response.headers.get("content-range")).toBe("bytes 0-0/9");
  });
});
