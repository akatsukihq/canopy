import { resolve4, resolve6 } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

import { isPublicAddress } from "../../lib/net/publicAddress.ts";
import { ToolError } from "../../lib/tool-framework/run.ts";
import { parseWebsiteUrl } from "./url.ts";

type Address = { address: string; family: 4 | 6 };
type ResourceResponse = { status: number; headers: Headers; body: Readable };
type Transport = {
  resolve: (hostname: string) => Promise<readonly Address[]>;
  request: (url: URL, address: Address, signal: AbortSignal) => Promise<ResourceResponse>;
};

export function parsePublicUrl(value: string): URL {
  const url = parseWebsiteUrl(value);
  const hostname = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (isIP(hostname) && !isPublicAddress(hostname)) {
    throw new ToolError("invalid-url", "Enter a public website URL or domain.", undefined, {
      messageRef: { key: "errors.publicUrl" },
    });
  }
  return url;
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

const transport: Transport = {
  async resolve(hostname) {
    const addresses = await Promise.allSettled([resolve4(hostname), resolve6(hostname)]);
    return addresses.flatMap((result, index) =>
      result.status === "fulfilled"
        ? result.value.map((address) => ({ address, family: index === 0 ? (4 as const) : (6 as const) }))
        : [],
    );
  },
  async request(url, address, signal) {
    const headers = {
      "User-Agent": "SmartTools-OpenGraph/1.0",
      Accept: "text/html,application/xhtml+xml,image/*",
      "Accept-Encoding": "gzip, deflate, br",
    };
    return new Promise((resolve, reject) => {
      const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(
        url,
        {
          method: "GET",
          signal,
          agent: false,
          maxHeaderSize: 32768,
          headers,
          // Keep the original hostname for Host, TLS SNI and certificate checks;
          // connect only to the address we have already validated.
          lookup: (_hostname, options, callback) => {
            if (options.all) callback(null, [address]);
            else callback(null, address.address, address.family);
          },
        },
        (response) => {
          const headers = new Headers();
          for (const [name, value] of Object.entries(response.headers)) {
            if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
          }
          resolve({ status: response.statusCode ?? 0, headers, body: response });
        },
      );
      request.once("error", reject);
      request.end();
    });
  },
};

async function readBody(response: ResourceResponse, limit: number, signal: AbortSignal): Promise<Buffer> {
  if (Number(response.headers.get("content-length")) > limit) {
    response.body.destroy();
    throw new ToolError("response-too-large", "The remote response is too large to preview.", undefined, {
      messageRef: { key: "errors.responseTooLarge" },
    });
  }
  const encoding = response.headers.get("content-encoding")?.trim().toLowerCase();
  const decoder =
    encoding === "gzip"
      ? createGunzip()
      : encoding === "deflate"
        ? createInflate()
        : encoding === "br"
          ? createBrotliDecompress()
          : null;
  if (encoding && encoding !== "identity" && !decoder) {
    response.body.destroy();
    throw new ToolError("unsupported-content", "The page uses an unsupported content encoding.", undefined, {
      messageRef: { key: "errors.unsupportedEncoding" },
    });
  }
  let transferred = 0;
  const source = Readable.from(
    (async function* () {
      for await (const chunk of response.body) {
        signal.throwIfAborted();
        transferred += chunk.length;
        if (transferred > limit)
          throw new ToolError("response-too-large", "The remote response is too large to preview.", undefined, {
            messageRef: { key: "errors.responseTooLarge" },
          });
        yield chunk;
      }
    })(),
  );
  const stream = decoder ? source.pipe(decoder) : source;
  if (decoder) source.once("error", (error) => decoder.destroy(error));
  const abort = () => {
    response.body.destroy(signal.reason);
    stream.destroy(signal.reason);
  };
  signal.addEventListener("abort", abort, { once: true });
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    signal.throwIfAborted();
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > limit)
        throw new ToolError("response-too-large", "The remote response is too large to preview.", undefined, {
          messageRef: { key: "errors.responseTooLarge" },
        });
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  } finally {
    signal.removeEventListener("abort", abort);
    stream.destroy();
    source.destroy();
    response.body.destroy();
  }
}

