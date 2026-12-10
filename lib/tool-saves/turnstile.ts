import config from "../config/config.ts";

const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const VERIFY_TIMEOUT_MS = 4_000;

export type TurnstileResult = { ok: true } | { ok: false; error: string };

export function isTurnstileConfigured(): boolean {
  return Boolean(config.turnstile.secretKey?.trim());
}

/**
 * Verifies a Cloudflare Turnstile token when TURNSTILE_SECRET_KEY is configured.
 * Transparently passes when Turnstile is unconfigured (local dev/tests), and fails closed when configured.
 */
export async function verifyTurnstileToken(token: string | undefined, remoteIp?: string): Promise<TurnstileResult> {
  const secret = config.turnstile.secretKey?.trim();
  if (!secret) return { ok: true };
  if (!token || !token.trim()) {
    return { ok: false, error: "Please complete the verification challenge and try again." };
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), VERIFY_TIMEOUT_MS);
  try {
    const form = new URLSearchParams({ secret, response: token.trim() });
    if (remoteIp && remoteIp !== "unknown-client") {
      form.set("remoteip", remoteIp);
    }
    const response = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ok: false, error: "Verification service is temporarily unavailable. Please try again." };
    }
    const data = (await response.json()) as { success?: unknown };
    return data.success === true
      ? { ok: true }
      : { ok: false, error: "Verification failed. Please retry and submit again." };
  } catch {
    return { ok: false, error: "Verification timed out. Please try again." };
  } finally {
    clearTimeout(timeout);
  }
}
