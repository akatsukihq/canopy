function normalizeHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, "");
}

function isLocalhost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower.endsWith(".localhost");
}

function isIpv4(hostname: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname);
}

/**
 * Validates and normalizes an isolated preview origin for the HTML compiler.
 *
 * Returns `null` (falling back to an opaque `srcDoc` sandbox) when the value is
 * empty, malformed, insecure over HTTPS, same-origin, same-host, or a subdomain
 * of the current site (which would share `crossSubDomainCookies` in Canopy).
 */
export function resolvePreviewOrigin(rawOrigin: string, currentOrigin: string): string | null {
  const trimmed = rawOrigin.trim();
  if (!trimmed) return null;

  let preview: URL;
  let current: URL;
  try {
    preview = new URL(trimmed);
    current = new URL(currentOrigin);
  } catch {
    return null;
  }

  if (preview.protocol !== "https:" && preview.protocol !== "http:") return null;
  if (current.protocol === "https:" && preview.protocol !== "https:") return null;
  if (preview.origin === current.origin) return null;

  const previewHost = normalizeHost(preview.hostname);
  const currentHost = normalizeHost(current.hostname);
  if (!previewHost || !currentHost) return null;

  // Same hostname (even on a different port) shares cookies across ports.
  if (previewHost === currentHost) return null;

  // Reject subdomains of the current site (e.g. preview.smarttools.lol on smarttools.lol).
  if (!isIpv4(previewHost) && !isIpv4(currentHost)) {
    if (previewHost.endsWith(`.${currentHost}`) || currentHost.endsWith(`.${previewHost}`)) {
      return null;
    }
    if (isLocalhost(previewHost) && isLocalhost(currentHost)) {
      return null;
    }
  }

  return preview.origin;
}
