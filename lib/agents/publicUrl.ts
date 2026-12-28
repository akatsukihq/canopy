/** Server-only SSRF guard shared by MCP servers and custom HTTP tools. */
import "server-only";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import { isPublicAddress } from "@/lib/net/publicAddress.ts";

const MESSAGES = {
  invalid: "Enter a valid URL.",
  private: "The address must be a public HTTPS address.",
  credentials: "Do not put credentials in the URL.",
  unresolved: "The host could not be resolved.",
} as const;

/** The URL is not an allowed public https destination. Messages are fixed and safe to show admins. */
export class BlockedUrlError extends Error {
  override name = "BlockedUrlError";
  readonly reason: keyof typeof MESSAGES;
  constructor(reason: keyof typeof MESSAGES) {
    super(MESSAGES[reason]);
    this.reason = reason;
  }
}

/** Throws BlockedUrlError unless the URL is https and every address its host resolves to is public. */
export async function assertPublicHttpsUrl(url: string | URL): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new BlockedUrlError("invalid");
  }
  if (parsed.protocol !== "https:") throw new BlockedUrlError("private");
  if (parsed.username || parsed.password) throw new BlockedUrlError("credentials");
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  let addresses: { address: string; family: number }[];
  try {
    addresses = isIP(host)
      ? [{ address: host, family: isIP(host) }]
      : await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new BlockedUrlError("unresolved");
  }
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address)))
    throw new BlockedUrlError("private");
  return parsed;
}
