import { expect, onTestFinished, test } from "vitest";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import https from "node:https";
import { EventEmitter } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import dns from "node:dns/promises";

import { fetchPublicResource, parsePublicUrl } from "./fetchPage.ts";
import { isPublicAddress } from "../../lib/net/publicAddress.ts";
import { parseMetadata } from "./metadata.ts";
import { inspectPage } from "./run.server.ts";

const publicAddress = { address: "93.184.216.34", family: 4 };
function response(body = "<html><head><title>Example</title></head></html>", overrides = {}) {
  return {
    status: 200,
    headers: new Headers({ "content-type": "text/html" }),
    body: Readable.from([Buffer.from(body)]),
    ...overrides,
  };
}
function transport(responses, addresses = [publicAddress]) {
  const calls = [];
  return {
    calls,
    resolve: async () => addresses,
    request: async (url, address) => {
      calls.push({ url: url.href, address });
      return responses.shift();
    },
  };
}

test("bare public domains default to HTTPS while explicit HTTP URLs retain their scheme", () => {
  for (const [input, expected] of [
    ["slack.com", "https://slack.com/"],
    ["www.slack.com/features", "https://www.slack.com/features"],
    ["slack.com/features?q=team#overview", "https://slack.com/features?q=team"],
    ["  slack.com/features?q=team#overview \n", "https://slack.com/features?q=team"],
    ["https://slack.com:443/features#overview", "https://slack.com/features"],
    ["http://slack.com:80/features?q=team#overview", "http://slack.com/features?q=team"],
  ]) {
    expect(parsePublicUrl(input).href, input).toBe(expected);
  }
});

test("bare-domain normalization still rejects private targets, custom ports, credentials and unsafe schemes", () => {
  for (const input of [
    "localhost",
    "x.internal/path",
    "127.0.0.1",
    "127.1",
    "2130706433",
    "10.0.0.1/path",
    "169.254.169.254/latest/meta-data",
    "[::1]",
    "slack.com:8443/path",
    "user:pass@slack.com",
    "user@slack.com",
    "ftp://slack.com",
    "javascript:alert(1)",
    "mailto:user@slack.com",
    "data:text/html,<title>Example</title>",
  ]) {
    expect(() => parsePublicUrl(input), input).toThrow(expect.objectContaining({ code: "invalid-url" }));
  }
});

test("public URL validation rejects local, reserved, credentialed, non-web and obfuscated targets", () => {
  for (const url of [
    "file:///etc/passwd",
    "https://user:pass@example.com",
    "http://localhost",
    "https://x.local",
    "https://x.internal",
    "http://127.1",
    "http://0x7f000001",
    "http://2130706433",
    "http://[::1]",
    "http://[::ffff:127.0.0.1]",
    "http://169.254.169.254",
    "http://10.0.0.1",
    "https://example.com:8443",
  ]) {
    expect(() => parsePublicUrl(url), url).toThrow(expect.objectContaining({ code: "invalid-url" }));
  }
  expect(parsePublicUrl("https://example.com/path?q=1#part").href).toBe("https://example.com/path?q=1");
  for (const address of [
    "0.0.0.0",
    "100.64.0.1",
    "172.16.0.1",
    "192.168.0.1",
    "192.0.2.1",
    "198.18.0.1",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "240.0.0.1",
    "::",
    "fc00::1",
    "fe80::1",
    "2001:db8::1",
    "2002:7f00:1::",
    "::ffff:8.8.8.8",
  ]) {
    expect(isPublicAddress(address), address).toBe(false);
  }
  expect(isPublicAddress("8.8.8.8")).toBe(true);
  expect(isPublicAddress("2606:4700:4700::1111")).toBe(true);
});

test("every DNS answer must be public and requests receive the validated address", async () => {
  const blocked = transport([], [publicAddress, { address: "127.0.0.1", family: 4 }]);
  await expect(
    fetchPublicResource("https://example.com", "html", new AbortController().signal, blocked),
  ).rejects.toMatchObject({
    code: "private-address",
  });
  expect(blocked.calls.length).toBe(0);
  const safe = transport([response()]);
  const result = await fetchPublicResource("https://example.com", "html", new AbortController().signal, safe);
  expect(result.url).toBe("https://example.com/");
  expect(safe.calls[0].address).toEqual(publicAddress);
});

