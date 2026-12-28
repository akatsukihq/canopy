import type { FieldSpec, PageSelection, SettingsSpec } from "../../lib/tool-framework/settings.ts";
import type { WorkflowNodeDefinition } from "../../lib/workflow/workflowTypes.ts";

const IMAGE_ACCEPT =
  "image/jpeg,image/jpg,.jpg,.jpeg,image/png,.png,image/webp,.webp,image/heic,image/heif,.heic,.heif";
const IMAGE_NO_HEIC_ACCEPT = "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp";
const PDF_ACCEPT = "application/pdf,.pdf";

const IMAGE_QUALITY_FIELD: FieldSpec = {
  kind: "slider",
  label: "Quality",
  help: "Applies to JPG and WebP output. PNG is lossless and ignores it.",
  default: 80,
  min: 30,
  max: 100,
  suffix: "%",
};

const SOCIAL_PRESET_SUMMARY: Readonly<Record<string, string>> = {
  "instagram-square": "Instagram 1080×1080",
  "instagram-portrait": "Instagram 1080×1350",
  "story-reel": "Story 1080×1920",
  "youtube-thumbnail": "YouTube 1280×720",
  "x-landscape": "X 1600×900",
  "linkedin-landscape": "LinkedIn 1200×627",
  "facebook-landscape": "Facebook 1200×630",
};

const SVG_OUTPUT_MODE_SUMMARY: Readonly<Record<string, string>> = {
  svg: "SVG",
  jsx: "JSX",
  tsx: "TSX",
  "data-uri": "Data URI",
};

const RESIZE_PDF_PAGE_LABELS: Readonly<Record<string, string>> = {
  a4: "A4",
  letter: "Letter",
  legal: "Legal",
};

const PDF_METADATA_FIELD_KEYS = [
  "title",
  "author",
  "subject",
  "keywords",
  "creator",
  "producer",
  "creationDate",
  "modificationDate",
] as const;

function defaultsFromSpec(spec: SettingsSpec): Readonly<Record<string, unknown>> {
  const defaults: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(spec.fields)) {
    defaults[key] = field.default;
  }
  return defaults;
}

function strSetting(settings: Readonly<Record<string, unknown>>, key: string, fallback: string): string {
  const value = settings[key];
  return typeof value === "string" ? value : fallback;
}