export async function fetchPublicResource(
  value: string,
  kind: "html" | "image",
  signal: AbortSignal,
  network: Partial<Transport> = transport,
): Promise<{ url: string; bytes: Buffer; contentType: string }> {
  let url = parsePublicUrl(value);
  const timeout = AbortSignal.timeout(15000);
  const operationSignal = AbortSignal.any([signal, timeout]);
  try {
    for (let redirects = 0; redirects <= 5; redirects++) {
      operationSignal.throwIfAborted();
      const hostname = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
      const family = isIP(hostname);
      const addresses = family
        ? [{ address: hostname, family: family as 4 | 6 }]
        : await abortable((network.resolve ?? transport.resolve)(hostname), operationSignal);
      if (!addresses.length)
        throw new ToolError("unreachable-url", "The website's address could not be resolved.", undefined, {
          messageRef: { key: "errors.addressUnresolved" },
        });
      if (addresses.some(({ address }) => !isPublicAddress(address)))
        throw new ToolError("private-address", "Only public websites can be inspected.", undefined, {
          messageRef: { key: "errors.privateAddress" },
        });
      const response = await abortable(
        (network.request ?? transport.request)(url, addresses[0], operationSignal),
        operationSignal,
      );
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        response.body.destroy();
        if (redirects === 5)
          throw new ToolError("too-many-redirects", "The website redirects too many times.", undefined, {
            messageRef: { key: "errors.tooManyRedirects" },
          });
        const location = response.headers.get("location");
        if (!location)
          throw new ToolError("upstream-rejected", "The website returned an invalid redirect.", undefined, {
            messageRef: { key: "errors.invalidRedirect" },
          });
        url = parsePublicUrl(new URL(location, url).href);
        continue;
      }
      if (response.status < 200 || response.status >= 300) {
        response.body.destroy();
        throw new ToolError(
          "upstream-rejected",
          `The website returned HTTP ${response.status}. It may block automated previews.`,
          "Try another public page or retry later.",
          {
            messageRef: { key: "errors.httpRejected", values: { status: response.status } },
            recoveryMessage: { key: "errors.retryPublicPage" },
          },
        );
      }
      const contentType = (response.headers.get("content-type") ?? "").split(";", 1)[0].trim().toLowerCase();
      const allowed =
        kind === "html"
          ? ["text/html", "application/xhtml+xml"]
          : ["image/jpeg", "image/png", "image/gif", "image/webp", "image/avif"];
      if (!allowed.includes(contentType)) {
        response.body.destroy();
        throw new ToolError(
          "unsupported-content",
          kind === "html"
            ? "This URL does not return an HTML page."
            : "The preview image is not a supported raster image.",
          undefined,
          { messageRef: { key: kind === "html" ? "errors.notHtml" : "errors.unsupportedImage" } },
        );
      }
      const bytes = await readBody(response, kind === "html" ? 2 * 1024 * 1024 : 5 * 1024 * 1024, operationSignal);
      return { url: url.href, bytes, contentType };
    }
    throw new ToolError("too-many-redirects", "The website redirects too many times.", undefined, {
      messageRef: { key: "errors.tooManyRedirects" },
    });
  } catch (error) {
    signal.throwIfAborted();
    if (timeout.aborted)
      throw new ToolError("request-timeout", "The website took too long to respond. Try again.", undefined, {
        messageRef: { key: "errors.timeout" },
      });
    if (error instanceof ToolError) throw error;
    throw new ToolError(
      "unreachable-url",
      "The website could not be reached securely. Check its URL and try again.",
      undefined,
      { messageRef: { key: "errors.unreachable" } },
    );
  }
}
