import type { FieldSpec, PageSelection, SettingsSpec } from "../../lib/tool-framework/settings.ts";
import { EXTRA_CODE_CSV_NODES } from "./catalogCodeCsvNodes.ts";
import {
  EXTRA_GROUP_A_DATA_NODES,
  EXTRA_GROUP_A_IMAGE_NODES,
  EXTRA_GROUP_A_INPUT_NODES,
} from "./catalogExtraNodesA.ts";
import { FLOW_GLUE_NODES } from "./catalogFlowNodes.ts";
import { EXTRA_IMAGE_NODES, EXTRA_PDF_NODES } from "./catalogMediaNodes.ts";
import { EXTRA_PAIR_DATA_NODES } from "./catalogPairNodes.ts";
import { EXTRA_GENERATOR_INPUT_NODES, EXTRA_UTILITY_DATA_NODES } from "./catalogUtilityNodes.ts";
import { OPERATIONS, type OperationDefinition, type OperationGroup, type OperationParamSpec } from "./operations.ts";
import {
  arePortsCompatible,
  nextWorkflowNodeId,
  type NodeFamily,
  type PortKind,
  type WorkflowNodeDefinition,
  type WorkflowNodePosition,
  type WorkflowNodeRecord,
} from "../../lib/workflow/workflowTypes.ts";

export const NODE_FAMILIES: readonly { readonly id: NodeFamily; readonly label: string }[] = [
  { id: "input", label: "Inputs" },
  { id: "image", label: "Image" },
  { id: "pdf", label: "PDF" },
  { id: "video-audio", label: "Video & Audio" },
  { id: "data", label: "Data & Text" },
  { id: "output", label: "Outputs" },
];

const IMAGE_ACCEPT =
  "image/jpeg,image/jpg,.jpg,.jpeg,image/png,.png,image/webp,.webp,image/heic,image/heif,.heic,.heif";
const IMAGE_NO_HEIC_ACCEPT = "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp";
const IMAGE_AVIF_ACCEPT = "image/avif,image/jpeg,image/png,image/webp,.avif,.jpg,.jpeg,.png,.webp";
const IMAGE_COLLECT_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif";
const PDF_ACCEPT = "application/pdf,.pdf";
const VIDEO_ACCEPT = "video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov";
const AUDIO_ACCEPT = "audio/mpeg,audio/wav,audio/ogg,audio/flac,audio/mp4,.mp3,.wav,.ogg,.flac,.m4a";

const EMPTY_SPEC: SettingsSpec = { fields: {} };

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
// 1. Input Nodes
// ---------------------------------------------------------------------------

const INPUT_NODES: readonly WorkflowNodeDefinition[] = [
  defineNode({
    typeId: "input.files",
    name: "File Input",
    shortName: "Files",
    family: "input",
    group: "Inputs",
    description: "Drop or pick local images, PDFs, videos, or audio files to start a workflow.",
    keywords: ["upload", "file", "drop", "source", "batch"],
    iconName: "upload",
    inputs: [],
    outputs: [{ id: "out", label: "Files", kind: "any-file" }],
    settingsSpec: {
      fields: {
        acceptKind: {
          kind: "select",
          label: "File type",
          help: "Filters the file picker to a specific media family, or accepts any supported file.",
          default: "all",
          choices: [
            { label: "All files", value: "all" },
            { label: "Images", value: "image" },
            { label: "PDF documents", value: "pdf" },
            { label: "Videos", value: "video" },
            { label: "Audio files", value: "audio" },
          ],
        },
      },
    },
    binding: { kind: "input-files", accept: "*/*" },
    summarize(settings) {
      const kind = strSetting(settings, "acceptKind", "all");
      switch (kind) {
        case "image":
          return "Images";
        case "pdf":
          return "PDF files";
        case "video":
          return "Video files";
        case "audio":
          return "Audio files";
        default:
          return "Any files";
      }
    },
  }),
  defineNode({
    typeId: "input.text",
    name: "Text / Data Input",
    shortName: "Text",
    family: "input",
    group: "Inputs",
    description: "Provide raw text, JSON, CSV, Base64, YAML, or encoded payloads for data nodes.",
    keywords: ["text", "string", "csv", "json", "paste", "source"],
    iconName: "file-text",
    inputs: [],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        text: {
          kind: "textarea",
          label: "Input text",
          help: "Paste or type the starting text or structured data payload.",
          default: "",
          rows: 6,
        },
      },
    },
    binding: { kind: "input-text" },
    summarize(settings) {
      const text = strSetting(settings, "text", "");
      if (!text) return "Empty input";
      const lines = text.split(/\r?\n/).length;
      return lines > 1 ? `${lines} lines · ${text.length} chars` : `${text.length} chars`;
    },
  }),
];

// ---------------------------------------------------------------------------
// 2. Image Nodes
// ---------------------------------------------------------------------------

const IMAGE_OUTPUT_FORMAT_FIELD: FieldSpec = {
  kind: "select",
  label: "Output format",
  help: "Original keeps each file's own format (HEIC becomes JPG, since HEIC cannot be written here).",
  default: "original",
  choices: [
    { label: "Original", value: "original" },
    { label: "JPG", value: "jpeg" },
    { label: "PNG", value: "png" },
    { label: "WebP", value: "webp" },
  ],
};

const IMAGE_QUALITY_FIELD: FieldSpec = {
  kind: "slider",
  label: "Quality",
  help: "Applies to JPG and WebP output. PNG is lossless and ignores it.",
  default: 80,
  min: 30,
  max: 100,
  suffix: "%",
};

