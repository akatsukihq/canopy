/**
 * Resolves heavy browser-runtime vendor asset URLs (FFmpeg, Tesseract, ONNX/ML models).
 *
 * When NEXT_PUBLIC_MEDIA_VENDOR_ORIGIN is set (e.g. https://assets.smarttools.lol on R2),
 * vendor assets are fetched from that first-party origin instead of the app container.
 * When unset, assets default to same-origin `/media/vendor/...` served behind Cloudflare.
 */

function configuredOrigin(): string {
  const raw = (process.env.NEXT_PUBLIC_MEDIA_VENDOR_ORIGIN ?? "").trim().replace(/\/+$/, "");
  if (!raw) return "";
  try {
    return new URL(raw).origin;
  } catch {
    return "";
  }
}

export function getMediaVendorOrigin(): string {
  return configuredOrigin();
}

export function mediaVendorUrl(relativePath: string): string {
  const clean = relativePath.replace(/^\/+/, "");
  const origin = configuredOrigin();
  if (origin) return `${origin}/media/vendor/${clean}`;
  return `/media/vendor/${clean}`;
}
