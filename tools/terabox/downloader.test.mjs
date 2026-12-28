import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  classifyTeraBoxFile,
  isSafeUpstreamUrl,
  normalizeTeraBoxShareUrl,
  validateTeraBoxShareUrl,
} from "./contracts.ts";
import {
  clearMediaCapabilityStore,
  issueMediaCapability,
  verifyMediaCapability,
} from "../../lib/downloaders/mediaTokens.ts";
import {
  clearTeraBoxResolverCaches,
  extractPageTokens,
  isFirstPartyTeraBoxHost,
  parseConfiguredCookies,
  resolveTeraBoxShare,
  TeraBoxResolverError,
} from "./resolver.ts";
import { handleTeraBoxMediaRequest, handleTeraBoxSegmentRequest } from "./proxy.ts";

const toolAccess = vi.hoisted(() => ({ available: true }));
vi.mock("../../lib/downloaders/toolAccess.ts", async (importOriginal) => ({
  ...(await importOriginal()),
  isDownloaderToolAvailable: async (toolId) => toolId === "downloaders.terabox" && toolAccess.available,
}));

beforeEach(() => {
  toolAccess.available = true;
  clearMediaCapabilityStore();
  clearTeraBoxResolverCaches();
});

test("TeraBox streaming routes return the TeraBox-shaped 404 when the tool is disabled", async () => {
  toolAccess.available = false;
  const media = await import("../../app/api/downloads/terabox/media/[token]/route.ts");
  const segment = await import("../../app/api/downloads/terabox/segment/route.ts");
  const responses = [
    await media.GET(new Request("https://app.test/api/downloads/terabox/media/x"), {
      params: Promise.resolve({ token: "x" }),
    }),
    await segment.GET(new Request("https://app.test/api/downloads/terabox/segment")),
    await segment.HEAD(new Request("https://app.test/api/downloads/terabox/segment", { method: "HEAD" })),
  ];
  for (const response of responses) {
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ code: "TOOL_UNAVAILABLE", error: "This tool is not available." });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("TeraBox URL validation and file classification", () => {
  test("accepts known TeraBox mirror share links and rejects unrelated hosts", () => {
    expect(validateTeraBoxShareUrl("https://1024terabox.com/s/1abcDEF_123")).toBeNull();
    expect(validateTeraBoxShareUrl("https://www.terabox.app/sharing/link?surl=abcDEF123")).toBeNull();
    expect(normalizeTeraBoxShareUrl("http://terabox.com/s/1abcDEF123#frag")).toEqual({
      url: "https://terabox.com/s/1abcDEF123",
      shareKey: "1abcDEF123",
    });

    expect(validateTeraBoxShareUrl("https://example.com/s/1abcDEF123")).toContain("TeraBox share link");
    expect(validateTeraBoxShareUrl("https://terabox.com/about")).toContain("does not look like");
    expect(validateTeraBoxShareUrl("https://terabox.com:8443/s/1abcDEF123")).toContain("port");
    expect(validateTeraBoxShareUrl("javascript:alert(1)")).toContain("http://");
  });

  test("classifies inline-playable vs download-only files clearly", () => {
    expect(classifyTeraBoxFile("clip.mp4")).toMatchObject({
      kind: "video",
      mime: "video/mp4",
      playableInline: true,
    });
    expect(classifyTeraBoxFile("movie.mkv")).toMatchObject({
      kind: "video",
      playableInline: false,
    });
    expect(classifyTeraBoxFile("report.pdf")).toMatchObject({
      kind: "pdf",
      mime: "application/pdf",
      playableInline: true,
    });
    expect(classifyTeraBoxFile("archive.zip")).toMatchObject({
      kind: "other",
      playableInline: false,
    });
  });

  test("classifies text, subtitle, data and code files as plain-text previews", () => {
    for (const name of [
      "notes.txt",
      "README.md",
      "data.json",
      "table.csv",
      "app.log",
      "subs.srt",
      "page.html",
      "main.py",
    ]) {
      expect(classifyTeraBoxFile(name)).toMatchObject({
        kind: "text",
        mime: "text/plain; charset=utf-8",
        playableInline: true,
        inlineHint: null,
      });
    }
    expect(classifyTeraBoxFile("song.mp3")).toMatchObject({ kind: "audio", playableInline: true });
    expect(classifyTeraBoxFile("photo.JPG")).toMatchObject({ kind: "image", extension: "jpg", playableInline: true });
    expect(classifyTeraBoxFile("logo.svg")).toMatchObject({ kind: "other", playableInline: false });
  });
});

describe("HMAC capability tokens and upstream safety", () => {
  const env = { DOWNLOADER_SIGNING_SECRET: "test-signing-secret-at-least-32-chars" };

  test("blocks private IPs, localhost, HTTP, and non-TeraBox hosts", () => {
    expect(isSafeUpstreamUrl("https://d.terabox.com/file/1")).toBe(true);
    expect(isSafeUpstreamUrl("https://data.1024terabox.com/file/1")).toBe(true);
    expect(isSafeUpstreamUrl("http://d.terabox.com/file/1")).toBe(false);
    expect(isSafeUpstreamUrl("https://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isSafeUpstreamUrl("https://localhost/secret")).toBe(false);
    expect(isSafeUpstreamUrl("https://attacker.example/steal")).toBe(false);
  });
});

describe("TeraBox resolver and streaming proxy", () => {
  const env = {
    TERABOX_COOKIES: "ndus=demo_cookie_token_1\nndus=demo_cookie_token_2",
    DOWNLOADER_SIGNING_SECRET: "test-signing-secret-at-least-32-chars",
  };

  test("parses full browser Cookie headers, multiple cookies, and bare values", () => {
    expect(
      parseConfiguredCookies({
        TERABOX_COOKIE: "Cookie: browserid=abc,123; lang=en; csrfToken=xyz; ndus=tok123",
      }),
    ).toEqual(["browserid=abc,123; lang=en; csrfToken=xyz; ndus=tok123"]);

    expect(
      parseConfiguredCookies({
        TERABOX_COOKIES: "lang=en; ndus=abc12345||baretoken123456",
      }),
    ).toEqual(["lang=en; ndus=abc12345", "ndus=baretoken123456"]);

    expect(
      extractPageTokens(`fn%28%22TOKEN1234567890ABCDEF%22%29 dp-logid=9988776655& "bdstoken":"BDS987654321"`),
    ).toEqual({
      jsToken: "TOKEN1234567890ABCDEF",
      logid: "9988776655",
      bdstoken: "BDS987654321",
    });
  });

  test("fails closed with NOT_CONFIGURED when TERABOX_COOKIES is empty", async () => {
    await expect(
      resolveTeraBoxShare({
        url: "https://1024terabox.com/s/1abcDEF123",
        clientIp: "203.0.113.5",
        env: { TERABOX_COOKIES: "" },
      }),
    ).rejects.toMatchObject({ code: "NOT_CONFIGURED", status: 503 });
  });

  test("resolves files, mints signed stream/download URLs, and proxies HTTP Range streams safely", async () => {
    const fakeFetch = async (input, init) => {
      const target = String(input);
      if (target === "https://1024terabox.com/s/1abcDEF123") {
        return new Response(
          `<html><script>fn%28%22JSTOKEN9876543210ABCDEF%22%29 dp-logid=1234567890& "bdstoken":"BDS12345678"</script></html>`,
          { status: 200, headers: { "Content-Type": "text/html" } },
        );
      }
      if (target.startsWith("https://1024terabox.com/api/shorturlinfo?")) {
        return Response.json({
          errno: 0,
          list: [
            {
              fs_id: "55501",
              server_filename: "demo-video.mp4",
              path: "/demo-video.mp4",
              size: "1048576",
              isdir: 0,
              dlink: "https://d.terabox.com/file/55501",
              thumbs: { url3: "https://data.teraboxcdn.com/thumb/55501.jpg" },
            },
            {
              fs_id: "55502",
              server_filename: "raw-movie.mkv",
              path: "/raw-movie.mkv",
              size: "2097152",
              isdir: 0,
              dlink: "https://d.terabox.com/file/55502",
              thumbs: { url3: "https://data.terabox.com/thumbnail/55502?size=c360_u270" },
            },
          ],
        });
      }
      if (target === "https://d.terabox.com/file/55501") {
        const range = new Headers(init?.headers).get("range");
        expect(range).toBe("bytes=0-3");
        return new Response("MP4!", {
          status: 206,
          headers: {
            "Content-Type": "video/mp4",
            "Content-Range": "bytes 0-3/1048576",
            "Content-Length": "4",
          },
        });
      }
      return new Response("Not found", { status: 404 });
    };

    const resolved = await resolveTeraBoxShare({
      url: "https://1024terabox.com/s/1abcDEF123",
      clientIp: "203.0.113.5",
      env,
      fetchImpl: fakeFetch,
    });

    expect(resolved.fileCount).toBe(2);
    expect(resolved.files[0]).toMatchObject({
      name: "demo-video.mp4",
      kind: "video",
      playableInline: true,
    });
    expect(resolved.files[0]?.streamUrl).toMatch(/^\/api\/downloads\/terabox\/media\//);
    // Thumbnails are returned as the raw HTTPS CDN URL, not a proxy token.
    expect(resolved.files[0]?.thumbnailUrl).toBe("https://data.teraboxcdn.com/thumb/55501.jpg");
    // data.terabox.com resets TLS on some networks, so it is swapped for the identical data.terabox.app host.
    expect(resolved.files[1]?.thumbnailUrl).toBe("https://data.terabox.app/thumbnail/55502?size=c360_u270");
    expect(resolved.files[1]).toMatchObject({
      name: "raw-movie.mkv",
      playableInline: false,
      streamUrl: null,
    });

    // Extract minted token and exercise Range streaming through handleTeraBoxMediaRequest.
    const streamToken = decodeURIComponent(resolved.files[0].streamUrl.split("/").pop());
    const streamResponse = await handleTeraBoxMediaRequest({
      token: streamToken,
      clientIp: "203.0.113.5",
      method: "GET",
      rangeHeader: "bytes=0-3",
      signal: new AbortController().signal,
      env,
      fetchImpl: fakeFetch,
    });

    expect(streamResponse.status).toBe(206);
    expect(streamResponse.headers.get("content-range")).toBe("bytes 0-3/1048576");
    expect(streamResponse.headers.get("content-disposition")).toContain("inline;");
    expect(await streamResponse.text()).toBe("MP4!");
  });

  test("maps TeraBox verification and password errors cleanly and blocks unsafe redirects", async () => {
    const verifyFetch = async (input) => {
      const target = String(input);
      if (target.includes("/api/shorturlinfo")) {
        return Response.json({ errno: 4000020, errmsg: "need verify" });
      }
      return new Response(`fn%28%22JSTOKEN9876543210ABCDEF%22%29 dp-logid=1234567890&`, { status: 200 });
    };

    await expect(
      resolveTeraBoxShare({
        url: "https://1024terabox.com/s/1abcDEF123",
        clientIp: "203.0.113.5",
        env,
        fetchImpl: verifyFetch,
      }),
    ).rejects.toMatchObject({ code: "VERIFICATION_REQUIRED", status: 403 });

    // SSRF redirect protection on media proxy
    const { token } = issueMediaCapability(
      {
        upstreamUrl: "https://d.terabox.com/file/ssrf",
        cookieHeader: "ndus=demo_cookie_token_1",
        fileName: "video.mp4",
        mime: "video/mp4",
        sizeBytes: 100,
        clientIp: "203.0.113.5",
        mode: "download",
      },
      { env },
    );

    const maliciousRedirectFetch = async () =>
      new Response(null, {
        status: 302,
        headers: { Location: "http://169.254.169.254/latest/meta-data" },
      });

    const blocked = await handleTeraBoxMediaRequest({
      token,
      clientIp: "203.0.113.5",
      method: "GET",
      rangeHeader: null,
      signal: new AbortController().signal,
      env,
      fetchImpl: maliciousRedirectFetch,
    });
    expect(blocked.status).toBe(502);
  });

  test("treats a shorturlinfo failure reported in code instead of errno as verification required", async () => {
    const codeFetch = async (input) => {
      const target = String(input);
      if (target.includes("/api/shorturlinfo")) {
        return Response.json({ code: 460020, errmsg: "need verify" });
      }
      return new Response(`fn%28%22JSTOKEN9876543210ABCDEF%22%29 dp-logid=1234567890&`, { status: 200 });
    };

    await expect(
      resolveTeraBoxShare({
        url: "https://1024terabox.com/s/1abcDEF123",
        clientIp: "203.0.113.5",
        env,
        fetchImpl: codeFetch,
      }),
    ).rejects.toMatchObject({ code: "VERIFICATION_REQUIRED", status: 403 });
  });

  test("carries Set-Cookie across redirects, upgrades http TeraBox redirects, and falls back on mirror redirect loops", async () => {
    const cookieJarFetch = async (input, init) => {
      const target = String(input);
      const cookie = new Headers(init?.headers).get("cookie") ?? "";

      // Mirror emits http:// redirect to allowed TeraBox host and sets a cookie required on the next hop.
      if (target === "https://teraboxapp.com/s/1abcDEF123") {
        return new Response(null, {
          status: 302,
          headers: {
            Location: "http://www.1024terabox.com/sharing/link?surl=abcDEF123",
            "Set-Cookie": "shareRedirectDomain=terabox.app; path=/",
          },
        });
      }
      if (target === "https://www.1024terabox.com/sharing/link?surl=abcDEF123") {
        if (!cookie.includes("shareRedirectDomain=terabox.app")) {
          return new Response(null, {
            status: 302,
            headers: { Location: target },
          });
        }
        return new Response(`fn%28%22JSTOKEN9876543210ABCDEF%22%29 dp-logid=1234567890&`, {
          status: 200,
          headers: { "Set-Cookie": "csrfToken=fresh_csrf_token; path=/" },
        });
      }
      if (target.startsWith("https://www.1024terabox.com/api/shorturlinfo?")) {
        expect(cookie).toContain("csrfToken=fresh_csrf_token");
        expect(cookie).toContain("ndus=demo_cookie_token_");
        return Response.json({
          errno: 0,
          list: [
            {
              fs_id: "777",
              server_filename: "clip.mp4",
              path: "/clip.mp4",
              size: "2048",
              isdir: 0,
              dlink: "https://d.terabox.com/file/777",
            },
          ],
        });
      }
      return new Response("Not found", { status: 404 });
    };

    const resolved = await resolveTeraBoxShare({
      url: "https://teraboxapp.com/s/1abcDEF123",
      clientIp: "203.0.113.5",
      env,
      fetchImpl: cookieJarFetch,
    });
    expect(resolved.fileCount).toBe(1);
    expect(resolved.files[0]?.name).toBe("clip.mp4");

    // Looping mirror falls back to canonical www.terabox.app/sharing/link?surl=...
    const loopingMirrorFetch = async (input) => {
      const target = String(input);
      if (target === "https://teraboxlink.com/s/1loopKey123") {
        return new Response(null, { status: 302, headers: { Location: target } });
      }
      if (target === "https://www.terabox.app/sharing/link?surl=loopKey123") {
        return new Response(`fn%28%22JSTOKEN9876543210ABCDEF%22%29`, { status: 200 });
      }
      if (target.startsWith("https://www.terabox.app/api/shorturlinfo?")) {
        return Response.json({
          errno: 0,
          list: [
            {
              fs_id: "888",
              server_filename: "fallback.mp4",
              path: "/fallback.mp4",
              size: "4096",
              isdir: 0,
              dlink: "https://d.terabox.com/file/888",
            },
          ],
        });
      }
      return new Response("Not found", { status: 404 });
    };

    const fallbackResolved = await resolveTeraBoxShare({
      url: "https://teraboxlink.com/s/1loopKey123",
      clientIp: "203.0.113.5",
      env,
      fetchImpl: loopingMirrorFetch,
    });
    expect(fallbackResolved.files[0]?.name).toBe("fallback.mp4");
  });
});

describe("TeraBox hardening", () => {
  const env = {
    TERABOX_COOKIE: "ndus=operator_ndus_value",
    DOWNLOADER_SIGNING_SECRET: "test-signing-secret-at-least-32-chars",
  };
  const PAGE_HTML = `fn%28%22JSTOKEN9876543210ABCDEF%22%29 dp-logid=1234567890&`;
  const fileEntry = (id, name = `file-${id}.mp4`) => ({
    fs_id: id,
    server_filename: name,
    path: `/${name}`,
    size: "10",
    isdir: 0,
    dlink: `https://d.terabox.com/file/${id}`,
  });
  const setCookies = (...values) => {
    const headers = new Headers();
    for (const value of values) headers.append("set-cookie", value);
    return headers;
  };
  const tokenOf = (url) => decodeURIComponent(url.split("/").pop());

  test("drops cookie entries without ndus and prefixes bare ndus values even when they contain '='", () => {
    expect(parseConfiguredCookies({ TERABOX_COOKIE: "AbCdEf123+/xyz==" })).toEqual(["ndus=AbCdEf123+/xyz=="]);
    expect(parseConfiguredCookies({ TERABOX_COOKIE: "ndus=abc12345; lang=en" })).toEqual(["ndus=abc12345; lang=en"]);
    expect(parseConfiguredCookies({ TERABOX_COOKIE: "lang=en; csrfToken=xyz" })).toEqual([]);
    expect(parseConfiguredCookies({ TERABOX_COOKIE: "short" })).toEqual([]);
    expect(parseConfiguredCookies({ TERABOX_COOKIE: "has space token" })).toEqual([]);
  });

  test("only TeraBox first-party hosts are eligible for the session cookie", () => {
    expect(isFirstPartyTeraBoxHost("www.terabox.app")).toBe(true);
    expect(isFirstPartyTeraBoxHost("d.terabox.com")).toBe(true);
    expect(isFirstPartyTeraBoxHost("www.1024tera.com")).toBe(true);
    expect(isFirstPartyTeraBoxHost("d.baidupcs.com")).toBe(false);
    expect(isFirstPartyTeraBoxHost("bucket.bcebos.com")).toBe(false);
    expect(isFirstPartyTeraBoxHost("data.teraboxcdn.com")).toBe(false);
    expect(isFirstPartyTeraBoxHost("evilterabox.com")).toBe(false);
  });

  test("follows the real teraboxapp → http 1024terabox → terabox.app chain with a merged cookie jar", async () => {
    const seen = [];
    const chainFetch = async (input, init) => {
      const target = String(input);
      const cookie = new Headers(init?.headers).get("cookie") ?? "";
      seen.push({ target, cookie });
      if (target === "https://teraboxapp.com/s/1chainKey9") {
        return new Response(null, {
          status: 302,
          headers: (() => {
            const h = setCookies("PANWEB=1; path=/", "ndus=upstream_override; path=/");
            h.set("location", "http://www.1024terabox.com/s/1chainKey9");
            return h;
          })(),
        });
      }
      if (target === "https://www.1024terabox.com/s/1chainKey9") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://www.terabox.app/sharing/link?surl=chainKey9" },
        });
      }
      if (target === "https://www.terabox.app/sharing/link?surl=chainKey9") {
        return new Response(PAGE_HTML, { status: 200, headers: setCookies("csrfToken=csrf1; path=/", "TSID=t1") });
      }
      if (target.startsWith("https://www.terabox.app/api/shorturlinfo?")) {
        expect(new URL(target).searchParams.get("shorturl")).toBe("1chainKey9");
        return Response.json({ errno: 0, list: [fileEntry("1")] });
      }
      return new Response("Not found", { status: 404 });
    };

    const resolved = await resolveTeraBoxShare({
      url: "https://teraboxapp.com/s/1chainKey9",
      clientIp: "203.0.113.5",
      env,
      fetchImpl: chainFetch,
    });
    expect(resolved.fileCount).toBe(1);
    expect(resolved.shareKey).toBe("chainKey9");

    const listCall = seen.find((call) => call.target.includes("/api/shorturlinfo"));
    expect(listCall.cookie).toContain("ndus=operator_ndus_value");
    expect(listCall.cookie).not.toContain("upstream_override");
    expect(listCall.cookie).toContain("PANWEB=1");
    expect(listCall.cookie).toContain("csrfToken=csrf1");
    expect(listCall.cookie).toContain("TSID=t1");
  });

  test("keeps ?surl= share keys unchanged even when they start with 1", async () => {
    let listedKey = null;
    const fetchImpl = async (input) => {
      const target = String(input);
      if (target.includes("/api/shorturlinfo")) {
        listedKey = new URL(target).searchParams.get("shorturl");
        return Response.json({ errno: 0, list: [fileEntry("2")] });
      }
      return new Response(PAGE_HTML, { status: 200 });
    };
    await resolveTeraBoxShare({
      url: "https://www.terabox.app/sharing/link?surl=1queryKey7",
      clientIp: "203.0.113.5",
      env,
      fetchImpl,
    });
    // shorturlinfo takes the "1"-prefixed form of the ?surl= key.
    expect(listedKey).toBe("11queryKey7");
  });

  test("stops redirect loops and redirect storms with a cookie hint and logs hops without queries", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const loopFetch = async (input) => new Response(null, { status: 302, headers: { location: String(input) } });

    const loopError = await resolveTeraBoxShare({
      url: "https://teraboxlink.com/s/1loopKey123",
      clientIp: "203.0.113.5",
      env,
      fetchImpl: loopFetch,
    }).catch((error) => error);
    expect(loopError).toBeInstanceOf(TeraBoxResolverError);
    expect(loopError).toMatchObject({ code: "UPSTREAM_FAILED", status: 502, retryable: false });
    expect(loopError.message).toMatch(/cookie may be expired/i);

    let counter = 0;
    const stormFetch = async () => {
      counter += 1;
      return new Response(null, {
        status: 302,
        headers: { location: `https://www.terabox.app/sharing/link?surl=stormKey&n=${counter}` },
      });
    };
    await expect(
      resolveTeraBoxShare({
        url: "https://www.terabox.app/sharing/link?surl=stormKey",
        clientIp: "203.0.113.5",
        env,
        fetchImpl: stormFetch,
      }),
    ).rejects.toMatchObject({ code: "UPSTREAM_FAILED", retryable: false });

    expect(warn).toHaveBeenCalled();
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain("www.terabox.app/sharing/link");
    expect(logged).not.toContain("?");
    expect(logged).not.toContain("surl=");
    expect(logged).not.toContain("operator_ndus_value");
  });

  test("caps share API calls per resolve while keeping collected files", async () => {
    let listCalls = 0;
    const folders = (prefix) =>
      Array.from({ length: 49 }, (_, i) => ({ isdir: 1, path: `${prefix}/d${i}`, server_filename: `d${i}` }));
    const fetchImpl = async (input) => {
      const target = String(input);
      if (target.includes("/share/list") || target.includes("/api/shorturlinfo")) {
        listCalls += 1;
        const dir = new URL(target).searchParams.get("dir") ?? "";
        return Response.json({ errno: 0, list: dir ? folders(dir) : [fileEntry("3"), ...folders("")] });
      }
      return new Response(PAGE_HTML, { status: 200 });
    };
    const resolved = await resolveTeraBoxShare({
      url: "https://1024terabox.com/s/1capKey123",
      clientIp: "203.0.113.5",
      env,
      fetchImpl,
    });
    expect(listCalls).toBe(10);
    expect(resolved.fileCount).toBe(1);
  });

  test("media proxy sends the cookie only to first-party hosts and upgrades http redirects", async () => {
    const { token } = issueMediaCapability(
      {
        upstreamUrl: "https://d.terabox.com/file/cdn",
        cookieHeader: "ndus=operator_ndus_value",
        fileName: "clip.mp4",
        mime: "video/mp4",
        sizeBytes: 4,
        clientIp: "203.0.113.5",
        mode: "download",
      },
      { env },
    );
    const calls = [];
    const fetchImpl = async (input, init) => {
      const target = String(input);
      calls.push({ target, cookie: new Headers(init?.headers).get("cookie") });
      if (target === "https://d.terabox.com/file/cdn") {
        return new Response(null, { status: 302, headers: { location: "http://x.baidupcs.com/file/cdn" } });
      }
      return new Response("data", { status: 200 });
    };
    const response = await handleTeraBoxMediaRequest({
      token,
      clientIp: "203.0.113.5",
      method: "GET",
      rangeHeader: null,
      signal: new AbortController().signal,
      env,
      fetchImpl,
    });
    expect(response.status).toBe(200);
    expect(calls).toEqual([
      { target: "https://d.terabox.com/file/cdn", cookie: "ndus=operator_ndus_value" },
      { target: "https://x.baidupcs.com/file/cdn", cookie: null },
    ]);
  });

  test("media responses ignore upstream Content-Type, sandbox non-PDF media, and keep SVG download-only", async () => {
    expect(classifyTeraBoxFile("vector.svg")).toMatchObject({ playableInline: false, mime: "image/svg+xml" });

    const serve = async (record, upstreamType) => {
      const { token } = issueMediaCapability(
        {
          upstreamUrl: "https://d.terabox.com/file/x",
          cookieHeader: "ndus=v",
          sizeBytes: 4,
          clientIp: "203.0.113.5",
          ...record,
        },
        { env },
      );
      return handleTeraBoxMediaRequest({
        token,
        clientIp: "203.0.113.5",
        method: "GET",
        rangeHeader: null,
        signal: new AbortController().signal,
        env,
        fetchImpl: async () => new Response("<script>", { status: 200, headers: { "Content-Type": upstreamType } }),
      });
    };

    const stream = await serve({ fileName: "a.mp4", mime: "video/mp4", mode: "stream" }, "text/html");
    expect(stream.headers.get("content-type")).toBe("video/mp4");
    expect(stream.headers.get("content-security-policy")).toContain("sandbox");

    const download = await serve(
      { fileName: "a.bin", mime: "application/octet-stream", mode: "download" },
      "text/html",
    );
    expect(download.headers.get("content-type")).toBe("application/octet-stream");
    expect(download.headers.get("content-security-policy")).toContain("sandbox");

    const pdf = await serve({ fileName: "a.pdf", mime: "application/pdf", mode: "stream" }, "text/html");
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(pdf.headers.get("content-security-policy")).toBeNull();
  });
});