test("Node transport pins the connection without replacing Host or TLS hostname", async () => {
  let lookupAddress;
  let hostname;
  const original = https.request;
  onTestFinished(() => {
    https.request = original;
    syncBuiltinESMExports();
  });
  https.request = (url, options, done) => {
    hostname = url.hostname;
    options.lookup(url.hostname, { all: true }, (error, addresses) => {
      expect(error).toBe(null);
      lookupAddress = addresses;
    });
    const request = new EventEmitter();
    request.end = () => {
      const body = Readable.from([Buffer.from("<title>Connected</title>")]);
      body.statusCode = 200;
      body.headers = { "content-type": "text/html" };
      done(body);
    };
    expect(options.agent).toBe(false);
    expect(options.headers.Cookie).toBe(undefined);
    expect(options.headers.Authorization).toBe(undefined);
    return request;
  };
  syncBuiltinESMExports();
  const result = await fetchPublicResource("https://example.com", "html", new AbortController().signal, {
    resolve: async () => [publicAddress],
  });
  expect(hostname).toBe("example.com");
  expect(lookupAddress).toEqual([publicAddress]);
  expect(result.bytes.toString()).toBe("<title>Connected</title>");
});

test("DNS adapters validate both address families and support sites with only IPv6 records", async () => {
  const original4 = dns.resolve4;
  const original6 = dns.resolve6;
  onTestFinished(() => {
    dns.resolve4 = original4;
    dns.resolve6 = original6;
    syncBuiltinESMExports();
  });
  const publicIpv6 = { address: "2606:4700:4700::1111", family: 6 };
  dns.resolve4 = async () => [publicAddress.address];
  dns.resolve6 = async () => [publicIpv6.address];
  syncBuiltinESMExports();
  const network = transport([response(), response()]);
  await fetchPublicResource("https://example.com", "html", new AbortController().signal, { request: network.request });
  expect(network.calls[0].address).toEqual(publicAddress);
  dns.resolve6 = async () => [publicIpv6.address, "::1"];
  syncBuiltinESMExports();
  await expect(
    fetchPublicResource("https://example.com", "html", new AbortController().signal, { request: network.request }),
  ).rejects.toMatchObject({ code: "private-address" });
  expect(network.calls.length).toBe(1);

  dns.resolve4 = async () => {
    throw Object.assign(new Error("No IPv4 records"), { code: "ENODATA" });
  };
  dns.resolve6 = async () => [publicIpv6.address];
  syncBuiltinESMExports();
  await fetchPublicResource("https://example.com", "html", new AbortController().signal, { request: network.request });
  expect(network.calls[1].address).toEqual(publicIpv6);
});

test("redirects are independently validated and bounded", async () => {
  const blocked = transport([
    response("", { status: 302, headers: new Headers({ location: "http://127.0.0.1/admin" }) }),
  ]);
  await expect(
    fetchPublicResource("https://example.com", "html", new AbortController().signal, blocked),
  ).rejects.toMatchObject({
    code: "invalid-url",
  });
  expect(blocked.calls.length).toBe(1);
  const safe = transport([response("", { status: 301, headers: new Headers({ location: "/new" }) }), response()]);
  expect((await fetchPublicResource("https://example.com", "html", new AbortController().signal, safe)).url).toBe(
    "https://example.com/new",
  );
  const loop = transport(
    Array.from({ length: 6 }, () => response("", { status: 302, headers: new Headers({ location: "/loop" }) })),
  );
  await expect(
    fetchPublicResource("https://example.com", "html", new AbortController().signal, loop),
  ).rejects.toMatchObject({
    code: "too-many-redirects",
  });
  let resolutions = 0;
  const rebind = transport([response("", { status: 302, headers: new Headers({ location: "/rebound" }) })]);
  rebind.resolve = async () => (++resolutions === 1 ? [publicAddress] : [{ address: "127.0.0.1", family: 4 }]);
  await expect(
    fetchPublicResource("https://example.com", "html", new AbortController().signal, rebind),
  ).rejects.toMatchObject({
    code: "private-address",
  });
  expect(rebind.calls.length).toBe(1);
});

test("fetch rejects non-HTML, upstream errors and decompression bombs", async () => {
  for (const [value, code] of [
    [response("{}", { headers: new Headers({ "content-type": "application/json" }) }), "unsupported-content"],
    [response("denied", { status: 403 }), "upstream-rejected"],
    [
      response("large", { headers: new Headers({ "content-type": "text/html", "content-length": "99999999" }) }),
      "response-too-large",
    ],
    [
      response(gzipSync("a".repeat(2 * 1024 * 1024 + 1)), {
        headers: new Headers({ "content-type": "text/html", "content-encoding": "gzip" }),
      }),
      "response-too-large",
    ],
  ]) {
    await expect(
      fetchPublicResource("https://example.com", "html", new AbortController().signal, transport([value])),
    ).rejects.toMatchObject({ code });
  }
  const compressed = response(gzipSync("<title>Compressed</title>"), {
    headers: new Headers({ "content-type": "text/html", "content-encoding": "gzip" }),
  });
  expect(
    (
      await fetchPublicResource("https://example.com", "html", new AbortController().signal, transport([compressed]))
    ).bytes.toString(),
  ).toBe("<title>Compressed</title>");
});

