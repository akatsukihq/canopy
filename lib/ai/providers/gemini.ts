import "server-only";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { generateImage, generateText, uploadFile, type StepResult, type ToolSet } from "ai";
import { z } from "zod";
import config from "@/lib/config/config.ts";
import { traceObservation } from "../../observability/langfuse.ts";
import { AIError } from "../errors.ts";
import type {
  AICapabilities,
  AIFileInput,
  AIImageInput,
  AIProvider,
  AIRequest,
  AIResult,
  AIStreamEvent,
} from "../types.ts";
import { resultFromSteps, sdkOptions, streamEvents, type SearchEvidence } from "./sdk.ts";

const API_URL = "https://generativelanguage.googleapis.com/v1beta";
const FILE_URI_PREFIX = `${API_URL}/`;
const FILE_ID_PATTERN = /^files\/[A-Za-z0-9_-]+$/;
const SUPPORTED_ASPECT_RATIOS = [
  ["1:1", 1],
  ["2:3", 2 / 3],
  ["3:2", 3 / 2],
  ["3:4", 3 / 4],
  ["4:3", 4 / 3],
  ["4:5", 4 / 5],
  ["5:4", 5 / 4],
  ["9:16", 9 / 16],
  ["16:9", 16 / 9],
  ["21:9", 21 / 9],
] as const;

type AspectRatio = (typeof SUPPORTED_ASPECT_RATIOS)[number][0];

const streamChunk = z.object({
  responseId: z.string().min(1),
  modelVersion: z.string().min(1).optional(),
});

const groundingMetadata = z.object({
  webSearchQueries: z.array(z.string()).nullish(),
  groundingChunks: z.array(z.unknown()).nullish(),
});

function geminiFileId(id: string) {
  if (!FILE_ID_PATTERN.test(id)) throw new AIError("VALIDATION", "Invalid AI file reference.", 400);
  return id;
}

function geminiFileIdFromUri(uri: string) {
  if (!uri.startsWith(FILE_URI_PREFIX)) return null;
  const id = uri.slice(FILE_URI_PREFIX.length);
  return FILE_ID_PATTERN.test(id) ? id : null;
}

function geminiFileUri(id: string) {
  return `${FILE_URI_PREFIX}${geminiFileId(id)}`;
}

/** Maps a WxH size string (such as `1536x1024`) to the closest Gemini image aspect ratio. */
export function sizeToAspectRatio(size: `${number}x${number}`): AspectRatio {
  const [width, height] = size.split("x").map(Number);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return "1:1";
  const target = width / height;
  let best: AspectRatio = "1:1";
  let bestDiff = Number.POSITIVE_INFINITY;
  for (const [label, ratio] of SUPPORTED_ASPECT_RATIOS) {
    const diff = Math.abs(ratio - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = label;
    }
  }
  return best;
}

// Gemini reports Google Search execution via candidate groundingMetadata; URL citations are already in step.sources.
function searchEvidence(steps: StepResult<ToolSet>[]): SearchEvidence[] {
  return steps.flatMap((step) => {
    const google = step.providerMetadata?.google as { groundingMetadata?: unknown } | undefined;
    const parsed = groundingMetadata.safeParse(google?.groundingMetadata);
    if (!parsed.success) return [];
    const searched = Boolean(parsed.data.webSearchQueries?.length || parsed.data.groundingChunks?.length);
    return searched ? [{ completed: true, sources: [] }] : [];
  });
}

export class GeminiProvider implements AIProvider {
  readonly model: string;
  private readonly apiKey: string | undefined;
  private readonly imageModel: string;

  /** `model` and `apiKey` are the effective runtime settings; env applies when the caller has none. */
  constructor(
    model = config.ai.gemini.model,
    apiKey = config.ai.gemini.apiKey,
    imageModel = config.ai.gemini.imageModel,
  ) {
    this.model = model;
    this.apiKey = apiKey || undefined;
    this.imageModel = imageModel;
  }

  private key() {
    if (!this.apiKey) throw new AIError("CONFIGURATION", "The AI provider is not configured.", 503);
    return this.apiKey;
  }

  private provider() {
    return createGoogleGenerativeAI({ apiKey: this.key() });
  }