describe("TeraBox shorturlinfo listing and HLS playback", () => {
  const env = {
    TERABOX_COOKIE: "ndus=operator_ndus_value",
    DOWNLOADER_SIGNING_SECRET: "test-signing-secret-at-least-32-chars",
  };
  const PAGE_HTML = `fn%28%22JSTOKEN9876543210ABCDEF%22%29 dp-logid=1234567890&`;
  const IP = "203.0.113.5";
  const tokenOf = (url) => decodeURIComponent(url.split("/").pop());
  const mediaRequest = (token, fetchImpl, extra = {}) =>
    handleTeraBoxMediaRequest({
      token,
      clientIp: IP,
      method: "GET",
      rangeHeader: null,
      signal: new AbortController().signal,
      env,
      fetchImpl,
      ...extra,
    });
  const PLAYLIST = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    '#EXT-X-KEY:METHOD=AES-128,URI="https://v4.freeterabox.com/key?k=1"',
    "#EXTINF:10,",
    "https://v4.freeterabox.com/seg/0.ts?sig=abc",
    "#EXTINF:10,",
    "seg/1.ts",
    "#EXTINF:10,",
    "https://evil.example/seg/2.ts",
    "#EXT-X-ENDLIST",
  ].join("\n");

  // Share page redirects to dm.terabox.app; root comes from shorturlinfo (no dlink), a subfolder from /share/list.
  const shareFetch =
    (calls, playlistBody = PLAYLIST) =>
    async (input, init) => {
      const target = String(input);
      const headers = new Headers(init?.headers);
      calls.push({ target, cookie: headers.get("cookie"), range: headers.get("range") });
      if (target === "https://terabox.com/s/1hlsKey123") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://dm.terabox.app/sharing/link?surl=hlsKey123" },
        });
      }
      if (target === "https://dm.terabox.app/sharing/link?surl=hlsKey123") {
        return new Response(PAGE_HTML, { status: 200, headers: { "set-cookie": "browserid=BID123; path=/" } });
      }
      if (target.startsWith("https://dm.terabox.app/api/shorturlinfo?")) {
        return Response.json({
          errno: 0,
          shareid: 4455667788,
          uk: 1122,
          uk_str: "1122",
          list: [
            { fs_id: 777, server_filename: "movie.mkv", path: "/movie.mkv", size: "5000", isdir: 0, category: 1 },
            { fs_id: 778, server_filename: "notes.pdf", path: "/notes.pdf", size: "10", isdir: 0, category: 4 },
            { fs_id: 779, server_filename: "Extras", path: "/Extras", isdir: 1 },
          ],
        });
      }
      if (target.startsWith("https://dm.terabox.app/share/list?")) {
        expect(new URL(target).searchParams.get("dir")).toBe("/Extras");
        return Response.json({
          errno: 0,
          list: [
            {
              fs_id: 780,
              server_filename: "bonus.mp4",
              path: "/Extras/bonus.mp4",
              size: "20",
              isdir: 0,
              dlink: "https://d.terabox.com/file/780",
            },
          ],
        });
      }
      if (target.startsWith("https://dm.terabox.app/share/streaming?")) {
        return new Response(playlistBody, { status: 200, headers: { "Content-Type": "application/x-mpegURL" } });
      }
      if (target.startsWith("https://v4.freeterabox.com/seg/0.ts")) {
        return new Response("TSDATA", {
          status: 206,
          headers: { "Content-Type": "text/html", "Content-Range": "bytes 0-5/100", "Content-Length": "6" },
        });
      }
      return new Response("Not found", { status: 404 });
    };

  test("lists the root via shorturlinfo on the final page host and mints HLS links for videos without dlink", async () => {
    const calls = [];
    const resolved = await resolveTeraBoxShare({
      url: "https://terabox.com/s/1hlsKey123",
      clientIp: IP,
      env,
      fetchImpl: shareFetch(calls),
    });

    const infoCall = calls.find((call) => call.target.includes("/api/shorturlinfo"));
    expect(new URL(infoCall.target).searchParams.get("shorturl")).toBe("1hlsKey123");
    expect(infoCall.cookie).toContain("browserid=BID123");

    const byName = Object.fromEntries(resolved.files.map((file) => [file.name, file]));
    expect(resolved.fileCount).toBe(3);
    expect(byName["movie.mkv"]).toMatchObject({ downloadUrl: null, streamUrl: null });
    expect(byName["movie.mkv"].hlsUrl).toMatch(/^\/api\/downloads\/terabox\/media\//);
    expect(byName["notes.pdf"]).toMatchObject({ downloadUrl: null, streamUrl: null, hlsUrl: null });
    expect(byName["bonus.mp4"].downloadUrl).toMatch(/^\/api\/downloads\/terabox\/media\//);
    expect(byName["bonus.mp4"].streamUrl).toMatch(/^\/api\/downloads\/terabox\/media\//);
  });

  test("rewrites the signed HLS playlist to the segment proxy and rejects non-playlists", async () => {
    const calls = [];
    const resolved = await resolveTeraBoxShare({
      url: "https://terabox.com/s/1hlsKey123",
      clientIp: IP,
      env,
      fetchImpl: shareFetch(calls),
    });
    const hlsToken = tokenOf(resolved.files.find((file) => file.name === "movie.mkv").hlsUrl);

    const response = await mediaRequest(hlsToken, shareFetch(calls));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/vnd.apple.mpegurl");
    expect(response.headers.get("content-security-policy")).toContain("sandbox");

    const streamingCall = calls.find((call) => call.target.includes("/share/streaming"));
    const params = new URL(streamingCall.target).searchParams;
    expect(params.get("sign")).toMatch(/^[0-9a-f]{64}$/);
    expect(params.get("timestamp")).toMatch(/^\d{10}$/);
    expect(Object.fromEntries(["uk", "shareid", "fid", "type"].map((key) => [key, params.get(key)]))).toEqual({
      uk: "1122",
      shareid: "4455667788",
      fid: "777",
      type: "M3U8_AUTO_480",
    });
    expect(streamingCall.cookie).toContain("ndus=operator_ndus_value");

    const body = await response.text();
    expect(body.startsWith("#EXTM3U")).toBe(true);
    expect(body).not.toContain("evil.example");
    const proxied = body.split("\n").filter((line) => line.startsWith("/api/downloads/terabox/segment?"));
    const keyLine = body.split("\n").find((line) => line.startsWith("#EXT-X-KEY"));
    const keyTarget = /URI="([^"]+)"/.exec(keyLine)[1];
    const decode = (path) =>
      Buffer.from(new URL(path, "https://app.test").searchParams.get("u"), "base64url").toString();
    expect([...proxied, keyTarget].map(decode)).toEqual([
      "https://v4.freeterabox.com/seg/0.ts?sig=abc",
      "https://dm.terabox.app/share/seg/1.ts",
      "https://v4.freeterabox.com/key?k=1",
    ]);

    // Segment proxy: forwards Range, sends no cookie, forces video/mp2t.
    const segmentParams = new URL(proxied[0], "https://app.test").searchParams;
    const segmentCalls = [];
    const segment = await handleTeraBoxSegmentRequest({
      searchParams: segmentParams,
      clientIp: IP,
      method: "GET",
      rangeHeader: "bytes=0-5",
      signal: new AbortController().signal,
      env,
      fetchImpl: shareFetch(segmentCalls),
    });
    expect(segment.status).toBe(206);
    expect(segment.headers.get("content-type")).toBe("video/mp2t");
    expect(segment.headers.get("content-range")).toBe("bytes 0-5/100");
    expect(await segment.text()).toBe("TSDATA");
    expect(segmentCalls).toEqual([
      { target: "https://v4.freeterabox.com/seg/0.ts?sig=abc", cookie: null, range: "bytes=0-5" },
    ]);

    const otherIp = await handleTeraBoxSegmentRequest({
      searchParams: segmentParams,
      clientIp: "198.51.100.1",
      method: "GET",
      rangeHeader: null,
      signal: new AbortController().signal,
      env,
      fetchImpl: shareFetch([]),
    });
    expect(otherIp.status).toBe(403);

    const htmlResponse = await mediaRequest(hlsToken, shareFetch([], "<html>verify</html>"));
    expect(htmlResponse.status).toBe(502);
    expect(await htmlResponse.json()).toMatchObject({ code: "UPSTREAM_FAILED" });
  });

  test("HLS quality selects the upstream stream type and rejects unavailable qualities", async () => {
    const calls = [];
    const resolved = await resolveTeraBoxShare({
      url: "https://terabox.com/s/1hlsKey123",
      clientIp: IP,
      env,
      fetchImpl: shareFetch(calls),
    });
    const hlsToken = tokenOf(resolved.files.find((file) => file.name === "movie.mkv").hlsUrl);
    const typeOf = (list) =>
      new URL(list.filter((c) => c.target.includes("/share/streaming")).at(-1).target).searchParams.get("type");

    const low = [];
    expect((await mediaRequest(hlsToken, shareFetch(low), { quality: "360" })).status).toBe(200);
    expect(typeOf(low)).toBe("M3U8_AUTO_360");
    const def = [];
    await mediaRequest(hlsToken, shareFetch(def));
    expect(typeOf(def)).toBe("M3U8_AUTO_480");

    const premium = await mediaRequest(hlsToken, shareFetch([], JSON.stringify({ errno: 130 })));
    expect(premium.status).toBe(422);
    expect(await premium.json()).toMatchObject({ code: "QUALITY_UNAVAILABLE" });

    const route = await import("../../app/api/downloads/terabox/media/[token]/route.ts");
    const bad = await route.GET(new Request(`https://app.test/api/downloads/terabox/media/${hlsToken}?quality=1080`), {
      params: Promise.resolve({ token: hlsToken }),
    });
    expect(bad.status).toBe(400);
  });

  test("flags 30-second HLS previews of large files and supports HEAD", async () => {
    const calls = [];
    const resolved = await resolveTeraBoxShare({
      url: "https://terabox.com/s/1hlsKey123",
      clientIp: IP,
      env,
      fetchImpl: shareFetch(calls),
    });
    const hlsToken = tokenOf(resolved.files.find((file) => file.name === "movie.mkv").hlsUrl);
    const preview = ["#EXTM3U", ...Array(3).fill("#EXTINF:10,\nseg/x.ts"), "#EXT-X-ENDLIST"].join("\n");
    const forSize = (sizeBytes) => {
      const { id, expiresAtMs, ...record } = verifyMediaCapability(hlsToken, IP, { env }).record;
      return issueMediaCapability({ ...record, sizeBytes }, { env }).token;
    };
    const big = await mediaRequest(forSize(3 * 1024 ** 3), shareFetch([], preview));
    expect(big.headers.get("x-terabox-preview-seconds")).toBe("30");
    const small = await mediaRequest(forSize(10 * 1024 ** 2), shareFetch([], preview));
    expect(small.headers.get("x-terabox-preview-seconds")).toBeNull();
    const long = await mediaRequest(
      forSize(3 * 1024 ** 3),
      shareFetch([], preview.replaceAll("#EXTINF:10", "#EXTINF:100")),
    );
    expect(long.headers.get("x-terabox-preview-seconds")).toBeNull();

    const head = await mediaRequest(forSize(3 * 1024 ** 3), shareFetch([], preview), { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.body).toBeNull();
    expect(head.headers.get("x-terabox-preview-seconds")).toBe("30");
  });

  test("fetches missing dlinks in one signed sharedownload call and mints a preview stream for every viewable kind", async () => {
    const calls = [];
    const list = [
      { fs_id: 11, server_filename: "clip.webm", path: "/clip.webm", size: "100", isdir: 0, category: 1 },
      { fs_id: 12, server_filename: "photo.jpg", path: "/photo.jpg", size: "50", isdir: 0, category: 3 },
      { fs_id: 13, server_filename: "notes.txt", path: "/notes.txt", size: "5", isdir: 0, category: 4 },
      { fs_id: 14, server_filename: "song.mp3", path: "/song.mp3", size: "9", isdir: 0, category: 2 },
      { fs_id: 15, server_filename: "pack.zip", path: "/pack.zip", size: "7", isdir: 0, category: 6 },
    ];
    const fetchImpl = async (input, init) => {
      const target = String(input);
      calls.push({ target, method: init?.method ?? "GET", body: init?.body ? String(init.body) : null });
      if (target.includes("/api/shorturlinfo")) {
        return Response.json({
          errno: 0,
          shareid: 4455,
          uk: 1122,
          sign: "abcdef0123456789abcdef0123456789abcdef01",
          timestamp: 1766900000,
          randsk: "sek%2Bey",
          list,
        });
      }
      if (target.includes("/api/sharedownload")) {
        return Response.json({
          errno: 0,
          list: list.map((entry) => ({ fs_id: entry.fs_id, dlink: `https://d.terabox.app/file/${entry.fs_id}` })),
        });
      }
      return new Response(PAGE_HTML, { status: 200 });
    };

    const resolved = await resolveTeraBoxShare({
      url: "https://1024terabox.com/s/1dlinkKey1",
      clientIp: IP,
      env,
      fetchImpl,
    });

    const downloadCalls = calls.filter((call) => call.target.includes("/api/sharedownload"));
    expect(downloadCalls).toHaveLength(1);
    expect(downloadCalls[0].method).toBe("POST");
    const query = new URL(downloadCalls[0].target).searchParams;
    expect(query.get("sign")).toBe("abcdef0123456789abcdef0123456789abcdef01");
    expect(query.get("timestamp")).toBe("1766900000");
    const body = new URLSearchParams(downloadCalls[0].body);
    expect(body.get("fid_list")).toBe("[11,12,13,14,15]");
    expect(body.get("primaryid")).toBe("4455");
    expect(body.get("uk")).toBe("1122");
    expect(JSON.parse(body.get("extra"))).toEqual({ sekey: "sek+ey" });

    const byName = Object.fromEntries(resolved.files.map((file) => [file.name, file]));
    for (const name of ["clip.webm", "photo.jpg", "notes.txt", "song.mp3"]) {
      expect(byName[name].streamUrl, name).toMatch(/^\/api\/downloads\/terabox\/media\//);
      expect(byName[name].downloadUrl, name).toMatch(/^\/api\/downloads\/terabox\/media\//);
    }
    expect(byName["clip.webm"].hlsUrl).toMatch(/^\/api\/downloads\/terabox\/media\//);
    expect(byName["pack.zip"]).toMatchObject({ streamUrl: null, hlsUrl: null });
    expect(byName["pack.zip"].downloadUrl).toMatch(/^\/api\/downloads\/terabox\/media\//);

    // The text stream is served as sandboxed UTF-8 plain text with the requested range.
    const textFetch = async () =>
      new Response("hello", { status: 206, headers: { "Content-Type": "text/html", "Content-Range": "bytes 0-4/5" } });
    const textResponse = await mediaRequest(tokenOf(byName["notes.txt"].streamUrl), textFetch, {
      rangeHeader: "bytes=0-1048575",
    });
    expect(textResponse.status).toBe(206);
    expect(textResponse.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(textResponse.headers.get("content-security-policy")).toContain("sandbox");
    expect(await textResponse.text()).toBe("hello");
  });

  test("a failed sharedownload keeps the listing: files resolve without dlinks and videos keep HLS", async () => {
    const fetchImpl = async (input) => {
      const target = String(input);
      if (target.includes("/api/shorturlinfo")) {
        return Response.json({
          errno: 0,
          shareid: 4455,
          uk: 1122,
          sign: "abcdef0123456789abcdef0123456789abcdef01",
          timestamp: 1766900000,
          list: [{ fs_id: 21, server_filename: "a.mp4", path: "/a.mp4", size: "1", isdir: 0 }],
        });
      }
      if (target.includes("/api/sharedownload")) return Response.json({ errno: 113 });
      return new Response(PAGE_HTML, { status: 200 });
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const resolved = await resolveTeraBoxShare({
      url: "https://1024terabox.com/s/1dlinkKey2",
      clientIp: IP,
      env,
      fetchImpl,
    });
    warn.mockRestore();
    expect(resolved.files[0]).toMatchObject({ streamUrl: null, downloadUrl: null });
    expect(resolved.files[0].hlsUrl).toMatch(/^\/api\/downloads\/terabox\/media\//);
  });

  test("maps shorturlinfo dragdrop (460030) to verification required", async () => {
    const fetchImpl = async (input) =>
      String(input).includes("/api/shorturlinfo")
        ? Response.json({ errno: 460030, errmsg: "dragdrop" })
        : new Response(PAGE_HTML, { status: 200 });
    await expect(
      resolveTeraBoxShare({ url: "https://1024terabox.com/s/1dragKey12", clientIp: IP, env, fetchImpl }),
    ).rejects.toMatchObject({ code: "VERIFICATION_REQUIRED", status: 403 });
  });

  test("a verification wall on a subfolder keeps root files and only fails when nothing was collected", async () => {
    const folderFetch = (rootList) => async (input) => {
      const target = String(input);
      if (target.includes("/api/shorturlinfo")) return Response.json({ errno: 0, shareid: 1, uk: 2, list: rootList });
      if (target.includes("/share/list")) return Response.json({ errno: 460020, errmsg: "need verify" });
      return new Response(PAGE_HTML, { status: 200 });
    };
    const folder = { fs_id: 2, server_filename: "Folder", path: "/Folder", isdir: 1 };
    const file = { fs_id: 1, server_filename: "a.mp4", path: "/a.mp4", size: "1", isdir: 0 };

    const resolved = await resolveTeraBoxShare({
      url: "https://1024terabox.com/s/1foldKey12",
      clientIp: IP,
      env,
      fetchImpl: folderFetch([file, folder]),
    });
    expect(resolved.files.map((item) => item.name)).toEqual(["a.mp4"]);
    expect(resolved.files[0].hlsUrl).toMatch(/^\/api\/downloads\/terabox\/media\//);

    await expect(
      resolveTeraBoxShare({
        url: "https://1024terabox.com/s/1foldKey34",
        clientIp: IP,
        env,
        fetchImpl: folderFetch([folder]),
      }),
    ).rejects.toMatchObject({ code: "VERIFICATION_REQUIRED" });
  });
});

describe("TeraBox session and listing caches", () => {
  const env = {
    TERABOX_COOKIE: "ndus=operator_ndus_value",
    DOWNLOADER_SIGNING_SECRET: "test-signing-secret-at-least-32-chars",
  };
  const PAGE_HTML = `fn%28%22JSTOKEN9876543210ABCDEF%22%29 dp-logid=1234567890&`;
  const IP = "203.0.113.5";
  const fileEntry = (id) => ({
    fs_id: id,
    server_filename: `file-${id}.mp4`,
    path: `/file-${id}.mp4`,
    size: "10",
    isdir: 0,
    dlink: `https://d.terabox.com/file/${id}`,
  });

  // Share pages redirect to dm.terabox.com like the real site; shorturlinfo answers per `infoReply`.
  const cacheFetch =
    (calls, infoReply = () => Response.json({ errno: 0, list: [fileEntry("1")] })) =>
    async (input) => {
      const target = String(input);
      calls.push(target);
      const page = /^https:\/\/terabox\.com\/s\/1(\w+)$/.exec(target);
      if (page) {
        return new Response(null, {
          status: 302,
          headers: { location: `https://dm.terabox.com/sharing/link?surl=${page[1]}` },
        });
      }
      if (target.startsWith("https://dm.terabox.com/sharing/link?")) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return new Response(PAGE_HTML, { status: 200, headers: { "set-cookie": "browserid=BID; path=/" } });
      }
      if (target.startsWith("https://dm.terabox.com/api/shorturlinfo?")) return infoReply(target);
      return new Response("Not found", { status: 404 });
    };
  const resolve = (shareKey, fetchImpl, extra = {}) =>
    resolveTeraBoxShare({ url: `https://terabox.com/s/1${shareKey}`, clientIp: IP, env, fetchImpl, ...extra });
  const isPage = (target) => !target.includes("/api/");

  test("a warm session lists another share with exactly one upstream call", async () => {
    const calls = [];
    await resolve("shareAAA1", cacheFetch(calls));
    expect(calls.filter(isPage)).toHaveLength(2);

    calls.length = 0;
    const resolved = await resolve("shareBBB2", cacheFetch(calls));
    expect(calls).toHaveLength(1);
    expect(new URL(calls[0]).searchParams.get("shorturl")).toBe("1shareBBB2");
    expect(new URL(calls[0]).searchParams.get("jsToken")).toBe("JSTOKEN9876543210ABCDEF");
    expect(resolved).toMatchObject({ shareKey: "shareBBB2", fileCount: 1 });
  });

  test("a stale session is re-bootstrapped once and the resolve succeeds", async () => {
    await resolve("shareAAA1", cacheFetch([]));

    const calls = [];
    let infoCalls = 0;
    const staleThenOk = cacheFetch(calls, () =>
      ++infoCalls === 1
        ? Response.json({ errno: 400210, errmsg: "need verify_v2" })
        : Response.json({ errno: 0, list: [fileEntry("2")] }),
    );
    const resolved = await resolve("shareBBB2", staleThenOk);
    expect(resolved.files[0]?.name).toBe("file-2.mp4");
    expect(infoCalls).toBe(2);
    expect(calls.filter(isPage)).toHaveLength(2);

    // Share errors are not session failures and do not trigger a re-bootstrap.
    const missingCalls = [];
    await expect(
      resolve(
        "shareCCC3",
        cacheFetch(missingCalls, () => Response.json({ errno: -7 })),
      ),
    ).rejects.toMatchObject({ code: "SHARE_NOT_FOUND" });
    expect(missingCalls).toHaveLength(1);
  });

  test("a failed bootstrap is not cached", async () => {
    const failing = async () => new Response("<html>no tokens</html>", { status: 200 });
    await expect(resolve("shareAAA1", failing)).rejects.toMatchObject({ code: "UPSTREAM_FAILED" });

    const calls = [];
    await resolve("shareAAA1", cacheFetch(calls));
    expect(calls.filter(isPage).length).toBeGreaterThan(0);
  });

  test("a cached listing makes no upstream calls and still mints fresh tokens per client IP", async () => {
    const first = await resolve("shareAAA1", cacheFetch([]));

    const calls = [];
    const again = await resolve("shareAAA1", cacheFetch(calls), { clientIp: "198.51.100.9" });
    expect(calls).toHaveLength(0);
    expect(again.files[0]?.name).toBe(first.files[0]?.name);
    expect(again.files[0]?.downloadUrl).not.toBe(first.files[0]?.downloadUrl);
    const tokenOf = (url) => decodeURIComponent(url.split("/").pop());
    expect(verifyMediaCapability(tokenOf(again.files[0].downloadUrl), "198.51.100.9", { env }).ok).toBe(true);

    // A different password is a different listing.
    await resolve("shareAAA1", cacheFetch(calls), { password: "abcd" });
    expect(calls).toHaveLength(1);
  });

  test("concurrent cold resolves share one bootstrap", async () => {
    const calls = [];
    const fetchImpl = cacheFetch(calls);
    const results = await Promise.all(["shareAAA1", "shareBBB2", "shareCCC3"].map((key) => resolve(key, fetchImpl)));
    expect(results.map((result) => result.shareKey)).toEqual(["shareAAA1", "shareBBB2", "shareCCC3"]);
    expect(calls.filter(isPage)).toHaveLength(2);
    expect(calls.filter((target) => target.includes("/api/shorturlinfo"))).toHaveLength(3);
  });
});