const IMAGE_NODES: readonly WorkflowNodeDefinition[] = [
  defineNode({
    typeId: "image.resize",
    name: "Resize Image",
    shortName: "Resize",
    family: "image",
    group: "Transform",
    description: "Resize images by exact pixel box or percentage while preserving aspect ratio.",
    keywords: ["scale", "dimensions", "width", "height", "thumbnail"],
    iconName: "scaling",
    inputs: [{ id: "in", label: "Images", kind: "image" }],
    outputs: [{ id: "out", label: "Images", kind: "image" }],
    settingsSpec: {
      fields: {
        resizeUnit: {
          kind: "select",
          label: "Resize by",
          help: "Pixels targets an exact box. Percentage scales each image relative to its own size.",
          default: "pixels",
          choices: [
            { label: "Pixels", value: "pixels" },
            { label: "Percentage", value: "percentage" },
          ],
        },
        width: {
          kind: "number",
          label: "Width",
          help: "Target width in pixels.",
          default: 1920,
          min: 1,
          suffix: "px",
          visibleWhen: { key: "resizeUnit", equals: "pixels" },
        },
        height: {
          kind: "number",
          label: "Height",
          help: "Target height in pixels.",
          default: 1080,
          min: 1,
          suffix: "px",
          visibleWhen: { key: "resizeUnit", equals: "pixels" },
        },
        percentage: {
          kind: "number",
          label: "Scale",
          help: "Percentage of the original size.",
          default: 50,
          min: 1,
          suffix: "%",
          visibleWhen: { key: "resizeUnit", equals: "percentage" },
        },
        lockAspectRatio: {
          kind: "toggle",
          label: "Lock aspect ratio",
          help: "Keeps the original proportions.",
          default: true,
        },
        noUpscale: {
          kind: "toggle",
          label: "Never enlarge",
          help: "Images already smaller than the target are left alone rather than being stretched up.",
          default: true,
        },
        fit: {
          kind: "select",
          label: "Fit",
          help: "How the image sits inside an exact width and height: contain, cover, or stretch.",
          default: "contain",
          choices: [
            { label: "Contain", value: "contain" },
            { label: "Cover", value: "cover" },
            { label: "Stretch", value: "stretch" },
          ],
        },
        outputFormat: IMAGE_OUTPUT_FORMAT_FIELD,
        quality: IMAGE_QUALITY_FIELD,
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "resize-image",
      toolId: "media.resize-image",
      engine: "image",
      accept: IMAGE_ACCEPT,
      batchMode: "per-file",
      outputKind: "image",
    },
    summarize(settings) {
      const unit = strSetting(settings, "resizeUnit", "pixels");
      const size =
        unit === "percentage"
          ? `${numSetting(settings, "percentage", 50)}%`
          : `${numSetting(settings, "width", 1920)} × ${numSetting(settings, "height", 1080)}`;
      const format = strSetting(settings, "outputFormat", "original");
      const quality = numSetting(settings, "quality", 80);
      return format === "png" ? `${size} · PNG` : `${size} · ${formatImageOutput(format)} · ${quality}%`;
    },
  }),
  defineNode({
    typeId: "image.compress",
    name: "Compress Image",
    shortName: "Compress",
    family: "image",
    group: "Optimize",
    description: "Reduce image file size while keeping format and dimensions.",
    keywords: ["optimize", "shrink", "quality", "smaller"],
    iconName: "minimize-2",
    inputs: [{ id: "in", label: "Images", kind: "image" }],
    outputs: [{ id: "out", label: "Images", kind: "image" }],
    settingsSpec: {
      fields: {
        preset: {
          kind: "select",
          label: "Preset",
          help: "Best keeps the most detail; smallest squeezes hardest.",
          default: "balanced",
          choices: [
            { label: "Best quality", value: "best" },
            { label: "Balanced", value: "balanced" },
            { label: "Smallest file", value: "smallest" },
            { label: "Fast", value: "fast" },
            { label: "Maximum compression", value: "maximum" },
          ],
        },
        advancedQuality: {
          kind: "toggle",
          label: "Set quality manually",
          help: "Overrides the preset's quality for JPEG and WebP outputs.",
          default: false,
        },
        quality: {
          kind: "slider",
          label: "Quality",
          help: "Applies to JPEG and WebP output.",
          default: 80,
          min: 30,
          max: 100,
          suffix: "%",
          visibleWhen: { key: "advancedQuality", equals: true },
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "compress-image",
      toolId: "media.compress-image",
      engine: "image",
      accept: IMAGE_ACCEPT,
      batchMode: "per-file",
      outputKind: "image",
    },
    summarize(settings) {
      const preset = capitalize(strSetting(settings, "preset", "balanced"));
      if (boolSetting(settings, "advancedQuality", false)) {
        return `${preset} · ${numSetting(settings, "quality", 80)}%`;
      }
      return preset;
    },
  }),
  defineNode({
    typeId: "image.convert",
    name: "Convert Image Format",
    shortName: "Convert",
    family: "image",
    group: "Convert",
    description: "Convert images between WebP, AVIF, PNG, and JPEG.",
    keywords: ["avif", "webp", "png", "jpeg", "jpg", "format"],
    iconName: "arrow-left-right",
    inputs: [{ id: "in", label: "Images", kind: "image" }],
    outputs: [{ id: "out", label: "Images", kind: "image" }],
    settingsSpec: {
      fields: {
        targetFormat: {
          kind: "select",
          label: "Target format",
          help: "Convert any input image into WebP, AVIF, PNG, or JPEG.",
          default: "webp",
          choices: [
            { label: "AVIF (Smallest modern size)", value: "avif" },
            { label: "WebP (Fast web format)", value: "webp" },
            { label: "PNG (Lossless, transparent)", value: "png" },
            { label: "JPEG (Universal compatibility)", value: "jpeg" },
          ],
        },
        quality: {
          kind: "slider",
          label: "Quality",
          help: "Applies to AVIF, JPEG, and WebP outputs. PNG is always lossless.",
          default: 80,
          min: 10,
          max: 100,
          step: 1,
          suffix: "%",
        },
        speed: {
          kind: "slider",
          label: "Encoding speed",
          help: "Higher values encode faster; lower values spend more time to shrink AVIF file size.",
          default: 6,
          min: 0,
          max: 10,
          step: 1,
          visibleWhen: { key: "targetFormat", equals: "avif" },
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "avif-converter",
      toolId: "media.avif-converter",
      engine: "image",
      accept: IMAGE_AVIF_ACCEPT,
      batchMode: "per-file",
      outputKind: "image",
    },
    summarize(settings) {
      const target = strSetting(settings, "targetFormat", "webp");
      const quality = numSetting(settings, "quality", 80);
      if (target === "png") return "PNG · Lossless";
      if (target === "avif") return `AVIF · ${quality}% · Speed ${numSetting(settings, "speed", 6)}`;
      return `${formatImageOutput(target)} · ${quality}%`;
    },
  }),
  defineNode({
    typeId: "image.blur",
    name: "Blur Image",
    shortName: "Blur",
    family: "image",
    group: "Effects",
    description: "Apply a full-frame Gaussian blur to images.",
    keywords: ["gaussian", "soften", "privacy", "redact", "filter"],
    iconName: "droplet",
    inputs: [{ id: "in", label: "Images", kind: "image" }],
    outputs: [{ id: "out", label: "Images", kind: "image" }],
    settingsSpec: {
      fields: {
        radius: {
          kind: "slider",
          label: "Blur radius",
          help: "Higher radius produces a stronger blur.",
          default: 12,
          min: 1,
          max: 40,
          step: 1,
          suffix: "px",
        },
        outputFormat: IMAGE_OUTPUT_FORMAT_FIELD,
      },
    },
    binding: { kind: "native", handlerId: "blur-image-full" },
    summarize(settings) {
      const radius = numSetting(settings, "radius", 12);
      const format = formatImageOutput(strSetting(settings, "outputFormat", "original"));
      return `${radius}px blur · ${format}`;
    },
  }),
  defineNode({
    typeId: "image.rotate",
    name: "Rotate Image",
    shortName: "Rotate",
    family: "image",
    group: "Transform",
    description: "Rotate images clockwise by 90°, 180°, or 270°.",
    keywords: ["turn", "orientation", "clockwise", "degrees"],
    iconName: "rotate-cw",
    inputs: [{ id: "in", label: "Images", kind: "image" }],
    outputs: [{ id: "out", label: "Images", kind: "image" }],
    settingsSpec: {
      fields: {
        degrees: {
          kind: "select",
          label: "Rotation",
          help: "Clockwise. Every image in the run is turned by the same amount.",
          default: "90",
          choices: [
            { label: "90° clockwise", value: "90" },
            { label: "180°", value: "180" },
            { label: "270° clockwise", value: "270" },
          ],
        },
        outputFormat: IMAGE_OUTPUT_FORMAT_FIELD,
        quality: IMAGE_QUALITY_FIELD,
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "rotate-image",
      toolId: "media.rotate-image",
      engine: "image",
      accept: IMAGE_ACCEPT,
      batchMode: "per-file",
      outputKind: "image",
    },
    summarize(settings) {
      const deg = strSetting(settings, "degrees", "90");
      const format = formatImageOutput(strSetting(settings, "outputFormat", "original"));
      return `${deg}° CW · ${format}`;
    },
  }),
  defineNode({
    typeId: "image.flip",
    name: "Flip Image",
    shortName: "Flip",
    family: "image",
    group: "Transform",
    description: "Mirror images horizontally or vertically.",
    keywords: ["mirror", "horizontal", "vertical", "reflect"],
    iconName: "flip-horizontal-2",
    inputs: [{ id: "in", label: "Images", kind: "image" }],
    outputs: [{ id: "out", label: "Images", kind: "image" }],
    settingsSpec: {
      fields: {
        axis: {
          kind: "select",
          label: "Direction",
          help: "Horizontal mirrors left to right; vertical mirrors top to bottom.",
          default: "horizontal",
          choices: [
            { label: "Horizontal", value: "horizontal" },
            { label: "Vertical", value: "vertical" },
          ],
        },
        outputFormat: IMAGE_OUTPUT_FORMAT_FIELD,
        quality: IMAGE_QUALITY_FIELD,
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "flip-image",
      toolId: "media.flip-image",
      engine: "image",
      accept: IMAGE_ACCEPT,
      batchMode: "per-file",
      outputKind: "image",
    },
    summarize(settings) {
      const axis = capitalize(strSetting(settings, "axis", "horizontal"));
      const format = formatImageOutput(strSetting(settings, "outputFormat", "original"));
      return `${axis} · ${format}`;
    },
  }),
  defineNode({
    typeId: "image.strip-metadata",
    name: "Strip Image Metadata",
    shortName: "Strip EXIF",
    family: "image",
    group: "Optimize",
    description: "Apply EXIF orientation and remove GPS, camera, and embedded metadata.",
    keywords: ["exif", "privacy", "gps", "metadata", "clean"],
    iconName: "shield-off",
    inputs: [{ id: "in", label: "Images", kind: "image" }],
    outputs: [{ id: "out", label: "Images", kind: "image" }],
    settingsSpec: EMPTY_SPEC,
    binding: {
      kind: "tool-worker",
      toolKey: "remove-image-metadata",
      toolId: "media.remove-image-metadata",
      engine: "image",
      accept: IMAGE_ACCEPT,
      batchMode: "per-file",
      outputKind: "image",
    },
    summarize: () => "Remove EXIF & GPS",
  }),
  defineNode({
    typeId: "image.remove-bg",
    name: "Remove Background",
    shortName: "Remove BG",
    family: "image",
    group: "Effects",
    description: "Isolate the foreground subject locally and export transparent or solid cutouts.",
    keywords: ["cutout", "transparent", "mask", "background", "ai"],
    iconName: "eraser",
    inputs: [{ id: "in", label: "Images", kind: "image" }],
    outputs: [{ id: "out", label: "Cutouts", kind: "image" }],
    settingsSpec: {
      fields: {
        background: {
          kind: "select",
          label: "Background fill",
          help: "Keep a transparent cutout or place the subject on a solid color.",
          default: "transparent",
          choices: [
            { label: "Transparent", value: "transparent" },
            { label: "White", value: "white" },
            { label: "Black", value: "black" },
            { label: "Custom color", value: "custom" },
          ],
        },
        backgroundColor: {
          kind: "color",
          label: "Custom background color",
          help: "Choose any hex color for the replacement background.",
          default: "#ffffff",
          visibleWhen: { key: "background", equals: "custom" },
        },
        outputFormat: {
          kind: "select",
          label: "Output format",
          help: "Use PNG or WebP to preserve transparency. JPEG uses a solid background.",
          default: "png",
          choices: [
            { label: "PNG (Lossless, transparent)", value: "png" },
            { label: "WebP (Smaller, transparent)", value: "webp" },
            { label: "JPEG (Solid background)", value: "jpeg" },
          ],
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "background-remover",
      toolId: "media.background-remover",
      engine: "image",
      accept: IMAGE_NO_HEIC_ACCEPT,
      batchMode: "per-file",
      outputKind: "image",
    },
    summarize(settings) {
      const bg = strSetting(settings, "background", "transparent");
      const bgLabel = bg === "custom" ? strSetting(settings, "backgroundColor", "#ffffff") : capitalize(bg);
      return `${bgLabel} · ${formatImageOutput(strSetting(settings, "outputFormat", "png"))}`;
    },
  }),
  defineNode({
    typeId: "image.combine",
    name: "Combine Images",
    shortName: "Combine",
    family: "image",
    group: "Compose",
    description: "Stitch multiple images into one row, column, or grid collage.",
    keywords: ["stitch", "collage", "merge", "grid", "join"],
    iconName: "layout-grid",
    inputs: [{ id: "in", label: "Images", kind: "image", multiple: true }],
    outputs: [{ id: "out", label: "Combined", kind: "image" }],
    settingsSpec: {
      fields: {
        layout: {
          kind: "select",
          label: "Layout",
          help: "Horizontal places images in one row, vertical in one column, grid wraps across columns.",
          default: "horizontal",
          choices: [
            { label: "Horizontal", value: "horizontal" },
            { label: "Vertical", value: "vertical" },
            { label: "Grid", value: "grid" },
          ],
        },
        columns: {
          kind: "number",
          label: "Columns",
          help: "How many images per row in the grid.",
          default: 2,
          min: 1,
          visibleWhen: { key: "layout", equals: "grid" },
        },
        cellSizing: {
          kind: "select",
          label: "Cell sizing",
          help: "Centered keeps original pixels, Fit shows the whole image, Fill crops to cover.",
          default: "centered",
          choices: [
            { label: "Centered · largest cell", value: "centered" },
            { label: "Fit · largest cell", value: "fit" },
            { label: "Fill · largest cell", value: "fill" },
          ],
          visibleWhen: { key: "layout", equals: "grid" },
        },
        gap: {
          kind: "number",
          label: "Gap",
          help: "Spacing in pixels between images.",
          default: 0,
          min: 0,
          suffix: "px",
        },
        background: {
          kind: "color",
          label: "Background",
          help: "Fills gaps, padding, and any transparent area.",
          default: "#ffffff",
        },
        outputFormat: {
          kind: "select",
          label: "Output format",
          help: "PNG keeps edges crisp; JPEG and WebP shrink photographic output.",
          default: "png",
          choices: [
            { label: "PNG", value: "png" },
            { label: "JPEG", value: "jpeg" },
            { label: "WebP", value: "webp" },
          ],
        },
        quality: IMAGE_QUALITY_FIELD,
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "combine-images",
      toolId: "media.combine-images",
      engine: "image",
      accept: IMAGE_COLLECT_ACCEPT,
      batchMode: "collect",
      outputKind: "image",
    },
    summarize(settings) {
      const layout = strSetting(settings, "layout", "horizontal");
      const layoutLabel = layout === "grid" ? `Grid ${numSetting(settings, "columns", 2)} cols` : capitalize(layout);
      return `${layoutLabel} · ${formatImageOutput(strSetting(settings, "outputFormat", "png"))}`;
    },
  }),
  defineNode({
    typeId: "image.to-pdf",
    name: "Images to PDF",
    shortName: "Image → PDF",
    family: "image",
    group: "Convert",
    description: "Pack one or more images into a single multi-page PDF document.",
    keywords: ["pdf", "document", "export", "pack"],
    iconName: "file-output",
    inputs: [{ id: "in", label: "Images", kind: "image", multiple: true }],
    outputs: [{ id: "out", label: "PDF", kind: "pdf" }],
    settingsSpec: {
      fields: {
        page: {
          kind: "select",
          label: "Page",
          help: "Auto sizes each page to its image. A4 and Letter use a fixed page size.",
          default: "auto",
          choices: [
            { label: "Auto", value: "auto" },
            { label: "A4", value: "a4" },
            { label: "Letter", value: "letter" },
          ],
        },
        orientation: {
          kind: "select",
          label: "Orientation",
          help: "Auto follows each image's aspect ratio.",
          default: "auto",
          choices: [
            { label: "Auto", value: "auto" },
            { label: "Portrait", value: "portrait" },
            { label: "Landscape", value: "landscape" },
          ],
        },
        margin: {
          kind: "select",
          label: "Margin",
          help: "White space around the image on every page.",
          default: "small",
          choices: [
            { label: "None", value: "none" },
            { label: "Small", value: "small" },
            { label: "Normal", value: "normal" },
          ],
        },
        fit: {
          kind: "select",
          label: "Fit",
          help: "Contain keeps the whole image visible; Fill covers the page.",
          default: "contain",
          choices: [
            { label: "Contain", value: "contain" },
            { label: "Fill", value: "fill" },
          ],
        },
        quality: {
          kind: "select",
          label: "Quality",
          help: "Original embeds untouched JPG/PNG data; Balanced and Small re-encode as JPEG.",
          default: "balanced",
          choices: [
            { label: "Original", value: "original" },
            { label: "Balanced", value: "balanced" },
            { label: "Small", value: "small" },
          ],
        },
        background: {
          kind: "color",
          label: "Alpha background",
          help: "Transparent pixels are flattened onto this color.",
          default: "#ffffff",
        },
        filename: {
          kind: "text",
          label: "Output filename",
          help: "Name of the produced PDF.",
          default: "converted-images.pdf",
          maxLength: 120,
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "image-to-pdf",
      toolId: "pdf.image-to-pdf",
      engine: "image",
      accept: IMAGE_COLLECT_ACCEPT,
      batchMode: "collect",
      outputKind: "pdf",
    },
    summarize(settings) {
      const page = strSetting(settings, "page", "auto").toUpperCase();
      const quality = capitalize(strSetting(settings, "quality", "balanced"));
      return `${page === "AUTO" ? "Auto page" : page} · ${quality}`;
    },
  }),
  defineNode({
    typeId: "image.to-base64",
    name: "Image to Base64",
    shortName: "Image → B64",
    family: "image",
    group: "Convert",
    description: "Encode an image file into a Base64 string or inline data URI.",
    keywords: ["base64", "data uri", "encode", "inline"],
    iconName: "code",
    inputs: [{ id: "in", label: "Image", kind: "image" }],
    outputs: [{ id: "out", label: "Base64", kind: "text" }],
    settingsSpec: {
      fields: {
        includeDataUri: {
          kind: "toggle",
          label: "Include data: URI prefix",
          help: "Prefix with data:image/...;base64, so it can be embedded directly in HTML or CSS.",
          default: true,
        },
      },
    },
    binding: { kind: "native", handlerId: "image-to-base64" },
    summarize(settings) {
      return boolSetting(settings, "includeDataUri", true) ? "Data URI" : "Raw Base64";
    },
  }),
  defineNode({
    typeId: "image.from-base64",
    name: "Base64 to Image",
    shortName: "B64 → Image",
    family: "image",
    group: "Convert",
    description: "Decode a Base64 string or data URI back into an image file.",
    keywords: ["base64", "decode", "data uri", "image"],
    iconName: "image",
    inputs: [{ id: "in", label: "Base64", kind: "text" }],
    outputs: [{ id: "out", label: "Image", kind: "image" }],
    settingsSpec: {
      fields: {
        filename: {
          kind: "text",
          label: "Output filename",
          help: "Base name for the decoded image file (extension inferred from image bytes).",
          default: "decoded-image",
          placeholder: "decoded-image",
          maxLength: 120,
        },
      },
    },
    binding: { kind: "native", handlerId: "base64-to-image" },
    summarize(settings) {
      return strSetting(settings, "filename", "decoded-image") || "decoded-image";
    },
  }),
];

// ---------------------------------------------------------------------------
// 3. PDF Nodes
// ---------------------------------------------------------------------------

const PDF_NODES: readonly WorkflowNodeDefinition[] = [
  defineNode({
    typeId: "pdf.merge",
    name: "Merge PDF",
    shortName: "Merge PDF",
    family: "pdf",
    group: "Organize",
    description: "Combine multiple PDF documents into one ordered PDF.",
    keywords: ["combine", "join", "concat", "append"],
    iconName: "file-plus-2",
    inputs: [{ id: "in", label: "PDFs", kind: "pdf", multiple: true }],
    outputs: [{ id: "out", label: "PDF", kind: "pdf" }],
    settingsSpec: EMPTY_SPEC,
    binding: {
      kind: "tool-worker",
      toolKey: "merge-pdf",
      toolId: "pdf.merge-pdf",
      engine: "pdf",
      accept: PDF_ACCEPT,
      batchMode: "collect",
      outputKind: "pdf",
    },
    summarize: () => "Combine into 1 PDF",
  }),
  defineNode({
    typeId: "pdf.split",
    name: "Split PDF",
    shortName: "Split PDF",
    family: "pdf",
    group: "Organize",
    description: "Split a PDF by every page, fixed intervals, or custom page ranges.",
    keywords: ["extract", "pages", "cut", "range", "chunk"],
    iconName: "scissors",
    inputs: [{ id: "in", label: "PDF", kind: "pdf" }],
    outputs: [{ id: "out", label: "PDFs", kind: "pdf" }],
    settingsSpec: {
      fields: {
        mode: {
          kind: "select",
          label: "Split mode",
          help: "Cut into one file per page, fixed-size chunks, or explicit ranges.",
          default: "every-page",
          choices: [
            { label: "Every page", value: "every-page" },
            { label: "Every N pages", value: "interval" },
            { label: "Custom ranges", value: "ranges" },
          ],
        },
        interval: {
          kind: "number",
          label: "Pages per file",
          help: "Each output file takes this many pages.",
          default: 1,
          min: 1,
          visibleWhen: { key: "mode", equals: "interval" },
        },
        ranges: {
          kind: "text",
          label: "Ranges",
          help: "Separate files with semicolons (e.g. 1-3;4-6).",
          default: "1",
          placeholder: "1-3;4-6",
          visibleWhen: { key: "mode", equals: "ranges" },
        },
        bundleAsZip: {
          kind: "toggle",
          label: "Bundle as ZIP",
          help: "Keep off so downstream workflow nodes receive individual PDF files.",
          default: false,
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "split-pdf",
      toolId: "pdf.split-pdf",
      engine: "pdf",
      accept: PDF_ACCEPT,
      batchMode: "per-file",
      outputKind: "pdf",
    },
    summarize(settings) {
      const mode = strSetting(settings, "mode", "every-page");
      if (mode === "interval") return `Every ${numSetting(settings, "interval", 1)} pages`;
      if (mode === "ranges") return `Ranges: ${strSetting(settings, "ranges", "1")}`;
      return "Every page";
    },
  }),
  defineNode({
    typeId: "pdf.compress",
    name: "Compress PDF",
    shortName: "Compress PDF",
    family: "pdf",
    group: "Optimize",
    description: "Shrink PDF size structurally (preserving text) or via strong raster compression.",
    keywords: ["optimize", "shrink", "reduce", "qpdf"],
    iconName: "minimize-2",
    inputs: [{ id: "in", label: "PDF", kind: "pdf" }],
    outputs: [{ id: "out", label: "PDF", kind: "pdf" }],
    settingsSpec: {
      fields: {
        mode: {
          kind: "select",
          label: "Compression mode",
          help: "Preserve Document keeps text and links intact. Strong Compression rasterizes pages.",
          default: "preserve",
          choices: [
            { label: "Preserve Document", value: "preserve" },
            { label: "Strong Compression", value: "strong" },
          ],
        },
        removeMetadata: {
          kind: "toggle",
          label: "Remove document metadata",
          help: "Strips document info metadata while preserving structure.",
          default: true,
          visibleWhen: { key: "mode", equals: "preserve" },
        },
        strongPreset: {
          kind: "select",
          label: "Preset",
          help: "Lower DPI produces a smaller file.",
          default: "balanced",
          choices: [
            { label: "High · 150 DPI", value: "high" },
            { label: "Balanced · 120 DPI", value: "balanced" },
            { label: "Smallest · 96 DPI", value: "smallest" },
          ],
          visibleWhen: { key: "mode", equals: "strong" },
        },
        color: {
          kind: "select",
          label: "Color",
          help: "Grayscale and black-and-white shrink scanned documents further.",
          default: "original",
          choices: [
            { label: "Original", value: "original" },
            { label: "Grayscale", value: "grayscale" },
            { label: "Black and white", value: "black-and-white" },
          ],
          visibleWhen: { key: "mode", equals: "strong" },
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "compress-pdf",
      toolId: "pdf.compress-pdf",
      engine: "pdf",
      accept: PDF_ACCEPT,
      batchMode: "per-file",
      outputKind: "pdf",
    },
    summarize(settings) {
      const mode = strSetting(settings, "mode", "preserve");
      if (mode === "strong") {
        const preset = capitalize(strSetting(settings, "strongPreset", "balanced"));
        return `Strong · ${preset}`;
      }
      return boolSetting(settings, "removeMetadata", true) ? "Preserve · Strip metadata" : "Preserve structure";
    },
  }),
  defineNode({
    typeId: "pdf.rotate",
    name: "Rotate PDF Pages",
    shortName: "Rotate PDF",
    family: "pdf",
    group: "Organize",
    description: "Rotate all or selected pages of a PDF clockwise.",
    keywords: ["turn", "orientation", "pages", "clockwise"],
    iconName: "rotate-cw",
    inputs: [{ id: "in", label: "PDF", kind: "pdf" }],
    outputs: [{ id: "out", label: "PDF", kind: "pdf" }],
    settingsSpec: {
      fields: {
        pages: {
          kind: "pages",
          label: "Pages",
          help: "Use all, odd, even, or ranges such as 1-3,5.",
          default: "all" as PageSelection,
        },
        degrees: {
          kind: "select",
          label: "Rotation",
          help: "Applied clockwise on top of each page's existing rotation.",
          default: "90",
          choices: [
            { label: "90°", value: "90" },
            { label: "180°", value: "180" },
            { label: "270°", value: "270" },
          ],
        },
        rotateSelectedOnly: {
          kind: "toggle",
          label: "Rotate selected only",
          help: "Turn off to rotate every page regardless of the page selection.",
          default: true,
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "rotate-pdf-pages",
      toolId: "pdf.rotate-pdf-pages",
      engine: "pdf",
      accept: PDF_ACCEPT,
      batchMode: "per-file",
      outputKind: "pdf",
    },
    summarize(settings) {
      const deg = strSetting(settings, "degrees", "90");
      const scope = boolSetting(settings, "rotateSelectedOnly", true) ? formatPages(settings.pages) : "All pages";
      return `${deg}° CW · ${scope}`;
    },
  }),
  defineNode({
    typeId: "pdf.watermark",
    name: "Watermark PDF",
    shortName: "Watermark",
    family: "pdf",
    group: "Stamp",
    description: "Stamp text or a connected image watermark onto PDF pages.",
    keywords: ["stamp", "confidential", "draft", "brand", "logo"],
    iconName: "stamp",
    inputs: [
      { id: "in", label: "PDF", kind: "pdf" },
      { id: "watermark", label: "Image", kind: "image", optional: true },
    ],
    outputs: [{ id: "out", label: "PDF", kind: "pdf" }],
    settingsSpec: {
      fields: {
        watermarkKind: {
          kind: "select",
          label: "Watermark",
          help: "Use text or connect an image to the optional Watermark image port.",
          default: "text",
          choices: [
            { label: "Text", value: "text" },
            { label: "JPG or PNG image", value: "image" },
          ],
        },
        watermarkText: {
          kind: "text",
          label: "Text",
          help: "Must fit the standard PDF font.",
          default: "DRAFT",
          visibleWhen: { key: "watermarkKind", equals: "text" },
        },
        pages: {
          kind: "pages",
          presets: true,
          label: "Pages",
          help: "Choose which pages receive the watermark.",
          default: "all" as PageSelection,
        },
        opacity: {
          kind: "slider",
          label: "Opacity",
          default: 25,
          min: 5,
          max: 100,
          suffix: "%",
        },
        watermarkSize: {
          kind: "number",
          label: "Size",
          help: "Font size in points for text; percentage of page width for an image.",
          default: 48,
          min: 1,
          suffix: "pt / %",
        },
        watermarkRotation: {
          kind: "number",
          label: "Rotation",
          default: -30,
          min: -180,
          max: 180,
          leadingIcon: "rotate-cw",
        },
        position: {
          kind: "position",
          label: "Position",
          help: "Anchor point on the page, inset 24 points from the edges.",
          default: "bottom-center",
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "watermark-pdf",
      toolId: "pdf.watermark-pdf",
      engine: "pdf",
      accept: "application/pdf,image/jpeg,image/png",
      batchMode: "watermark-pdf",
      outputKind: "pdf",
    },
    summarize(settings) {
      const kind = strSetting(settings, "watermarkKind", "text");
      const opacity = numSetting(settings, "opacity", 25);
      if (kind === "image") return `Image · ${opacity}%`;
      const text = strSetting(settings, "watermarkText", "DRAFT").trim() || "DRAFT";
      const clipped = text.length > 18 ? `${text.slice(0, 17)}…` : text;
      return `“${clipped}” · ${opacity}%`;
    },
  }),
  defineNode({
    typeId: "pdf.page-numbers",
    name: "Add Page Numbers",
    shortName: "Page Numbers",
    family: "pdf",
    group: "Stamp",
    description: "Add configurable page numbers to every page of a PDF.",
    keywords: ["pagination", "footer", "header", "numbering"],
    iconName: "hash",
    inputs: [{ id: "in", label: "PDF", kind: "pdf" }],
    outputs: [{ id: "out", label: "PDF", kind: "pdf" }],
    settingsSpec: {
      fields: {
        format: {
          kind: "select",
          label: "Format",
          help: "Choose bare number, Page N, or N / total.",
          default: "number",
          choices: [
            { label: "1", value: "number" },
            { label: "Page 1", value: "page-number" },
            { label: "1 / 10", value: "number-of-total" },
          ],
        },
        start: {
          kind: "number",
          label: "Start at",
          help: "Number printed on the first page.",
          default: 1,
          min: 0,
        },
        fontSize: {
          kind: "number",
          label: "Font size",
          help: "Size of the number in PDF points.",
          default: 12,
          min: 6,
          suffix: "pt",
        },
        textColor: {
          kind: "color",
          label: "Text color",
          help: "Hex color for the page number.",
          default: "#1a1a1a",
        },
        position: {
          kind: "position",
          label: "Position",
          help: "Where the number sits on the page.",
          default: "bottom-center",
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "add-page-numbers",
      toolId: "pdf.add-page-numbers",
      engine: "pdf",
      accept: PDF_ACCEPT,
      batchMode: "per-file",
      outputKind: "pdf",
    },
    summarize(settings) {
      const fmt = strSetting(settings, "format", "number");
      const fmtLabel = fmt === "number-of-total" ? "1 / N" : fmt === "page-number" ? "Page 1" : "1, 2, 3";
      const pos = strSetting(settings, "position", "bottom-center").replace("-", " ");
      return `${fmtLabel} · ${pos}`;
    },
  }),
  defineNode({
    typeId: "pdf.protect",
    name: "Protect PDF",
    shortName: "Protect PDF",
    family: "pdf",
    group: "Security",
    description: "Encrypt a PDF with AES-256/128 password protection and optional permissions.",
    keywords: ["encrypt", "password", "lock", "security"],
    iconName: "lock",
    inputs: [{ id: "in", label: "PDF", kind: "pdf" }],
    outputs: [{ id: "out", label: "PDF", kind: "pdf" }],
    settingsSpec: {
      fields: {
        userPassword: {
          kind: "password",
          label: "Open password",
          help: "Required to open and view the protected PDF.",
          default: "",
          placeholder: "Enter a strong password",
        },
        encryptionLevel: {
          kind: "select",
          label: "Encryption standard",
          help: "AES-256 is modern and supports Unicode passwords.",
          default: "256",
          choices: [
            { label: "AES-256 (Recommended)", value: "256" },
            { label: "AES-128 (Legacy compatibility)", value: "128" },
          ],
        },
        restrictPermissions: {
          kind: "toggle",
          label: "Restrict document permissions",
          help: "Limit printing, editing, or copying text, or set an owner password.",
          default: false,
        },
        ownerPassword: {
          kind: "password",
          label: "Owner password (optional)",
          help: "Used to change permissions later. Leave blank to reuse the open password.",
          default: "",
          placeholder: "Optional separate permissions password",
          visibleWhen: { key: "restrictPermissions", equals: true },
        },
        printPermission: {
          kind: "select",
          label: "Printing",
          default: "full",
          choices: [
            { label: "Allow full quality", value: "full" },
            { label: "Low resolution only", value: "low" },
            { label: "Disallow printing", value: "none" },
          ],
          visibleWhen: { key: "restrictPermissions", equals: true },
        },
        modifyPermission: {
          kind: "select",
          label: "Editing & changes",
          default: "all",
          choices: [
            { label: "Allow all changes", value: "all" },
            { label: "Comments & form filling", value: "annotate" },
            { label: "Form filling only", value: "form" },
            { label: "Page assembly only", value: "assembly" },
            { label: "Disallow editing", value: "none" },
          ],
          visibleWhen: { key: "restrictPermissions", equals: true },
        },
        allowExtract: {
          kind: "toggle",
          label: "Allow copying text & images",
          help: "Turn off to prevent standard copy-and-paste extraction.",
          default: true,
          visibleWhen: { key: "restrictPermissions", equals: true },
        },
        allowAccessibility: {
          kind: "toggle",
          label: "Allow screen readers",
          help: "Keeps text accessible to assistive technologies.",
          default: true,
          visibleWhen: { key: "restrictPermissions", equals: true },
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "protect-pdf",
      toolId: "pdf.protect-pdf",
      engine: "pdf",
      accept: PDF_ACCEPT,
      batchMode: "per-file",
      outputKind: "pdf",
    },
    summarize(settings) {
      const bits = strSetting(settings, "encryptionLevel", "256");
      const hasPassword = Boolean(strSetting(settings, "userPassword", ""));
      return hasPassword ? `AES-${bits} · Password set` : `AES-${bits} · Needs password`;
    },
  }),
  defineNode({
    typeId: "pdf.unlock",
    name: "Unlock PDF",
    shortName: "Unlock PDF",
    family: "pdf",
    group: "Security",
    description: "Remove password protection and permission restrictions from a PDF.",
    keywords: ["decrypt", "password", "remove", "unprotect"],
    iconName: "unlock",
    inputs: [{ id: "in", label: "PDF", kind: "pdf" }],
    outputs: [{ id: "out", label: "PDF", kind: "pdf" }],
    settingsSpec: {
      fields: {
        password: {
          kind: "password",
          label: "PDF password",
          help: "Enter the password required to open this PDF. Leave blank for permission-only locks.",
          default: "",
          placeholder: "Enter the PDF password",
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "unlock-pdf",
      toolId: "pdf.unlock-pdf",
      engine: "pdf",
      accept: PDF_ACCEPT,
      batchMode: "per-file",
      outputKind: "pdf",
    },
    summarize(settings) {
      return strSetting(settings, "password", "") ? "Password supplied" : "Strip restrictions";
    },
  }),
  defineNode({
    typeId: "pdf.to-png",
    name: "PDF to PNG",
    shortName: "PDF → PNG",
    family: "pdf",
    group: "Convert",
    description: "Render selected PDF pages into crisp PNG images.",
    keywords: ["render", "rasterize", "image", "png"],
    iconName: "image",
    inputs: [{ id: "in", label: "PDF", kind: "pdf" }],
    outputs: [{ id: "out", label: "PNG images", kind: "image" }],
    settingsSpec: {
      fields: {
        pages: {
          kind: "pages",
          label: "Pages",
          help: "Use all, or ranges such as 1-3,5,8.",
          default: "all" as PageSelection,
        },
        dpi: {
          kind: "select",
          label: "Resolution",
          help: "150 DPI is fine for screens; 300 DPI is print resolution.",
          default: "150",
          choices: [
            { label: "150 DPI", value: "150" },
            { label: "300 DPI", value: "300" },
          ],
        },
        background: {
          kind: "select",
          label: "Background",
          help: "Transparent keeps alpha where the page has no content.",
          default: "white",
          choices: [
            { label: "White", value: "white" },
            { label: "Transparent", value: "transparent" },
          ],
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "pdf-to-png",
      toolId: "pdf.pdf-to-png",
      engine: "pdf",
      accept: PDF_ACCEPT,
      batchMode: "per-file",
      outputKind: "image",
    },
    summarize(settings) {
      const dpi = strSetting(settings, "dpi", "150");
      const bg = capitalize(strSetting(settings, "background", "white"));
      return `${dpi} DPI · ${bg}`;
    },
  }),
  defineNode({
    typeId: "pdf.to-jpg",
    name: "PDF to JPG",
    shortName: "PDF → JPG",
    family: "pdf",
    group: "Convert",
    description: "Render selected PDF pages into JPEG images.",
    keywords: ["render", "rasterize", "image", "jpg", "jpeg"],
    iconName: "image",
    inputs: [{ id: "in", label: "PDF", kind: "pdf" }],
    outputs: [{ id: "out", label: "JPG images", kind: "image" }],
    settingsSpec: {
      fields: {
        pages: {
          kind: "pages",
          label: "Pages",
          help: "Use all, or ranges such as 1-3,5,8.",
          default: "all" as PageSelection,
        },
        dpi: {
          kind: "select",
          label: "Resolution",
          help: "150 DPI is fine for screens; 300 DPI is print resolution.",
          default: "150",
          choices: [
            { label: "150 DPI", value: "150" },
            { label: "300 DPI", value: "300" },
          ],
        },
        quality: {
          kind: "slider",
          label: "Quality",
          help: "JPEG quality of each rendered page.",
          default: 80,
          min: 30,
          max: 100,
          suffix: "%",
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "pdf-to-jpg",
      toolId: "pdf.pdf-to-jpg",
      engine: "pdf",
      accept: PDF_ACCEPT,
      batchMode: "per-file",
      outputKind: "image",
    },
    summarize(settings) {
      return `${strSetting(settings, "dpi", "150")} DPI · ${numSetting(settings, "quality", 80)}%`;
    },
  }),
  defineNode({
    typeId: "pdf.to-text",
    name: "PDF to Text",
    shortName: "PDF → Text",
    family: "pdf",
    group: "Extract",
    description: "Extract structured text or Markdown from selectable PDF pages.",
    keywords: ["extract", "markdown", "txt", "read"],
    iconName: "file-text",
    inputs: [{ id: "in", label: "PDF", kind: "pdf" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        outputFormat: {
          kind: "select",
          label: "Output format",
          help: "Markdown infers headings from relative font sizes and formats bullet lists.",
          default: "markdown",
          choices: [
            { label: "Markdown (.md)", value: "markdown" },
            { label: "Plain text (.txt)", value: "text" },
          ],
        },
        includePageHeaders: {
          kind: "toggle",
          label: "Include page headers",
          help: "Insert a page heading before each page.",
          default: true,
        },
        pageRange: {
          kind: "text",
          label: "Page range (optional)",
          help: "Leave blank to extract every page, or specify pages such as 1-5, 8.",
          default: "",
          placeholder: "e.g. 1-5, 8",
        },
      },
    },
    binding: {
      kind: "tool-worker",
      toolKey: "pdf-to-text",
      toolId: "pdf.pdf-to-text",
      engine: "pdf",
      accept: PDF_ACCEPT,
      batchMode: "per-file",
      outputKind: "text",
    },
    summarize(settings) {
      const fmt = strSetting(settings, "outputFormat", "markdown") === "markdown" ? "Markdown" : "Plain text";
      const range = strSetting(settings, "pageRange", "").trim();
      return range ? `${fmt} · Pages ${range}` : `${fmt} · All pages`;
    },
  }),
  defineNode({
    typeId: "pdf.ocr",
    name: "PDF / Image OCR",
    shortName: "OCR",
    family: "pdf",
    group: "Extract",
    description: "Recognize text from scanned PDFs and images locally with Tesseract.",
    keywords: ["ocr", "scan", "recognize", "tesseract", "text"],
    iconName: "scan-text",
    inputs: [{ id: "in", label: "PDF or image", kind: "any-file" }],
    outputs: [{ id: "out", label: "Text", kind: "text" }],
    settingsSpec: {
      fields: {
        language: {
          kind: "select",
          label: "Recognition language",
          help: "Choose the primary language printed in your document or image.",
          default: "eng",
          choices: [
            { label: "English", value: "eng" },
            { label: "Hindi", value: "hin" },
            { label: "Spanish", value: "spa" },
            { label: "French", value: "fra" },
            { label: "German", value: "deu" },
            { label: "Portuguese", value: "por" },
            { label: "Arabic", value: "ara" },
            { label: "Chinese (Simplified)", value: "chi_sim" },
            { label: "Japanese", value: "jpn" },
            { label: "Russian", value: "rus" },
          ],
        },
        outputFormat: {
          kind: "select",
          label: "Output format",
          help: "Export recognized text as plain text or structured Markdown.",
          default: "text",
          choices: [
            { label: "Plain text (.txt)", value: "text" },
            { label: "Markdown (.md)", value: "markdown" },
          ],
        },
        maxPages: {
          kind: "number",
          label: "Max PDF pages",
          help: "Maximum number of PDF pages to process in one run (1–50).",
          default: 10,
          min: 1,
          max: 50,
          step: 1,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "pdf-ocr",
      toolId: "pdf.pdf-ocr",
      engine: "document-image",
      accept: "application/pdf,image/png,image/jpeg,image/webp,.pdf,.png,.jpg,.jpeg,.webp",
      batchMode: "per-file",
      outputKind: "text",
    },
    summarize(settings) {
      const lang = strSetting(settings, "language", "eng").toUpperCase();
      const fmt = strSetting(settings, "outputFormat", "text") === "markdown" ? "Markdown" : "Text";
      const maxPages = numSetting(settings, "maxPages", 10);
      return `${lang} · ${fmt} · ≤${maxPages}p`;
    },
  }),
];

// ---------------------------------------------------------------------------
// 4. Video & Audio Nodes
// ---------------------------------------------------------------------------

const VIDEO_AUDIO_NODES: readonly WorkflowNodeDefinition[] = [
  defineNode({
    typeId: "video.trim",
    name: "Trim Video",
    shortName: "Trim Video",
    family: "video-audio",
    group: "Video",
    description: "Cut MP4, WebM, or MOV clips to an exact start and end timestamp.",
    keywords: ["cut", "clip", "segment", "ffmpeg"],
    iconName: "scissors",
    inputs: [{ id: "in", label: "Video", kind: "video" }],
    outputs: [{ id: "out", label: "Video", kind: "video" }],
    settingsSpec: {
      fields: {
        startTime: {
          kind: "text",
          label: "Start time",
          help: "Accepted formats: SS (5), MM:SS (00:05), or HH:MM:SS (01:02:15).",
          default: "00:00",
          placeholder: "00:00",
          maxLength: 20,
        },
        endTime: {
          kind: "text",
          label: "End time",
          help: "Must be later than the start time.",
          default: "00:10",
          placeholder: "00:10",
          maxLength: 20,
        },
        mode: {
          kind: "select",
          label: "Trim mode",
          help: "Fast mode copies streams losslessly; Frame-accurate re-encodes to exact frames.",
          default: "fast",
          choices: [
            { label: "Fast (lossless stream copy)", value: "fast" },
            { label: "Frame-accurate (re-encode)", value: "accurate" },
          ],
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "trim-video",
      toolId: "media.trim-video",
      engine: "video",
      accept: VIDEO_ACCEPT,
      batchMode: "per-file",
      outputKind: "video",
    },
    summarize(settings) {
      const start = strSetting(settings, "startTime", "00:00");
      const end = strSetting(settings, "endTime", "00:10");
      const mode = strSetting(settings, "mode", "fast") === "accurate" ? "Accurate" : "Fast";
      return `${start}–${end} · ${mode}`;
    },
  }),
  defineNode({
    typeId: "video.compress",
    name: "Compress Video",
    shortName: "Compress Video",
    family: "video-audio",
    group: "Video",
    description: "Shrink video files with quality presets, optional max width, and audio stripping.",
    keywords: ["mp4", "reduce", "shrink", "downscale", "ffmpeg"],
    iconName: "film",
    inputs: [{ id: "in", label: "Video", kind: "video" }],
    outputs: [{ id: "out", label: "Video", kind: "video" }],
    settingsSpec: {
      fields: {
        quality: {
          kind: "select",
          label: "Compression quality",
          help: "Balanced delivers strong savings with crisp playback.",
          default: "balanced",
          choices: [
            { label: "High quality (larger file)", value: "high" },
            { label: "Balanced (Recommended)", value: "balanced" },
            { label: "Small file (maximum savings)", value: "small" },
          ],
        },
        maxWidth: {
          kind: "select",
          label: "Maximum width",
          help: "Downscale wide footage while preserving aspect ratio.",
          default: "original",
          choices: [
            { label: "Keep original width", value: "original" },
            { label: "1920 px (Full HD)", value: "1920" },
            { label: "1280 px (HD 720p)", value: "1280" },
            { label: "854 px (480p)", value: "854" },
            { label: "640 px (Compact)", value: "640" },
          ],
        },
        removeAudio: {
          kind: "toggle",
          label: "Remove audio track",
          help: "Strip sound completely for silent clips or UI recordings.",
          default: false,
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "compress-video",
      toolId: "media.compress-video",
      engine: "video",
      accept: VIDEO_ACCEPT,
      batchMode: "per-file",
      outputKind: "video",
    },
    summarize(settings) {
      const quality = capitalize(strSetting(settings, "quality", "balanced"));
      const maxWidth = strSetting(settings, "maxWidth", "original");
      const widthLabel = maxWidth === "original" ? "Original" : `${maxWidth}px`;
      const muted = boolSetting(settings, "removeAudio", false) ? " · Muted" : "";
      return `${quality} · ${widthLabel}${muted}`;
    },
  }),
  defineNode({
    typeId: "video.extract-audio",
    name: "Extract Audio",
    shortName: "Extract Audio",
    family: "video-audio",
    group: "Audio",
    description: "Pull an MP3, WAV, OGG, or M4A audio track out of a video.",
    keywords: ["mp3", "wav", "sound", "track", "strip"],
    iconName: "music",
    inputs: [{ id: "in", label: "Video", kind: "video" }],
    outputs: [{ id: "out", label: "Audio", kind: "audio" }],
    settingsSpec: {
      fields: {
        format: {
          kind: "select",
          label: "Output format",
          help: "MP3 for universal playback, WAV for uncompressed editing, OGG or M4A.",
          default: "mp3",
          choices: [
            { label: "MP3 (Universal compatibility)", value: "mp3" },
            { label: "WAV (Uncompressed PCM)", value: "wav" },
            { label: "OGG (Vorbis)", value: "ogg" },
            { label: "M4A (AAC)", value: "m4a" },
          ],
        },
        bitrate: {
          kind: "select",
          label: "Audio bitrate",
          help: "Applies to MP3, OGG, and M4A outputs. WAV is uncompressed PCM.",
          default: "192k",
          choices: [
            { label: "128 kbps (Compact)", value: "128k" },
            { label: "192 kbps (Recommended)", value: "192k" },
            { label: "256 kbps (High quality)", value: "256k" },
            { label: "320 kbps (Maximum)", value: "320k" },
          ],
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "extract-audio",
      toolId: "media.extract-audio",
      engine: "audio",
      accept: VIDEO_ACCEPT,
      batchMode: "per-file",
      outputKind: "audio",
    },
    summarize(settings) {
      const format = strSetting(settings, "format", "mp3").toUpperCase();
      if (format === "WAV") return "WAV · PCM";
      return `${format} · ${strSetting(settings, "bitrate", "192k")}`;
    },
  }),
  defineNode({
    typeId: "video.to-gif",
    name: "Video to GIF",
    shortName: "Video → GIF",
    family: "video-audio",
    group: "Video",
    description: "Convert a video clip into a palette-optimized animated GIF.",
    keywords: ["gif", "animation", "loop", "clip"],
    iconName: "clapperboard",
    inputs: [{ id: "in", label: "Video", kind: "video" }],
    outputs: [{ id: "out", label: "GIF", kind: "image" }],
    settingsSpec: {
      fields: {
        startTime: {
          kind: "text",
          label: "Start time",
          help: "Where the GIF starts, in seconds (2.5) or MM:SS (00:05).",
          default: "0",
          placeholder: "0 or 00:05",
          maxLength: 20,
        },
        duration: {
          kind: "number",
          label: "Duration",
          help: "Length of the looping GIF between 1 and 30 seconds.",
          default: 5,
          min: 1,
          max: 30,
          step: 1,
          suffix: "s",
        },
        fps: {
          kind: "select",
          label: "Frame rate",
          help: "Higher frame rates look smoother but increase GIF size.",
          default: "12",
          choices: [
            { label: "10 fps (Smaller file)", value: "10" },
            { label: "12 fps (Balanced)", value: "12" },
            { label: "15 fps (Smooth)", value: "15" },
            { label: "20 fps (Very smooth)", value: "20" },
          ],
        },
        width: {
          kind: "select",
          label: "Output width",
          help: "Height scales automatically to preserve aspect ratio.",
          default: "480",
          choices: [
            { label: "320 px (Compact)", value: "320" },
            { label: "480 px (Standard)", value: "480" },
            { label: "640 px (Wide)", value: "640" },
            { label: "800 px (Large)", value: "800" },
          ],
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "video-to-gif",
      toolId: "media.video-to-gif",
      engine: "video",
      accept: VIDEO_ACCEPT,
      batchMode: "per-file",
      outputKind: "image",
    },
    summarize(settings) {
      return `${numSetting(settings, "duration", 5)}s · ${strSetting(settings, "fps", "12")} fps · ${strSetting(settings, "width", "480")}px`;
    },
  }),
  defineNode({
    typeId: "audio.convert",
    name: "Convert Audio",
    shortName: "Convert Audio",
    family: "video-audio",
    group: "Audio",
    description: "Convert audio between MP3, WAV, OGG, FLAC, and M4A with bitrate & channel controls.",
    keywords: ["mp3", "wav", "ogg", "flac", "m4a", "transcode"],
    iconName: "audio-waveform",
    inputs: [{ id: "in", label: "Audio", kind: "audio" }],
    outputs: [{ id: "out", label: "Audio", kind: "audio" }],
    settingsSpec: {
      fields: {
        format: {
          kind: "select",
          label: "Output format",
          help: "Pick MP3 or M4A for compact sharing, OGG for web, or WAV/FLAC for lossless.",
          default: "mp3",
          choices: [
            { label: "MP3 (Universal compatibility)", value: "mp3" },
            { label: "WAV (Uncompressed PCM)", value: "wav" },
            { label: "OGG (Vorbis)", value: "ogg" },
            { label: "FLAC (Lossless)", value: "flac" },
            { label: "M4A (AAC)", value: "m4a" },
          ],
        },
        bitrate: {
          kind: "select",
          label: "Audio bitrate",
          help: "Applies to MP3, OGG, and M4A outputs. WAV and FLAC are lossless.",
          default: "192k",
          choices: [
            { label: "128 kbps (Compact)", value: "128k" },
            { label: "192 kbps (Recommended)", value: "192k" },
            { label: "256 kbps (High quality)", value: "256k" },
            { label: "320 kbps (Maximum)", value: "320k" },
          ],
        },
        channels: {
          kind: "select",
          label: "Audio channels",
          help: "Keep original layout, downmix to Mono, or output Stereo.",
          default: "original",
          choices: [
            { label: "Keep original channels", value: "original" },
            { label: "Mono (1 channel)", value: "mono" },
            { label: "Stereo (2 channels)", value: "stereo" },
          ],
        },
      },
    },
    binding: {
      kind: "tool-main",
      toolKey: "audio-converter",
      toolId: "media.audio-converter",
      engine: "audio",
      accept: AUDIO_ACCEPT,
      batchMode: "per-file",
      outputKind: "audio",
    },
    summarize(settings) {
      const format = strSetting(settings, "format", "mp3").toUpperCase();
      const channels = strSetting(settings, "channels", "original");
      const chSuffix = channels === "original" ? "" : ` · ${capitalize(channels)}`;
      if (format === "WAV" || format === "FLAC") return `${format} · Lossless${chSuffix}`;
      return `${format} · ${strSetting(settings, "bitrate", "192k")}${chSuffix}`;
    },
  }),
];

// ---------------------------------------------------------------------------
// 5. Data & Text Nodes (auto-generated from OPERATIONS in ./operations.ts)
// ---------------------------------------------------------------------------

const DATA_GROUP_ICONS: Readonly<Record<OperationGroup, string>> = {
  "Encode / Decode": "binary",
  Compression: "package",
  "Structured Data": "braces",
  "Tokens & Web": "globe",
  "Text & Regex": "type",
  "Crypto & Hash": "key-round",
};

function convertParamSpecToField(param: OperationParamSpec): FieldSpec {
  switch (param.kind) {
    case "text":
      return {
        kind: "text",
        label: param.label,
        default: param.default,
        ...(param.placeholder ? { placeholder: param.placeholder } : {}),
      };
    case "select":
      return {
        kind: "select",
        label: param.label,
        default: param.default,
        choices: param.options.map((opt) => ({ label: opt.label, value: opt.value })),
      };
    case "toggle":
      return {
        kind: "toggle",
        label: param.label,
        default: param.default,
      };
    case "number":
      return {
        kind: "number",
        label: param.label,
        default: param.default,
        ...(param.min !== undefined ? { min: param.min } : {}),
        ...(param.max !== undefined ? { max: param.max } : {}),
        ...(param.step !== undefined ? { step: param.step } : {}),
      };
  }
}

function summarizeDataOperation(op: OperationDefinition, settings: Readonly<Record<string, unknown>>): string {
  if (op.params.length === 0) return op.group;

  // Crisp summaries for the most common data operations
  if (op.id === "json-format" || op.id === "json-to-yaml") {
    const indent = strSetting(settings, "indent", "2");
    return indent === "tab" ? "Indent Tab" : `Indent ${indent}`;
  }
  if (op.id === "csv-to-json" || op.id === "json-to-csv") {
    const delim = strSetting(settings, "delimiter", ",");
    const label = delim === "\t" ? "Tab" : delim === ";" ? "Semicolon" : delim === "|" ? "Pipe" : "Comma";
    return `${label} delimited`;
  }
  if (op.id === "json-extract") {
    const path = strSetting(settings, "path", "").trim();
    return path ? `Path: ${path}` : "Root value";
  }

  const parts: string[] = [];
  for (const param of op.params) {
    const raw = settings[param.key] ?? param.default;
    if (param.kind === "select") {
      const value = typeof raw === "string" ? raw : param.default;
      const choice = param.options.find((opt) => opt.value === value);
      parts.push(choice ? choice.label : value);
    } else if (param.kind === "text") {
      const value = typeof raw === "string" ? raw.trim() : "";
      if (value) {
        parts.push(value.length > 16 ? `${value.slice(0, 15)}…` : value);
      }
    } else if (param.kind === "number") {
      const value = typeof raw === "number" && Number.isFinite(raw) ? raw : param.default;
      parts.push(`${param.label} ${value}`);
    } else if (param.kind === "toggle") {
      if (raw === true) parts.push(param.label);
    }
    if (parts.length >= 2) break;
  }

  return parts.length > 0 ? parts.join(" · ") : op.group;
}

const DATA_NODES: readonly WorkflowNodeDefinition[] = OPERATIONS.map((op) => {
  const fields: Record<string, FieldSpec> = {};
  for (const param of op.params) {
    fields[param.key] = convertParamSpecToField(param);
  }
  const settingsSpec: SettingsSpec = { fields };

  return defineNode({
    typeId: `data.${op.id}`,
    name: op.name,
    family: "data",
    group: op.group,
    description: op.description,
    keywords: op.keywords,
    iconName: DATA_GROUP_ICONS[op.group] ?? "code",
    inputs: [{ id: "in", label: "Input", kind: "text" }],
    outputs: [{ id: "out", label: "Output", kind: "text" }],
    settingsSpec,
    binding: { kind: "data-op", opId: op.id },
    summarize: (settings) => summarizeDataOperation(op, settings),
  });
});

// ---------------------------------------------------------------------------
// 6. Output Nodes
// ---------------------------------------------------------------------------

const OUTPUT_NODES: readonly WorkflowNodeDefinition[] = [
  defineNode({
    typeId: "output.preview",
    name: "Output Preview",
    shortName: "Output",
    family: "output",
    group: "Outputs",
    description: "Inspect, copy, or download the final text, image, PDF, video, or audio output.",
    keywords: ["result", "view", "download", "inspect", "sink"],
    iconName: "eye",
    inputs: [{ id: "in", label: "Input", kind: "any", multiple: true }],
    outputs: [],
    settingsSpec: EMPTY_SPEC,
    binding: { kind: "output-preview" },
    summarize: () => "Inspect & download",
  }),
  defineNode({
    typeId: "output.zip",
    name: "Bundle as ZIP",
    shortName: "ZIP",
    family: "output",
    group: "Outputs",
    description: "Collect files from one or more branches into a single downloadable ZIP archive.",
    keywords: ["archive", "zip", "bundle", "package", "export"],
    iconName: "archive",
    inputs: [{ id: "in", label: "Files", kind: "any-file", multiple: true }],
    outputs: [{ id: "out", label: "ZIP archive", kind: "any-file" }],
    settingsSpec: {
      fields: {
        archiveName: {
          kind: "text",
          label: "Archive filename",
          help: "Name of the generated ZIP file (.zip is appended if missing).",
          default: "workflow-output.zip",
          placeholder: "workflow-output.zip",
          maxLength: 120,
        },
      },
    },
    binding: { kind: "output-zip" },
    summarize(settings) {
      return strSetting(settings, "archiveName", "workflow-output.zip").trim() || "workflow-output.zip";
    },
  }),
];

// ---------------------------------------------------------------------------
// Catalog Exports & Lookup Helpers
// ---------------------------------------------------------------------------

export const WORKFLOW_NODE_DEFINITIONS: readonly WorkflowNodeDefinition[] = [
  ...INPUT_NODES,
  ...EXTRA_GENERATOR_INPUT_NODES,
  ...EXTRA_GROUP_A_INPUT_NODES,
  ...IMAGE_NODES,
  ...EXTRA_IMAGE_NODES,
  ...EXTRA_GROUP_A_IMAGE_NODES,
  ...PDF_NODES,
  ...EXTRA_PDF_NODES,
  ...VIDEO_AUDIO_NODES,
  ...FLOW_GLUE_NODES,
  ...DATA_NODES,
  ...EXTRA_CODE_CSV_NODES,
  ...EXTRA_UTILITY_DATA_NODES,
  ...EXTRA_GROUP_A_DATA_NODES,
  ...EXTRA_PAIR_DATA_NODES,
  ...OUTPUT_NODES,
];

const NODE_DEFINITION_MAP: ReadonlyMap<string, WorkflowNodeDefinition> = new Map(
  WORKFLOW_NODE_DEFINITIONS.map((definition) => [definition.typeId, definition]),
);

export function getNodeDefinition(typeId: string): WorkflowNodeDefinition | undefined {
  return NODE_DEFINITION_MAP.get(typeId);
}

export function getCompatibleNextNodes(sourceKind: PortKind): readonly WorkflowNodeDefinition[] {
  return WORKFLOW_NODE_DEFINITIONS.filter((definition) =>
    definition.inputs.some((port) => arePortsCompatible(sourceKind, port.kind)),
  );
}

export function createWorkflowNode(
  typeId: string,
  position: WorkflowNodePosition,
  settingsOverride?: Record<string, unknown>,
  options?: { id?: string; label?: string; disabled?: boolean },
): WorkflowNodeRecord {
  const definition = getNodeDefinition(typeId);
  const settings: Record<string, unknown> = {
    ...(definition?.defaultSettings ?? {}),
    ...(settingsOverride ?? {}),
  };

  return {
    id: options?.id ?? nextWorkflowNodeId(typeId.replace(/\./g, "-")),
    typeId,
    ...(options?.label ? { label: options.label } : {}),
    position: { x: position.x, y: position.y },
    settings,
    ...(options?.disabled ? { disabled: true } : {}),
  };
}

export function summarizeNode(node: WorkflowNodeRecord): string {
  const definition = getNodeDefinition(node.typeId);
  if (!definition) return node.typeId;
  const merged = { ...definition.defaultSettings, ...node.settings };
  return definition.summarize ? definition.summarize(merged) : definition.group;
}
