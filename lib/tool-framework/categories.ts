/**
 * Family, category group, and subcategory registry for the tool framework.
 *
 * This module is the root of the framework dependency graph: it imports
 * nothing. `spec.ts` depends on it, never the other way around.
 */

export const FRAMEWORK_TOOL_APPS = ["devtools", "media", "pdf", "design", "downloaders"] as const;
export type ToolApp = (typeof FRAMEWORK_TOOL_APPS)[number];

export const ALL_TOOL_APPS = ["pdf", "devtools", "media", "design", "paperwork", "downloaders"] as const;
export type PublicToolApp = (typeof ALL_TOOL_APPS)[number];

export type ToolFamily = {
  readonly app: PublicToolApp;
  readonly id: "pdf" | "developer" | "media" | "design" | "documents" | "downloaders";
  readonly label: string;
  readonly href: string;
  readonly navTier: "primary" | "more";
  readonly isFrameworkApp: boolean;
  readonly isFileProcessorSuite: boolean;
  readonly saveEligible: boolean;
};

export const TOOL_FAMILIES = {
  pdf: {
    app: "pdf",
    id: "pdf",
    label: "PDF",
    href: "/pdf",
    navTier: "primary",
    isFrameworkApp: true,
    isFileProcessorSuite: true,
    saveEligible: false,
  },
  devtools: {
    app: "devtools",
    id: "developer",
    label: "Developer",
    href: "/devtools",
    navTier: "primary",
    isFrameworkApp: true,
    isFileProcessorSuite: false,
    saveEligible: true,
  },
  media: {
    app: "media",
    id: "media",
    label: "Media",
    href: "/media",
    navTier: "primary",
    isFrameworkApp: true,
    isFileProcessorSuite: true,
    saveEligible: false,
  },
  design: {
    app: "design",
    id: "design",
    label: "Design",
    href: "/design",
    navTier: "more",
    isFrameworkApp: true,
    isFileProcessorSuite: false,
    saveEligible: true,
  },
  paperwork: {
    app: "paperwork",
    id: "documents",
    label: "Documents",
    href: "/paperwork",
    navTier: "more",
    isFrameworkApp: false,
    isFileProcessorSuite: false,
    saveEligible: false,
  },
  downloaders: {
    app: "downloaders",
    id: "downloaders",
    label: "Downloaders",
    href: "/downloaders",
    navTier: "more",
    isFrameworkApp: true,
    isFileProcessorSuite: false,
    saveEligible: false,
  },
} as const satisfies Record<PublicToolApp, ToolFamily>;

export const ORDERED_TOOL_FAMILIES: readonly ToolFamily[] = ALL_TOOL_APPS.map((app) => TOOL_FAMILIES[app]);

export type ToolCategoryGroup = {
  readonly label: string;
  readonly description: string;
  readonly app: ToolApp;
};

export const TOOL_CATEGORY_GROUPS = {
  "pdf-organize": {
    label: "Organize & Sign",
    description: "Merge, split, reorder, crop, sign, and fill PDF documents locally.",
    app: "pdf",
  },
  "pdf-convert": {
    label: "Convert & Extract",
    description: "Convert PDFs, run OCR, extract text, and compare documents.",
    app: "pdf",
  },
  "pdf-security": {
    label: "Security & Optimize",
    description: "Compress, protect, unlock, redact, watermark, and clean PDFs.",
    app: "pdf",
  },
  "media-images": {
    label: "Image Tools",
    description: "Convert, edit, remove backgrounds, and generate visual assets in your browser.",
    app: "media",
  },
  "media-video-audio": {
    label: "Video & Audio",
    description: "Compress, trim, turn videos into GIFs, and extract audio locally.",
    app: "media",
  },
  "design-color-css": {
    label: "Color & CSS",
    description: "Pick, convert, check contrast, and build modern CSS effects.",
    app: "design",
  },
  "design-vector-visuals": {
    label: "Vector & Visuals",
    description: "Optimize SVGs, render diagrams, math equations, and styled code visuals.",
    app: "design",
  },
  "downloaders-cloud": {
    label: "Cloud Storage",
    description: "Watch and download files shared from cloud storage links.",
    app: "downloaders",
  },
  "dev-code": {
    label: "Code & Databases",
    description: "Run code online, test frontend components, and explore SQLite databases.",
    app: "devtools",
  },
  "dev-data": {
    label: "Data & Formats",
    description: "Format, validate, convert, and reshape JSON, CSV, text, and encoded data.",
    app: "devtools",
  },
  "dev-security-api": {
    label: "APIs & Security",
    description: "Decode and sign JWTs, test APIs, inspect OpenAPI specs, and generate hashes.",
    app: "devtools",
  },
  "dev-web-utils": {
    label: "Web, SEO & Utilities",
    description: "Work with markup, timestamps, generators, and domain metadata.",
    app: "devtools",
  },
} as const satisfies Record<string, ToolCategoryGroup>;

