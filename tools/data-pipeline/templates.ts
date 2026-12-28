import { gzipSync } from "fflate";

import { bytesToBase64 } from "../../lib/devtools/shared/encoding.ts";
import { createWorkflowNode } from "./nodeCatalog.ts";
import { autoLayoutWorkflow, type WorkflowEdgeRecord, type WorkflowGraph } from "../../lib/workflow/workflowTypes.ts";

export type WorkflowTemplate = {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly family: "data" | "image" | "pdf" | "video" | "mixed";
  readonly sampleText?: string;
  readonly graph: WorkflowGraph;
};

export const DEFAULT_WORKFLOW_TEMPLATE_ID = "csv-fanout";

const CSV_FANOUT_SAMPLE = [
  "service,region,replicas,port,tier",
  "api-gateway,us-east-1,4,8080,edge",
  "worker-billing,us-east-1,2,9000,core",
  "search-indexer,eu-west-1,3,9200,core",
  "media-transcoder,us-west-2,2,8443,batch",
].join("\n");

function buildGzipWebhookSample(): string {
  const payload = JSON.stringify({
    eventId: "evt_01JFK7Q8W9R2M",
    type: "invoice.paid",
    deliveredAt: "2026-12-14T16:45:00Z",
    data: {
      invoiceId: "inv_90482",
      customer: "acme-corp",
      amountCents: 49000,
      currency: "USD",
      items: [
        { sku: "pro-seat", quantity: 10 },
        { sku: "audit-addon", quantity: 1 },
      ],
    },
  });
  const compressed = gzipSync(new TextEncoder().encode(payload), { level: 6 });
  return encodeURIComponent(bytesToBase64(compressed));
}

const WEBHOOK_DECODE_SAMPLE = buildGzipWebhookSample();

function edge(source: string, target: string, sourceHandle = "out", targetHandle = "in"): WorkflowEdgeRecord {
  return {
    id: `e-${source}-${target}`,
    source,
    sourceHandle,
    target,
    targetHandle,
  };
}

function layoutTemplate(nodes: WorkflowGraph["nodes"], edges: WorkflowGraph["edges"]): WorkflowGraph {
  return autoLayoutWorkflow({ version: 2, nodes, edges });
}

