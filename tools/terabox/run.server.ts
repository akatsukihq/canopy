/**
 * Resolves a public TeraBox share into signed, client-IP-bound media links.
 *
 * The bytes themselves never pass through this run: the workspace plays and
 * downloads through `app/api/downloads/terabox/*`, which verify the same IP.
 */

import { validateTeraBoxShareUrl, type TeraBoxErrorCode } from "../../lib/downloaders/terabox/contracts.ts";
import { checkIpRateLimit } from "../../lib/downloaders/terabox/rateLimit.ts";
import { resolveTeraBoxShare, TeraBoxResolverError } from "../../lib/downloaders/terabox/resolver.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import type { TeraBoxResult } from "./result.ts";

type Settings = {};

const MAX_PASSWORD_LENGTH = 32;
const RETRY = { recovery: "Try again in a moment.", recoveryMessage: { key: "recovery.tryAgain" } } as const;

/** `PASSWORD_REQUIRED` -> `password-required`, so spec messages live under `errors.<code>`. */
function toolCode(code: TeraBoxErrorCode): string {
  return code.toLowerCase().replaceAll("_", "-");
}

function toToolError(error: TeraBoxResolverError): ToolError {
  return error.retryable
    ? new ToolError(toolCode(error.code), error.message, RETRY.recovery, { recoveryMessage: RETRY.recoveryMessage })
    : new ToolError(toolCode(error.code), error.message);
}

export const run: ToolRun<Settings> = async ({ input, signal, clientIp }): Promise<TeraBoxResult> => {
  // Media tokens are bound to the IP that resolved them; an unbound token would play from anywhere.
  if (!clientIp) {
    throw new ToolError("missing-client", "Secure playback links need the requesting connection's IP address.");
  }
  const url = input.text.trim();
  const password = input.secondary?.trim() || undefined;
  const invalidUrl = validateTeraBoxShareUrl(url);
  if (invalidUrl) throw new ToolError("invalid-url", invalidUrl);
  if (password && password.length > MAX_PASSWORD_LENGTH) {
    throw new ToolError("invalid-password", "Share passwords are at most 32 characters.");
  }

  const limit = checkIpRateLimit(clientIp);
  if (!limit.allowed) {
    throw new ToolError(
      "rate-limited",
      `Too many requests from your IP. Wait ${limit.retryAfterSeconds} seconds and try again.`,
      undefined,
      { values: { seconds: limit.retryAfterSeconds } },
    );
  }

  try {
    const teraBox = await resolveTeraBoxShare({ url, password, clientIp, signal });
    return { render: "none", teraBox };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof TeraBoxResolverError) throw toToolError(error);
    throw error;
  }
};

export default run;