export type CategoryGroupKey = keyof typeof TOOL_CATEGORY_GROUPS;
export const CATEGORY_GROUP_KEYS: readonly CategoryGroupKey[] = Object.keys(
  TOOL_CATEGORY_GROUPS,
) as readonly CategoryGroupKey[];

export type ToolCategory = {
  readonly label: string;
  readonly description: string;
  readonly app: ToolApp;
  readonly group: CategoryGroupKey;
};

export const TOOL_CATEGORIES = {
  "json-tools": {
    label: "JSON Tools",
    description: "Format, validate, compare, visualize, and transform JSON.",
    app: "devtools",
    group: "dev-data",
  },
  "csv-data-tools": {
    label: "CSV & Data Tools",
    description: "Convert, inspect, and clean tabular data.",
    app: "devtools",
    group: "dev-data",
  },
  "text-tools": {
    label: "Text Tools",
    description: "Count, compare, sort, and reshape text.",
    app: "devtools",
    group: "dev-data",
  },
  "encoding-decoding": {
    label: "Encoding & Decoding",
    description: "Work with Base64, URLs, HTML, and binary data.",
    app: "devtools",
    group: "dev-data",
  },
  "hashing-crypto": {
    label: "Hashing & Crypto",
    description: "Generate hashes and inspect common security formats.",
    app: "devtools",
    group: "dev-security-api",
  },
  "jwt-api-tools": {
    label: "JWT & API Tools",
    description: "Decode and sign tokens, inspect specs, and prepare API requests.",
    app: "devtools",
    group: "dev-security-api",
  },
  "web-markup-tools": {
    label: "Web & Markup Tools",
    description: "Convert and inspect developer-facing markup.",
    app: "devtools",
    group: "dev-web-utils",
  },
  "date-time-tools": {
    label: "Date & Time Tools",
    description: "Convert timestamps and compare dates.",
    app: "devtools",
    group: "dev-web-utils",
  },
  "developer-generators": {
    label: "Developer Generators",
    description: "Create IDs, passwords, mock data, and more.",
    app: "devtools",
    group: "dev-web-utils",
  },
  compilers: {
    label: "Compilers & Playgrounds",
    description: "Write, run, and test code online in many languages.",
    app: "devtools",
    group: "dev-code",
  },
  "database-tools": {
    label: "Database & SQL",
    description: "Inspect SQLite databases and run SQL queries locally.",
    app: "devtools",
    group: "dev-code",
  },
  "seo-domain-tools": {
    label: "SEO & Domain Tools",
    description: "Inspect domains, DNS, and search metadata.",
    app: "devtools",
    group: "dev-web-utils",
  },
  "infra-devops-tools": {
    label: "Infra & DevOps",
    description: "Calculate subnets, Unix permissions, Docker configs, and environment files.",
    app: "devtools",
    group: "dev-web-utils",
  },
  "color-design-tools": {
    label: "Color & Design Tools",
    description: "Convert, inspect, and generate color and CSS values.",
    app: "design",
    group: "design-color-css",
  },
  "svg-vector-tools": {
    label: "SVG & Vector",
    description: "Optimize SVGs and convert vector artwork to JSX or PNG.",
    app: "design",
    group: "design-vector-visuals",
  },
  "diagram-tools": {
    label: "Diagrams & Visuals",
    description: "Turn structured text, math, and code into crisp visuals.",
    app: "design",
    group: "design-vector-visuals",
  },
  "pdf-conversion": {
    label: "PDF Conversion",
    description: "Move between images, Markdown, and PDF pages without uploading files.",
    app: "pdf",
    group: "pdf-convert",
  },
  "pdf-organization": {
    label: "PDF Organization",
    description: "Merge, split, reorder, rotate, crop, and resize PDF pages.",
    app: "pdf",
    group: "pdf-organize",
  },
  "pdf-signing": {
    label: "Sign & Fill",
    description: "Sign documents and add text, dates, or checkmarks locally.",
    app: "pdf",
    group: "pdf-organize",
  },
  "pdf-ocr-extract": {
    label: "OCR & Extract",
    description: "Extract text from scanned PDFs and images or compare PDF files.",
    app: "pdf",
    group: "pdf-convert",
  },
  "pdf-optimization": {
    label: "PDF Optimization & Security",
    description: "Compress, protect, unlock, redact, watermark, and number documents locally.",
    app: "pdf",
    group: "pdf-security",
  },
  "image-conversion": {
    label: "Image Conversion",
    description: "Convert JPG, PNG, WebP, HEIC, and Base64 images in your browser.",
    app: "media",
    group: "media-images",
  },
  "image-editing": {
    label: "Image Editing",
    description: "Resize, crop, rotate, blur, combine, and optimize images.",
    app: "media",
    group: "media-images",
  },
  "image-ai": {
    label: "AI Image Tools",
    description: "Remove image backgrounds locally in your browser at full resolution.",
    app: "media",
    group: "media-images",
  },
  "image-assets": {
    label: "Icons, QR & Barcodes",
    description: "Generate favicons, scan QR codes, and build barcodes locally.",
    app: "media",
    group: "media-images",
  },
  "video-tools": {
    label: "Video Tools",
    description: "Compress, trim, and convert videos to GIFs directly in your browser.",
    app: "media",
    group: "media-video-audio",
  },
  "audio-tools": {
    label: "Audio Tools",
    description: "Extract and convert audio tracks from video files locally.",
    app: "media",
    group: "media-video-audio",
  },
  "cloud-storage-downloaders": {
    label: "Cloud Storage Downloaders",
    description: "Open public share links to stream files online or save them to your device.",
    app: "downloaders",
    group: "downloaders-cloud",
  },
} as const satisfies Record<string, ToolCategory>;