export const WORKFLOW_TEMPLATES: readonly WorkflowTemplate[] = [
  {
    id: "csv-fanout",
    name: "CSV → JSON + YAML",
    description: "Parse a CSV inventory once and branch into formatted JSON and YAML outputs in parallel.",
    family: "data",
    sampleText: CSV_FANOUT_SAMPLE,
    graph: layoutTemplate(
      [
        createWorkflowNode(
          "input.text",
          { x: 0, y: 180 },
          { text: CSV_FANOUT_SAMPLE },
          { id: "csv-in", label: "CSV Input" },
        ),
        createWorkflowNode("data.csv-to-json", { x: 300, y: 180 }, { delimiter: "," }, { id: "csv-to-json" }),
        createWorkflowNode("data.json-format", { x: 600, y: 100 }, { indent: "2" }, { id: "csv-json-fmt" }),
        createWorkflowNode("output.preview", { x: 900, y: 100 }, {}, { id: "csv-out-json", label: "JSON Output" }),
        createWorkflowNode("data.json-to-yaml", { x: 600, y: 260 }, { indent: "2" }, { id: "csv-yaml-conv" }),
        createWorkflowNode("output.preview", { x: 900, y: 260 }, {}, { id: "csv-out-yaml", label: "YAML Output" }),
      ],
      [
        edge("csv-in", "csv-to-json"),
        edge("csv-to-json", "csv-json-fmt"),
        edge("csv-json-fmt", "csv-out-json"),
        edge("csv-to-json", "csv-yaml-conv"),
        edge("csv-yaml-conv", "csv-out-yaml"),
      ],
    ),
  },
  {
    id: "webhook-decode",
    name: "Webhook Gzip Decoder",
    description: "Unwrap a URL-encoded, Base64-wrapped Gzip webhook payload back into readable, pretty-printed JSON.",
    family: "data",
    sampleText: WEBHOOK_DECODE_SAMPLE,
    graph: layoutTemplate(
      [
        createWorkflowNode(
          "input.text",
          { x: 0, y: 180 },
          { text: WEBHOOK_DECODE_SAMPLE },
          { id: "wh-in", label: "Webhook Payload" },
        ),
        createWorkflowNode("data.url-decode", { x: 300, y: 180 }, { plusAsSpace: false }, { id: "wh-url" }),
        createWorkflowNode(
          "data.base64-decode",
          { x: 600, y: 180 },
          { outputAs: "bytes", stripDataUri: true },
          { id: "wh-b64" },
        ),
        createWorkflowNode("data.gunzip", { x: 900, y: 180 }, { outputAs: "bytes" }, { id: "wh-gunzip" }),
        createWorkflowNode("data.utf8-decode", { x: 1200, y: 180 }, { fatal: true }, { id: "wh-utf8" }),
        createWorkflowNode("data.json-format", { x: 1500, y: 180 }, { indent: "2" }, { id: "wh-json" }),
        createWorkflowNode("output.preview", { x: 1800, y: 180 }, {}, { id: "wh-out", label: "Decoded JSON" }),
      ],
      [
        edge("wh-in", "wh-url"),
        edge("wh-url", "wh-b64"),
        edge("wh-b64", "wh-gunzip"),
        edge("wh-gunzip", "wh-utf8"),
        edge("wh-utf8", "wh-json"),
        edge("wh-json", "wh-out"),
      ],
    ),
  },
  {
    id: "image-asset-kit",
    name: "Image Asset Kit → ZIP",
    description:
      "Strip EXIF metadata, then generate both 1920px WebP hero images and 800px AVIF cards bundled into one ZIP.",
    family: "image",
    graph: layoutTemplate(
      [
        createWorkflowNode(
          "input.files",
          { x: 0, y: 180 },
          { acceptKind: "image" },
          { id: "img-in", label: "Source Images" },
        ),
        createWorkflowNode("image.strip-metadata", { x: 300, y: 180 }, {}, { id: "img-strip" }),
        createWorkflowNode(
          "image.resize",
          { x: 600, y: 100 },
          {
            resizeUnit: "pixels",
            width: 1920,
            height: 1080,
            lockAspectRatio: true,
            noUpscale: true,
            fit: "contain",
            outputFormat: "webp",
            quality: 80,
          },
          { id: "img-hero-webp", label: "Hero 1920px WebP" },
        ),
        createWorkflowNode(
          "image.resize",
          { x: 600, y: 260 },
          {
            resizeUnit: "pixels",
            width: 800,
            height: 800,
            lockAspectRatio: true,
            noUpscale: true,
            fit: "contain",
            outputFormat: "original",
            quality: 85,
          },
          { id: "img-card-resize", label: "Card 800px" },
        ),
        createWorkflowNode(
          "image.convert",
          { x: 900, y: 260 },
          { targetFormat: "avif", quality: 75, speed: 6 },
          { id: "img-card-avif", label: "Convert to AVIF" },
        ),
        createWorkflowNode("output.zip", { x: 1200, y: 180 }, { archiveName: "web-assets.zip" }, { id: "img-zip" }),
      ],
      [
        edge("img-in", "img-strip"),
        edge("img-strip", "img-hero-webp"),
        edge("img-strip", "img-card-resize"),
        edge("img-card-resize", "img-card-avif"),
        edge("img-hero-webp", "img-zip"),
        edge("img-card-avif", "img-zip"),
      ],
    ),
  },
  {
    id: "pdf-client-delivery",
    name: "PDF Client Delivery",
    description:
      "Merge PDFs in order, add page numbers, stamp a CONFIDENTIAL watermark, and compress for client delivery.",
    family: "pdf",
    graph: layoutTemplate(
      [
        createWorkflowNode(
          "input.files",
          { x: 0, y: 180 },
          { acceptKind: "pdf" },
          { id: "pdf-in", label: "Client PDFs" },
        ),
        createWorkflowNode("pdf.merge", { x: 300, y: 180 }, {}, { id: "pdf-merge" }),
        createWorkflowNode(
          "pdf.page-numbers",
          { x: 600, y: 180 },
          { format: "number-of-total", start: 1, fontSize: 11, textColor: "#1a1a1a", position: "bottom-center" },
          { id: "pdf-nums" },
        ),
        createWorkflowNode(
          "pdf.watermark",
          { x: 900, y: 180 },
          {
            watermarkKind: "text",
            watermarkText: "CONFIDENTIAL",
            pages: "all",
            opacity: 20,
            watermarkSize: 48,
            watermarkRotation: -30,
            position: "middle-center",
          },
          { id: "pdf-wm" },
        ),
        createWorkflowNode(
          "pdf.compress",
          { x: 1200, y: 180 },
          { mode: "preserve", removeMetadata: true },
          { id: "pdf-compress" },
        ),
        createWorkflowNode("output.preview", { x: 1500, y: 180 }, {}, { id: "pdf-out", label: "Delivery PDF" }),
      ],
      [
        edge("pdf-in", "pdf-merge"),
        edge("pdf-merge", "pdf-nums"),
        edge("pdf-nums", "pdf-wm"),
        edge("pdf-wm", "pdf-compress"),
        edge("pdf-compress", "pdf-out"),
      ],
    ),
  },
  {
    id: "visa-mortgage-pdf",
    name: "Visa & Mortgage PDF (< 2 MB)",
    description:
      "Strip EXIF and downscale ID photos to PDF, merge with bank/tax PDFs, number pages, and compress under 2 MB.",
    family: "pdf",
    graph: layoutTemplate(
      [
        createWorkflowNode(
          "input.files",
          { x: 64, y: 136 },
          { acceptKind: "image" },
          { id: "photos-in", label: "ID & Document Photos" },
        ),
        createWorkflowNode("image.strip-metadata", { x: 380, y: 136 }, {}, { id: "strip-exif" }),
        createWorkflowNode(
          "image.resize",
          { x: 696, y: 136 },
          {
            resizeUnit: "pixels",
            width: 1400,
            height: 1980,
            percentage: 50,
            lockAspectRatio: true,
            noUpscale: true,
            fit: "contain",
            outputFormat: "jpeg",
            quality: 75,
          },
          { id: "resize-scans", label: "Downscale Scans" },
        ),
        createWorkflowNode(
          "image.to-pdf",
          { x: 1012, y: 200 },
          {
            page: "a4",
            orientation: "auto",
            margin: "small",
            fit: "contain",
            quality: "small",
            background: "#ffffff",
            filename: "scanned-docs.pdf",
          },
          { id: "photos-to-pdf" },
        ),
        createWorkflowNode(
          "input.files",
          { x: 64, y: 264 },
          { acceptKind: "pdf" },
          { id: "pdfs-in", label: "Bank & Tax PDFs" },
        ),
        createWorkflowNode(
          "pdf.unlock",
          { x: 380, y: 264 },
          { password: "" },
          { id: "unlock-bank", label: "Unlock Statement", disabled: true },
        ),
        createWorkflowNode("pdf.merge", { x: 1328, y: 200 }, {}, { id: "merge-packet", label: "Merge Packet" }),
        createWorkflowNode(
          "pdf.page-numbers",
          { x: 1644, y: 200 },
          {
            format: "number-of-total",
            start: 1,
            fontSize: 10,
            textColor: "#1a1a1a",
            position: "bottom-center",
          },
          { id: "page-nums" },
        ),
        createWorkflowNode(
          "pdf.compress",
          { x: 1960, y: 200 },
          {
            mode: "preserve",
            removeMetadata: true,
            strongPreset: "balanced",
            color: "original",
          },
          { id: "compress-2mb", label: "Compress Under 2 MB" },
        ),
        createWorkflowNode(
          "output.preview",
          { x: 2276, y: 200 },
          {},
          { id: "final-packet", label: "Portal-Ready PDF" },
        ),
      ],
      [
        edge("photos-in", "strip-exif"),
        edge("strip-exif", "resize-scans"),
        edge("resize-scans", "photos-to-pdf"),
        edge("photos-to-pdf", "merge-packet"),
        edge("pdfs-in", "unlock-bank"),
        edge("unlock-bank", "merge-packet"),
        edge("merge-packet", "page-nums"),
        edge("page-nums", "compress-2mb"),
        edge("compress-2mb", "final-packet"),
      ],
    ),
  },
  {
    id: "video-repurpose",
    name: "Video → MP4 + MP3 + GIF",
    description:
      "Trim a 10-second highlight clip, then simultaneously compress MP4, extract MP3 audio, and render a looping GIF into one ZIP.",
    family: "video",
    graph: layoutTemplate(
      [
        createWorkflowNode(
          "input.files",
          { x: 0, y: 200 },
          { acceptKind: "video" },
          { id: "vid-in", label: "Source Video" },
        ),
        createWorkflowNode(
          "video.trim",
          { x: 300, y: 200 },
          { startTime: "00:00", endTime: "00:10", mode: "fast" },
          { id: "vid-trim" },
        ),
        createWorkflowNode(
          "video.compress",
          { x: 600, y: 80 },
          { quality: "balanced", maxWidth: "1280", removeAudio: false },
          { id: "vid-compress", label: "Compressed MP4" },
        ),
        createWorkflowNode(
          "video.extract-audio",
          { x: 600, y: 200 },
          { format: "mp3", bitrate: "192k" },
          { id: "vid-audio", label: "MP3 Audio" },
        ),
        createWorkflowNode(
          "video.to-gif",
          { x: 600, y: 320 },
          { startTime: "0", duration: 5, fps: "12", width: "480" },
          { id: "vid-gif", label: "Preview GIF" },
        ),
        createWorkflowNode("output.zip", { x: 900, y: 200 }, { archiveName: "video-kit.zip" }, { id: "vid-zip" }),
      ],
      [
        edge("vid-in", "vid-trim"),
        edge("vid-trim", "vid-compress"),
        edge("vid-trim", "vid-audio"),
        edge("vid-trim", "vid-gif"),
        edge("vid-compress", "vid-zip"),
        edge("vid-audio", "vid-zip"),
        edge("vid-gif", "vid-zip"),
      ],
    ),
  },
  {
    id: "pdf-ocr-clean",
    name: "PDF OCR → Clean Text",
    description:
      "Recognize text from a scanned PDF locally, trim whitespace, remove blank & duplicate lines, and preview clean text.",
    family: "mixed",
    graph: layoutTemplate(
      [
        createWorkflowNode(
          "input.files",
          { x: 0, y: 180 },
          { acceptKind: "pdf" },
          { id: "ocr-in", label: "Scanned PDF" },
        ),
        createWorkflowNode(
          "pdf.ocr",
          { x: 300, y: 180 },
          { language: "eng", outputFormat: "text", maxPages: 10 },
          { id: "ocr-run" },
        ),
        createWorkflowNode("data.trim-lines", { x: 600, y: 180 }, { dropEmpty: true }, { id: "ocr-trim" }),
        createWorkflowNode(
          "data.dedupe-lines",
          { x: 900, y: 180 },
          { caseSensitive: true, ignoreEmpty: true },
          { id: "ocr-dedupe" },
        ),
        createWorkflowNode("output.preview", { x: 1200, y: 180 }, {}, { id: "ocr-out", label: "Clean Text" }),
      ],
      [
        edge("ocr-in", "ocr-run"),
        edge("ocr-run", "ocr-trim"),
        edge("ocr-trim", "ocr-dedupe"),
        edge("ocr-dedupe", "ocr-out"),
      ],
    ),
  },
];
