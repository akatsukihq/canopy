import { isLocale, unlocalizedPathname } from "../i18n/config.ts";

/**
 * Permanent 301 redirect map for tools and category filters that moved to
 * dedicated families (`/pdf`, `/design`).
 *
 * Evaluated in `proxy.ts` before `next-intl` so every locale prefix and
 * saved-snapshot path redirects in a single HTTP 301 hop.
 */

const MOVED_TOOL_APP: Readonly<Record<string, { readonly toApp: "pdf" | "design"; readonly toSlug?: string }>> = {
  // media -> pdf
  "media/image-to-pdf": { toApp: "pdf" },
  "media/pdf-to-jpg": { toApp: "pdf" },
  "media/pdf-to-png": { toApp: "pdf" },
  "media/merge-pdf": { toApp: "pdf" },
  "media/split-pdf": { toApp: "pdf" },
  "media/extract-pdf-pages": { toApp: "pdf" },
  "media/reorder-pdf-pages": { toApp: "pdf" },
  "media/rotate-pdf-pages": { toApp: "pdf" },
  "media/delete-pdf-pages": { toApp: "pdf" },
  "media/crop-pdf": { toApp: "pdf" },
  "media/resize-pdf-pages": { toApp: "pdf" },
  "media/compress-pdf": { toApp: "pdf" },
  "media/watermark-pdf": { toApp: "pdf" },
  "media/add-page-numbers": { toApp: "pdf" },
  "media/redact-pdf": { toApp: "pdf" },
  "media/protect-pdf": { toApp: "pdf" },
  "media/unlock-pdf": { toApp: "pdf" },
  // devtools -> design
  "devtools/border-radius-generator": { toApp: "design" },
  "devtools/color-converter": { toApp: "design" },
  "devtools/color-picker": { toApp: "design" },
  "devtools/contrast-checker": { toApp: "design" },
  "devtools/css-box-shadow": { toApp: "design" },
  "devtools/css-unit-converter": { toApp: "design" },
  "devtools/diagram-generator": { toApp: "design" },
  "devtools/gradient-generator": { toApp: "design" },
  "devtools/hex-to-hsl": { toApp: "design" },
  "devtools/hex-to-rgb": { toApp: "design" },
  "devtools/image-color-picker": { toApp: "design" },
  "devtools/palette-generator": { toApp: "design" },
  "devtools/rgb-to-hex": { toApp: "design" },
};

const MOVED_CATEGORY_APP: Readonly<Record<string, "pdf" | "design">> = {
  "media:pdf-conversion": "pdf",
  "media:pdf-organization": "pdf",
  "media:pdf-optimization": "pdf",
  "devtools:color-design-tools": "design",
  "devtools:diagram-tools": "design",
};

export function resolveMovedToolRedirect(pathname: string, search: string): string | null {
  const segments = pathname.split("/").filter(Boolean);
  let localePrefix = "";
  let unlocalized = pathname;

  if (segments.length > 0 && isLocale(segments[0])) {
    localePrefix = `/${segments[0]}`;
    unlocalized = unlocalizedPathname(pathname);
  }

  const parts = unlocalized.split("/").filter(Boolean);

  // Old suite category query redirect: /media?category=pdf-organization -> /pdf?category=pdf-organization
  if (parts.length === 1 && (parts[0] === "media" || parts[0] === "devtools") && search) {
    const params = new URLSearchParams(search);
    const category = params.get("category")?.trim().toLowerCase();
    if (category) {
      const targetApp = MOVED_CATEGORY_APP[`${parts[0]}:${category}`];
      if (targetApp) {
        return `${localePrefix}/${targetApp}${search}`;
      }
    }
  }

  // Tool page or saved snapshot page: /<app>/<slug>[/<saveSlug>]
  if (parts.length === 2 || parts.length === 3) {
    const [app, slug, extra] = parts;
    const match = MOVED_TOOL_APP[`${app}/${slug}`];
    if (match) {
      const nextSlug = match.toSlug ?? slug;
      const suffix = extra ? `/${extra}` : "";
      return `${localePrefix}/${match.toApp}/${nextSlug}${suffix}${search}`;
    }
  }

  return null;
}