function numSetting(settings: Readonly<Record<string, unknown>>, key: string, fallback: number): number {
  const value = settings[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function boolSetting(settings: Readonly<Record<string, unknown>>, key: string, fallback: boolean): boolean {
  const value = settings[key];
  return typeof value === "boolean" ? value : fallback;
}

function formatImageOutput(format: string): string {
  switch (format) {
    case "jpeg":
    case "jpg":
      return "JPG";
    case "png":
      return "PNG";
    case "webp":
      return "WebP";
    case "avif":
      return "AVIF";
    default:
      return "Original";
  }
}

function formatPages(pages: unknown): string {
  if (pages === "all" || pages === undefined) return "All pages";
  if (pages === "odd") return "Odd pages";
  if (pages === "even") return "Even pages";
  if (Array.isArray(pages) && pages.length > 0) {
    return pages.length === 1 ? `Page ${pages[0]}` : `${pages.length} pages`;
  }
  if (typeof pages === "string" && pages.trim()) return `Pages ${pages.trim()}`;
  return "All pages";
}

function capitalize(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

function clipText(value: string, max = 18): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function defineNode(
  definition: Omit<WorkflowNodeDefinition, "defaultSettings"> & {
    readonly defaultSettings?: Readonly<Record<string, unknown>>;
  },
): WorkflowNodeDefinition {
  return {
    ...definition,
    defaultSettings: definition.defaultSettings ?? defaultsFromSpec(definition.settingsSpec),
  };
}

// ---------------------------------------------------------------------------
// Extra Image Nodes
// ---------------------------------------------------------------------------

export const EXTRA_IMAGE_NODES: readonly WorkflowNodeDefinition[] = [
  defineNode({
    typeId: "image.social-resize",
    name: "Social Media Resizer",
    shortName: "Social Resize",
    family: "image",
    group: "Transform",
    description: "Resize and fit images to exact social media platform dimensions.",
    keywords: ["social media", "instagram", "story", "reel", "youtube", "thumbnail", "linkedin", "facebook", "resize"],
    iconName: "scaling",
    inputs: [{ id: "in", label: "Images", kind: "image" }],
    outputs: [{ id: "out", label: "Images", kind: "image" }],
    settingsSpec: {
      fields: {
        preset: {
          kind: "select",
          label: "Platform size",
          help: "Every image is fitted to this exact pixel size, whatever it started as.",
          default: "instagram-square",
          choices: [
            { label: "Instagram square · 1080 × 1080", value: "instagram-square", aspectRatio: 1 },
            { label: "Instagram portrait · 1080 × 1350", value: "instagram-portrait", aspectRatio: 0.8 },
            { label: "Story / Reel · 1080 × 1920", value: "story-reel", aspectRatio: 0.5625 },
            { label: "YouTube thumbnail · 1280 × 720", value: "youtube-thumbnail", aspectRatio: 16 / 9 },
            { label: "X landscape · 1600 × 900", value: "x-landscape", aspectRatio: 16 / 9 },
            { label: "LinkedIn landscape · 1200 × 627", value: "linkedin-landscape", aspectRatio: 1200 / 627 },
            { label: "Facebook landscape · 1200 × 630", value: "facebook-landscape", aspectRatio: 1200 / 630 },
          ],
        },
        fit: {
          kind: "select",
          label: "Fit",
          help: "Cover fills the frame and crops overflow. Contain keeps the whole image and pads gaps.",
          default: "cover",
          choices: [
            { label: "Cover (crop to fill)", value: "cover" },
            { label: "Contain (pad to fit)", value: "contain" },
          ],
        },
        background: {
          kind: "color",
          label: "Background",
          help: "Fills the padding left by contain and replaces transparency when outputting JPG.",
          default: "#ffffff",
        },
        outputFormat: {
          kind: "select",
          label: "Output format",
          help: "PNG is lossless; JPG and WebP produce smaller files for photos.",
          default: "png",
          choices: [
            { label: "PNG", value: "png" },
            { label: "JPG", value: "jpeg" },
            { label: "WebP", value: "webp" },
          ],
        },
        quality: IMAGE_QUALITY_FIELD,
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "social-media-image-resizer",
      toolId: "media.social-media-image-resizer",
      engine: "image",
      accept: IMAGE_ACCEPT,
      batchMode: "per-file",
      outputKind: "any-file",
    },
    summarize(settings) {
      const preset = strSetting(settings, "preset", "instagram-square");
      const label = SOCIAL_PRESET_SUMMARY[preset] ?? preset;
      const format = formatImageOutput(strSetting(settings, "outputFormat", "png"));
      return `${label} · ${format}`;
    },
  }),
  defineNode({
    typeId: "image.favicon",
    name: "Favicon Generator",
    shortName: "Favicon",
    family: "image",
    group: "Generate",
    description: "Generate a complete favicon.ico, PNG icon set, webmanifest, and HTML head tags ZIP bundle.",
    keywords: ["favicon", "ico", "apple touch icon", "android chrome", "pwa", "webmanifest", "icons"],
    iconName: "globe",
    inputs: [{ id: "in", label: "Image", kind: "image" }],
    outputs: [{ id: "out", label: "Favicon ZIP", kind: "any-file" }],
    settingsSpec: {
      fields: {
        appName: {
          kind: "text",
          label: "App name",
          help: "Written into site.webmanifest and the iOS home-screen title tag.",
          default: "My App",
          placeholder: "My App",
          maxLength: 80,
        },
        themeColor: {
          kind: "color",
          label: "Theme color",
          help: "Tint color for browser toolbars and site.webmanifest.",
          default: "#0066ff",
        },
        backgroundColor: {
          kind: "color",
          label: "Background color",
          help: "Fill color behind padded icons, Apple touch icon, and splash screens.",
          default: "#ffffff",
        },
        padding: {
          kind: "slider",
          label: "Icon padding",
          help: "Adds even breathing room around your logo inside every square icon.",
          default: 0,
          min: 0,
          max: 25,
          step: 1,
          suffix: "%",
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "favicon-generator",
      toolId: "media.favicon-generator",
      engine: "image",
      accept: IMAGE_NO_HEIC_ACCEPT,
      batchMode: "per-file",
      outputKind: "any-file",
    },
    summarize(settings) {
      const name = clipText(strSetting(settings, "appName", "My App").trim() || "My App", 16);
      const padding = numSetting(settings, "padding", 0);
      return padding > 0 ? `${name} · ${padding}% pad` : `${name} · ICO + PNGs`;
    },
  }),
  defineNode({
    typeId: "image.svg-optimize",
    name: "SVG Optimizer",
    shortName: "Optimize SVG",
    family: "image",
    group: "Vector",
    description: "Minify SVG markup or convert it to a React JSX/TSX component or CSS Data URI.",
    keywords: ["svg", "svgo", "minify", "vector", "jsx", "tsx", "data uri", "clean"],
    iconName: "sparkles",
    inputs: [{ id: "in", label: "SVG", kind: "text" }],
    outputs: [{ id: "out", label: "SVG", kind: "text" }],
    settingsSpec: {
      fields: {
        outputMode: {
          kind: "select",
          label: "Output format",
          help: "Choose raw SVG markup, a React JSX or TSX component, or a CSS Data URI.",
          default: "svg",
          choices: [
            { label: "Optimized SVG", value: "svg" },
            { label: "React JSX", value: "jsx" },
            { label: "React TSX Component", value: "tsx" },
            { label: "CSS Data URI", value: "data-uri" },
          ],
        },
        multipass: {
          kind: "toggle",
          label: "Multi-pass optimization",
          help: "Run multiple cleanup passes until no further size reduction is found.",
          default: true,
        },
        removeDimensions: {
          kind: "toggle",
          label: "Remove width & height",
          help: "Strip fixed width and height attributes so the vector scales via its viewBox.",
          default: false,
        },
        pretty: {
          kind: "toggle",
          label: "Pretty-print markup",
          help: "Format optimized markup with indentation for readability.",
          default: true,
        },
        floatPrecision: {
          kind: "slider",
          label: "Coordinate precision",
          help: "Decimal places kept for path coordinates and numeric attributes.",
          default: 2,
          min: 0,
          max: 5,
          step: 1,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "svg-optimizer",
      toolId: "design.svg-optimizer",
      batchMode: "text",
      outputKind: "text",
    },
    summarize(settings) {
      const mode = SVG_OUTPUT_MODE_SUMMARY[strSetting(settings, "outputMode", "svg")] ?? "SVG";
      const precision = numSetting(settings, "floatPrecision", 2);
      const pretty = boolSetting(settings, "pretty", true);
      return `${mode} · ${precision}dp${pretty ? "" : " · Min"}`;
    },
  }),
  defineNode({
    typeId: "image.qr-code",
    name: "QR Code Generator",
    shortName: "QR Code",
    family: "image",
    group: "Generate",
    description: "Encode text or URLs into a downloadable PNG QR code.",
    keywords: ["qr", "qr code", "url", "encode", "barcode", "png", "scan"],
    iconName: "layout-grid",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "QR PNG", kind: "image" }],
    settingsSpec: {
      fields: {
        errorCorrection: {
          kind: "select",
          label: "Error correction",
          help: "Higher levels survive damage and obstruction but pack fewer characters into the same grid.",
          default: "M",
          choices: [
            { label: "L (7% recovery)", value: "L" },
            { label: "M (15% recovery)", value: "M" },
            { label: "Q (25% recovery)", value: "Q" },
            { label: "H (30% recovery)", value: "H" },
          ],
        },
        size: {
          kind: "number",
          label: "Export size",
          help: "Width and height of the generated PNG in pixels.",
          default: 320,
          min: 100,
          max: 1000,
          suffix: "px",
        },
        margin: {
          kind: "number",
          label: "Margin",
          help: "Quiet zone in modules. Scanners need at least 4 for reliable reading.",
          default: 4,
          min: 0,
          max: 20,
        },
        dark: {
          kind: "color",
          label: "Foreground color",
          default: "#111827",
        },
        transparentBackground: {
          kind: "toggle",
          label: "Transparent background",
          help: "Overrides the background color. Only scannable when placed on a light surface.",
          default: false,
        },
        light: {
          kind: "color",
          label: "Background color",
          default: "#ffffff",
          visibleWhen: { key: "transparentBackground", equals: false },
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "qr-code-generator",
      toolId: "devtools.qr-code-generator",
      batchMode: "text",
      outputKind: "image",
    },
    summarize(settings) {
      const size = numSetting(settings, "size", 320);
      const ec = strSetting(settings, "errorCorrection", "M");
      const transparent = boolSetting(settings, "transparentBackground", false);
      return transparent ? `${size}px · EC ${ec} · Transparent` : `${size}px · EC ${ec}`;
    },
  }),
  defineNode({
    typeId: "image.barcode",
    name: "Barcode Generator",
    shortName: "Barcode",
    family: "image",
    group: "Generate",
    description: "Encode text or product digits into a crisp vector SVG barcode.",
    keywords: ["barcode", "code128", "ean13", "upc", "code39", "itf14", "msi", "pharmacode", "sku"],
    iconName: "binary",
    inputs: [{ id: "in", label: "Text", kind: "text" }],
    outputs: [{ id: "out", label: "Barcode", kind: "image" }],
    settingsSpec: {
      fields: {
        format: {
          kind: "select",
          label: "Barcode format",
          help: "Choose the symbology required by your scanner, packaging, or inventory system.",
          default: "CODE128",
          choices: [
            { label: "CODE 128 (Alphanumeric)", value: "CODE128" },
            { label: "EAN-13 (12–13 digits)", value: "EAN13" },
            { label: "UPC-A (11–12 digits)", value: "UPC" },
            { label: "CODE 39 (Uppercase & digits)", value: "CODE39" },
            { label: "ITF-14 (13–14 digits)", value: "ITF14" },
            { label: "MSI (Digits only)", value: "MSI" },
            { label: "Pharmacode (3–131070)", value: "pharmacode" },
          ],
        },
        width: {
          kind: "slider",
          label: "Bar width",
          help: "Controls the width of the narrowest bar module.",
          default: 2,
          min: 1,
          max: 4,
          step: 0.5,
          suffix: "px",
        },
        height: {
          kind: "slider",
          label: "Bar height",
          default: 80,
          min: 30,
          max: 180,
          step: 5,
          suffix: "px",
        },
        displayValue: {
          kind: "toggle",
          label: "Display text below bars",
          help: "Shows the human-readable value underneath the barcode.",
          default: true,
        },
        lineColor: {
          kind: "color",
          label: "Bar color",
          default: "#0f172a",
        },
        background: {
          kind: "color",
          label: "Background color",
          default: "#ffffff",
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "barcode-generator",
      toolId: "devtools.barcode-generator",
      batchMode: "text",
      outputKind: "image",
    },
    summarize(settings) {
      const format = strSetting(settings, "format", "CODE128");
      const height = numSetting(settings, "height", 80);
      const showText = boolSetting(settings, "displayValue", true);
      return showText ? `${format} · ${height}px` : `${format} · ${height}px · No text`;
    },
  }),
];

// ---------------------------------------------------------------------------
// Extra PDF Nodes
// ---------------------------------------------------------------------------

export const EXTRA_PDF_NODES: readonly WorkflowNodeDefinition[] = [
  defineNode({
    typeId: "pdf.markdown-to-pdf",
    name: "Markdown to PDF",
    shortName: "MD → PDF",
    family: "pdf",
    group: "Convert",
    description: "Convert Markdown or basic HTML into an auto-paginated, searchable PDF document.",
    keywords: ["markdown", "md", "html", "pdf", "document", "report", "readme", "export"],
    iconName: "file-text",
    inputs: [{ id: "in", label: "Markdown", kind: "text" }],
    outputs: [{ id: "out", label: "PDF", kind: "pdf" }],
    settingsSpec: {
      fields: {
        pageSize: {
          kind: "select",
          label: "Page size",
          default: "A4",
          choices: [
            { label: "A4 (210 × 297 mm)", value: "A4" },
            { label: "US Letter (8.5 × 11 in)", value: "Letter" },
            { label: "US Legal (8.5 × 14 in)", value: "Legal" },
          ],
        },
        margin: {
          kind: "select",
          label: "Page margin",
          default: "normal",
          choices: [
            { label: "Normal", value: "normal" },
            { label: "Narrow", value: "narrow" },
            { label: "Wide", value: "wide" },
          ],
        },
        fontFamily: {
          kind: "select",
          label: "Font style",
          default: "helvetica",
          choices: [
            { label: "Sans-serif (Clean)", value: "helvetica" },
            { label: "Serif (Editorial)", value: "times" },
            { label: "Monospace (Technical)", value: "courier" },
          ],
        },
        fontSize: {
          kind: "number",
          label: "Base font size",
          default: 11,
          min: 9,
          max: 16,
          step: 1,
          suffix: "pt",
        },
        includePageNumbers: {
          kind: "toggle",
          label: "Include page numbers",
          help: "Adds centered page numbers in the footer of every page.",
          default: true,
        },
        documentTitle: {
          kind: "text",
          label: "Document title",
          help: "Sets the PDF document title and default filename. Defaults to the first heading if blank.",
          default: "",
          placeholder: "Optional PDF title",
          maxLength: 120,
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "markdown-to-pdf",
      toolId: "pdf.markdown-to-pdf",
      batchMode: "text",
      outputKind: "pdf",
    },
    summarize(settings) {
      const pageSize = strSetting(settings, "pageSize", "A4");
      const fontSize = numSetting(settings, "fontSize", 11);
      const pageNumbers = boolSetting(settings, "includePageNumbers", true);
      return pageNumbers ? `${pageSize} · ${fontSize}pt · Page #` : `${pageSize} · ${fontSize}pt`;
    },
  }),
  defineNode({
    typeId: "pdf.delete-pages",
    name: "Delete PDF Pages",
    shortName: "Delete Pages",
    family: "pdf",
    group: "Pages",
    description: "Remove selected pages or ranges while keeping at least one valid page.",
    keywords: ["delete", "remove", "drop", "pages", "trim", "pdf"],
    iconName: "scissors",
    inputs: [{ id: "in", label: "PDF", kind: "pdf" }],
    outputs: [{ id: "out", label: "PDF", kind: "pdf" }],
    settingsSpec: {
      fields: {
        pages: {
          kind: "text",
          label: "Pages to delete",
          help: "Ranges such as 1-3,5, or odd / even. At least one page must remain.",
          default: "",
          placeholder: "e.g. 1-3,5",
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "delete-pdf-pages",
      toolId: "pdf.delete-pdf-pages",
      engine: "pdf",
      accept: PDF_ACCEPT,
      batchMode: "per-file",
      outputKind: "pdf",
    },
    summarize(settings) {
      const pages = strSetting(settings, "pages", "").trim();
      return pages ? `Delete ${clipText(pages, 20)}` : "No pages selected";
    },
  }),
  defineNode({
    typeId: "pdf.extract-pages",
    name: "Extract PDF Pages",
    shortName: "Extract Pages",
    family: "pdf",
    group: "Pages",
    description: "Create a new PDF containing only the selected pages in the order listed.",
    keywords: ["extract", "subset", "select", "pages", "copy", "range", "pdf"],
    iconName: "files",
    inputs: [{ id: "in", label: "PDF", kind: "pdf" }],
    outputs: [{ id: "out", label: "PDF", kind: "pdf" }],
    settingsSpec: {
      fields: {
        pages: {
          kind: "pages",
          label: "Pages",
          help: "Enter pages or ranges such as 1-3,5,8, or odd / even. Written in the order listed.",
          default: [1] as PageSelection,
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "extract-pdf-pages",
      toolId: "pdf.extract-pdf-pages",
      engine: "pdf",
      accept: PDF_ACCEPT,
      batchMode: "per-file",
      outputKind: "pdf",
    },
    summarize(settings) {
      return `Extract ${formatPages(settings.pages)}`;
    },
  }),
  defineNode({
    typeId: "pdf.reorder-pages",
    name: "Reorder PDF Pages",
    shortName: "Reorder Pages",
    family: "pdf",
    group: "Pages",
    description: "Rearrange PDF pages into an explicit custom page permutation.",
    keywords: ["reorder", "rearrange", "page order", "sort", "move", "shuffle", "pdf"],
    iconName: "arrow-up-down",
    inputs: [{ id: "in", label: "PDF", kind: "pdf" }],
    outputs: [{ id: "out", label: "PDF", kind: "pdf" }],
    settingsSpec: {
      fields: {
        pages: {
          kind: "pages",
          label: "Page order",
          help: "List every page number exactly once in the desired order (e.g. 3,1,2).",
          default: [1] as PageSelection,
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "reorder-pdf-pages",
      toolId: "pdf.reorder-pdf-pages",
      engine: "pdf",
      accept: PDF_ACCEPT,
      batchMode: "per-file",
      outputKind: "pdf",
    },
    summarize(settings) {
      const pages = settings.pages;
      if (Array.isArray(pages) && pages.length > 0) {
        return pages.length <= 5 ? `Order: ${pages.join(", ")}` : `${pages.length}-page order`;
      }
      if (typeof pages === "string" && pages.trim()) {
        return `Order: ${clipText(pages.trim(), 18)}`;
      }
      return "Custom order";
    },
  }),
  defineNode({
    typeId: "pdf.resize-pages",
    name: "Resize PDF Pages",
    shortName: "Resize PDF",
    family: "pdf",
    group: "Pages",
    description: "Scale PDF pages and their content to A4, Letter, Legal, or custom dimensions.",
    keywords: ["resize", "scale", "page size", "a4", "letter", "legal", "margin", "orientation"],
    iconName: "maximize-2",
    inputs: [{ id: "in", label: "PDF", kind: "pdf" }],
    outputs: [{ id: "out", label: "PDF", kind: "pdf" }],
    settingsSpec: {
      fields: {
        pages: {
          kind: "pages",
          presets: true,
          label: "Pages",
          help: "Which pages to resize. Leave on all, or list pages such as 1-3,5.",
          default: "all" as PageSelection,
        },
        pageSize: {
          kind: "select",
          label: "Page size",
          help: "Target sheet size. Choose Custom to enter exact dimensions in PDF points.",
          default: "a4",
          choices: [
            { label: "A4", value: "a4" },
            { label: "US Letter", value: "letter" },
            { label: "US Legal", value: "legal" },
            { label: "Custom", value: "custom" },
          ],
        },
        width: {
          kind: "number",
          label: "Width",
          help: "Custom page width in PDF points (72 pt = 1 inch; A4 is 595 × 842).",
          default: 595,
          min: 1,
          suffix: "pt",
          visibleWhen: { key: "pageSize", equals: "custom" },
        },
        height: {
          kind: "number",
          label: "Height",
          help: "Custom page height in PDF points.",
          default: 842,
          min: 1,
          suffix: "pt",
          visibleWhen: { key: "pageSize", equals: "custom" },
        },
        orientation: {
          kind: "select",
          label: "Orientation",
          help: "Portrait keeps the long edge vertical; landscape swaps target width and height.",
          default: "portrait",
          choices: [
            { label: "Portrait", value: "portrait" },
            { label: "Landscape", value: "landscape" },
          ],
        },
        fit: {
          kind: "select",
          label: "Fit",
          help: "Contain fits inside margins, cover fills and clips overflow, stretch fills exactly.",
          default: "contain",
          choices: [
            { label: "Contain", value: "contain" },
            { label: "Cover", value: "cover" },
            { label: "Stretch", value: "stretch" },
          ],
        },
        margin: {
          kind: "number",
          label: "Margin",
          help: "Blank border in PDF points kept on every side of resized content.",
          default: 18,
          min: 0,
          suffix: "pt",
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "resize-pdf-pages",
      toolId: "pdf.resize-pdf-pages",
      engine: "pdf",
      accept: PDF_ACCEPT,
      batchMode: "per-file",
      outputKind: "pdf",
    },
    summarize(settings) {
      const sizeKey = strSetting(settings, "pageSize", "a4");
      const sizeLabel =
        sizeKey === "custom"
          ? `${numSetting(settings, "width", 595)}×${numSetting(settings, "height", 842)}pt`
          : (RESIZE_PDF_PAGE_LABELS[sizeKey] ?? "A4");
      const orientation = capitalize(strSetting(settings, "orientation", "portrait"));
      const fit = capitalize(strSetting(settings, "fit", "contain"));
      return `${sizeLabel} · ${orientation} · ${fit}`;
    },
  }),
  defineNode({
    typeId: "pdf.metadata",
    name: "Edit PDF Metadata",
    shortName: "PDF Metadata",
    family: "pdf",
    group: "Organize",
    description: "Update or strip PDF title, author, subject, keywords, creator, producer, and dates.",
    keywords: ["metadata", "properties", "title", "author", "strip", "sanitize", "xmp", "info"],
    iconName: "file-code-2",
    inputs: [{ id: "in", label: "PDF", kind: "pdf" }],
    outputs: [{ id: "out", label: "PDF", kind: "pdf" }],
    settingsSpec: {
      fields: {
        stripAll: {
          kind: "toggle",
          label: "Strip all metadata",
          help: "Removes all document properties, dates, and embedded XMP metadata.",
          default: false,
        },
        title: {
          kind: "text",
          label: "Title",
          default: "",
          placeholder: "Document title",
          maxLength: 256,
          visibleWhen: { key: "stripAll", equals: false },
        },
        author: {
          kind: "text",
          label: "Author",
          default: "",
          placeholder: "Author name or organization",
          maxLength: 256,
          visibleWhen: { key: "stripAll", equals: false },
        },
        subject: {
          kind: "text",
          label: "Subject",
          default: "",
          placeholder: "Short description or subject",
          maxLength: 512,
          visibleWhen: { key: "stripAll", equals: false },
        },
        keywords: {
          kind: "text",
          label: "Keywords",
          default: "",
          placeholder: "Comma-separated keywords",
          maxLength: 512,
          visibleWhen: { key: "stripAll", equals: false },
        },
        creator: {
          kind: "text",
          label: "Creator application",
          default: "",
          placeholder: "Application that created the original document",
          maxLength: 256,
          visibleWhen: { key: "stripAll", equals: false },
        },
        producer: {
          kind: "text",
          label: "PDF producer",
          default: "",
          placeholder: "Software that produced the PDF",
          maxLength: 256,
          visibleWhen: { key: "stripAll", equals: false },
        },
        creationDate: {
          kind: "date",
          label: "Creation date",
          help: "Leave blank to clear the creation date.",
          default: "",
          visibleWhen: { key: "stripAll", equals: false },
        },
        modificationDate: {
          kind: "date",
          label: "Modification date",
          help: "Leave blank to clear the modification date.",
          default: "",
          visibleWhen: { key: "stripAll", equals: false },
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "pdf-metadata-editor",
      toolId: "pdf.pdf-metadata-editor",
      engine: "pdf",
      accept: PDF_ACCEPT,
      batchMode: "per-file",
      outputKind: "pdf",
    },
    summarize(settings) {
      if (boolSetting(settings, "stripAll", false)) return "Strip all metadata";
      const populated = PDF_METADATA_FIELD_KEYS.filter((key) => strSetting(settings, key, "").trim().length > 0);
      if (populated.length === 0) return "Clear metadata fields";
      if (populated.length === 1 && populated[0] === "title") {
        return `Title: “${clipText(strSetting(settings, "title", "").trim(), 16)}”`;
      }
      return `Set ${populated.length} ${populated.length === 1 ? "field" : "fields"}`;
    },
  }),
];