  getCapabilities(): AICapabilities {
    return {
      provider: "gemini",
      model: this.model,
      configured: Boolean(this.apiKey),
      images: true,
      structuredOutput: true,
      webSearch: true,
      // ponytail: URL context tool not wired; add provider.tools.urlContext({}) when a caller needs URL retrieval.
      urlRetrieval: false,
      tools: true,
      imageGeneration: true,
    };
  }

  private sdkOptions(request: AIRequest) {
    const provider = this.provider();
    return sdkOptions(request, {
      name: "gemini",
      model: provider(request.model ?? this.model),
      webSearch: () => provider.tools.googleSearch({}),
      fileReference: (id) => ({ google: geminiFileUri(id) }),
      providerOptions:
        request.effort === "max"
          ? { google: { thinkingConfig: { thinkingLevel: "high", includeThoughts: true } } }
          : request.effort
            ? { google: { thinkingConfig: { includeThoughts: true } } }
            : {},
    });
  }

  async generate(request: AIRequest): Promise<AIResult> {
    const generated = await generateText(this.sdkOptions(request));
    return resultFromSteps("gemini", generated.steps, generated.usage, request, searchEvidence(generated.steps));
  }

  stream(request: AIRequest): AsyncIterable<AIStreamEvent> {
    const fallbackModel = request.model ?? this.model;
    return streamEvents(request, (next) => this.sdkOptions(next), {
      handle(part) {
        if (part.type !== "raw") return null;
        const parsed = streamChunk.safeParse(part.rawValue);
        return parsed.success
          ? {
              id: parsed.data.responseId,
              provider: "gemini",
              model: parsed.data.modelVersion ?? fallbackModel,
              status: "running",
            }
          : null;
      },
      result: (steps, usage) => resultFromSteps("gemini", steps, usage, request, searchEvidence(steps)),
    });
  }

  /** Gemini generateContent does not persist responses, so there is nothing to delete. */
  async deleteResponse() {}

  async uploadFile(input: AIFileInput) {
    if (!input.filename.trim() || !input.mimeType.trim() || !input.data.byteLength)
      throw new AIError("VALIDATION", "Provide a nonempty file with its name and type.", 400);
    const file = await uploadFile({
      api: this.provider().files(),
      data: input.data,
      mediaType: input.mimeType,
      providerOptions: { google: { displayName: input.filename } },
    });
    const metadataName = (file.providerMetadata?.google as { name?: unknown } | undefined)?.name;
    const reference = file.providerReference.google;
    const id =
      typeof metadataName === "string" && FILE_ID_PATTERN.test(metadataName)
        ? metadataName
        : typeof reference === "string"
          ? geminiFileIdFromUri(reference)
          : null;
    if (!id) throw new AIError("INVALID_OUTPUT", "The AI provider did not return a valid file reference.");
    return { id, provider: "gemini", filename: input.filename, sizeBytes: input.data.byteLength };
  }

  async deleteFile(id: string) {
    const response = await fetch(geminiFileUri(id), {
      method: "DELETE",
      headers: { "x-goog-api-key": this.key() },
      signal: AbortSignal.timeout(20_000),
    });
    // normalizeAIError maps the status; the body is never surfaced.
    if (!response.ok && response.status !== 404) throw { status: response.status };
  }

  async generateImage(input: AIImageInput) {
    const aspectRatio = sizeToAspectRatio(input.size);
    return traceObservation(
      `Generate image (${this.imageModel})`,
      {
        asType: "generation",
        model: this.imageModel,
        modelParameters: { size: input.size, aspectRatio, imageSize: "1K" },
        input: { prompt: input.prompt, size: input.size },
        metadata: { provider: "gemini" },
      },
      async (obs) => {
        const { image } = await generateImage({
          model: this.provider().image(this.imageModel),
          prompt: input.prompt,
          aspectRatio,
          abortSignal: input.signal,
          maxRetries: 1,
          // 1K keeps generated images crisp and well under the 5 MiB blog image limit.
          providerOptions: { google: { imageConfig: { imageSize: "1K" } } },
        });
        const mimeType = image.mediaType || "image/png";
        obs.update({ output: { mimeType, bytes: image.uint8Array.byteLength } });
        return { data: image.uint8Array, mimeType };
      },
    );
  }
}