export type CategoryKey = keyof typeof TOOL_CATEGORIES;

export const CATEGORY_KEYS: readonly CategoryKey[] = Object.keys(TOOL_CATEGORIES) as readonly CategoryKey[];

export function isFrameworkToolApp(value: unknown): value is ToolApp {
  return typeof value === "string" && (FRAMEWORK_TOOL_APPS as readonly string[]).includes(value);
}

export function isPublicToolApp(value: unknown): value is PublicToolApp {
  return typeof value === "string" && (ALL_TOOL_APPS as readonly string[]).includes(value);
}

export function familyForApp(app: PublicToolApp): ToolFamily {
  return TOOL_FAMILIES[app];
}

export function isCategoryKey(value: unknown): value is CategoryKey {
  return typeof value === "string" && Object.hasOwn(TOOL_CATEGORIES, value);
}

export function isCategoryGroupKey(value: unknown): value is CategoryGroupKey {
  return typeof value === "string" && Object.hasOwn(TOOL_CATEGORY_GROUPS, value);
}

export function categoriesForApp(app: ToolApp): readonly CategoryKey[] {
  return CATEGORY_KEYS.filter((key) => TOOL_CATEGORIES[key].app === app);
}

export function groupsForApp(app: ToolApp): readonly CategoryGroupKey[] {
  return CATEGORY_GROUP_KEYS.filter((key) => TOOL_CATEGORY_GROUPS[key].app === app);
}

export function categoriesForGroup(group: CategoryGroupKey): readonly CategoryKey[] {
  return CATEGORY_KEYS.filter((key) => TOOL_CATEGORIES[key].group === group);
}

export function groupForCategory(category: CategoryKey): CategoryGroupKey {
  return TOOL_CATEGORIES[category].group;
}

/** Accept display-name URLs emitted by older navigation while keeping stable keys internally. */
export function resolveCategoryKey(value: string, app: ToolApp): CategoryKey | "" {
  const normalized = value.trim().toLowerCase();
  return (
    categoriesForApp(app).find(
      (key) => key === normalized || TOOL_CATEGORIES[key].label.toLowerCase() === normalized,
    ) ?? ""
  );
}

export function resolveCategoryGroupKey(value: string, app: ToolApp): CategoryGroupKey | "" {
  const normalized = value.trim().toLowerCase();
  return (
    groupsForApp(app).find(
      (key) => key === normalized || TOOL_CATEGORY_GROUPS[key].label.toLowerCase() === normalized,
    ) ?? ""
  );
}

/**
 * Replaces the hard-coded key lists the catalogue pages used to carry.
 *
 * Deliberately empty: a featured ordering is per-deployment *data*, and the
 * framework's central invariant is that no individual tool is named inside it
 * (same reasoning as icons). Populate this from the control plane / admin at
 * the edge where tool identity is allowed.
 */
export const FEATURED_TOOL_IDS: readonly string[] = [];