test("fetch honors already aborted and in-flight DNS cancellation", async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(
    fetchPublicResource("https://example.com", "html", controller.signal, transport([])),
  ).rejects.toMatchObject({
    name: "AbortError",
  });
  const waiting = new AbortController();
  const pending = fetchPublicResource("https://example.com", "html", waiting.signal, {
    resolve: () => new Promise(() => {}),
    request: () => {
      throw new Error("no request expected");
    },
  });
  waiting.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
});

test("metadata parses entities and quoted attributes, applies OG/Twitter precedence and resolves relative URLs", () => {
  const result = parseMetadata(
    `<html><head><base href="/assets/"><title>Document &amp; title</title><meta name="description" content="Document description"><meta property="og:title" content="OG &amp; title"><meta property="og:description" content="x > y &quot;quoted&quot;"><meta property="og:image" content="cover.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:url" content="/canonical"><meta property="og:type" content="website"><meta name="twitter:title" content="X title"><meta name="twitter:card" content="summary_large_image"></head><body><script>document.write('<meta property="og:title" content="inert">')</script></body></html>`,
    "https://example.com/page",
  );
  expect(result.metadata.title).toBe("OG & title");
  expect(result.metadata.description).toBe('x > y "quoted"');
  expect(result.metadata.image.url).toBe("https://example.com/assets/cover.png");
  expect(result.metadata.image.width).toBe(1200);
  expect(result.metadata.image.previewUrl).toBe(null);
  expect(result.metadata.url).toBe("https://example.com/canonical");
  expect(result.metadata.twitter.title).toBe("X title");
  expect(result.tags).toMatch(/content="OG &amp; title"/);
  expect(result.tags).toMatch(/x &gt; y &quot;quoted&quot;/);
  expect(result.tags).not.toMatch(/inert/);
});

test("missing, duplicate and unsafe tags produce truthful diagnostics and document fallbacks", () => {
  const fallback = parseMetadata(
    '<title>Fallback</title><meta name="description" content="Details"><meta property="og:image" content="javascript:alert(1)"><meta property="og:title" content=""><meta property="og:title" content="">',
    "https://example.com",
  );
  expect(fallback.metadata.title).toBe("Fallback");
  expect(fallback.metadata.description).toBe("Details");
  expect(fallback.metadata.image).toBe(null);
  expect(fallback.checks.some((check) => check.property === "og:title" && check.level === "warn")).toBeTruthy();
  expect(fallback.checks.some((check) => check.property === "og:image" && check.level === "error")).toBeTruthy();
  expect(fallback.checks.some((check) => check.label.includes("Duplicate"))).toBeTruthy();
  expect(parseMetadata("<body>No metadata</body>", "https://example.com/").metadata.title).toBe("");
});

test("page inspection embeds validated raster images once and preserves real HTML tags", async () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l4UAAAAASUVORK5CYII=",
    "base64",
  );
  const network = transport([
    response(
      '<title>Page</title><meta property="og:title" content="Preview"><meta property="og:image" content="/cover.png"><meta name="twitter:image" content="/cover.png">',
    ),
    response(png, { headers: new Headers({ "content-type": "image/png" }) }),
  ]);
  const result = await inspectPage("https://example.com/page", new AbortController().signal, network);
  expect(result.render).toBe("link-preview");
  expect(result.metadata.title).toBe("Preview");
  expect(result.metadata.image.previewUrl).toBe(`data:image/png;base64,${png.toString("base64")}`);
  expect(result.metadata.twitter.image.previewUrl).toBe(result.metadata.image.previewUrl);
  expect(network.calls.length).toBe(2);
  expect(result.tags).toMatch(/content="\/cover.png"/);
  expect(result.tags).not.toMatch(/<article|<!--/);
});

test("private, SVG and mislabeled images do not trigger unsafe browser requests or fail the page scan", async () => {
  for (const [image, imageResponse] of [
    ["http://127.0.0.1/secret.png", null],
    [
      "https://example.com/cover.svg",
      response("<svg></svg>", { headers: new Headers({ "content-type": "image/svg+xml" }) }),
    ],
    [
      "https://example.com/fake.png",
      response("<script>alert(1)</script>", { headers: new Headers({ "content-type": "image/png" }) }),
    ],
  ]) {
    const network = transport([
      response(`<title>Page</title><meta property="og:image" content="${image}">`),
      ...(imageResponse ? [imageResponse] : []),
    ]);
    const result = await inspectPage("https://example.com", new AbortController().signal, network);
    expect(result.metadata.title).toBe("Page");
    expect(result.metadata.image.previewUrl).toBe(null);
    expect(result.checks.some((check) => check.property === "image:fetch" && check.level === "warn")).toBeTruthy();
    expect(network.calls.length).toBe(imageResponse ? 2 : 1);
  }
});
