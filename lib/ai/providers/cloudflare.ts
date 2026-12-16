import "server-only";
import { createOpenAI } from "@ai-sdk/openai";
import { generateText } from "ai";
import { z } from "zod";
import { AIError } from "../errors.ts";
import type { AICapabilities, AIProvider, AIRequest, AIResult, AIStreamEvent } from "../types.ts";
import { resultFromSteps, sdkOptions, streamEvents } from "./sdk.ts";

const chunk = z.object({ id: z.string(), model: z.string() });
const ACCOUNT_ID = /^[a-zA-Z0-9]+$/;

export function cloudflareAIBaseUrl(accountId: string): string {
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1`;
}

/**
 * Cloudflare Workers AI via its OpenAI-compatible Chat Completions endpoint.
 * Supports text, streaming, tools, and JSON Schema structured outputs; no hosted
 * web search or Files API.
 */
export class CloudflareProvider implements AIProvider {
  readonly model: string;
  private readonly apiKey: string | undefined;
  private readonly accountId: string | undefined;

  constructor(model = process.env.CLOUDFLARE_AI_MODEL ?? "", apiKey?: string, accountId?: string) {
    this.model = model;
    this.apiKey = (apiKey ?? process.env.CLOUDFLARE_AI_API_TOKEN)?.trim() || undefined;
    const resolvedAccountId = (
      accountId ??
      process.env.CLOUDFLARE_AI_ACCOUNT_ID ??
      process.env.CLOUDFLARE_ACCOUNT_ID
    )?.trim();
    this.accountId = resolvedAccountId && ACCOUNT_ID.test(resolvedAccountId) ? resolvedAccountId : undefined;
  }

  getCapabilities(): AICapabilities {
    return {
      provider: "cloudflare",
      model: this.model,
      configured: Boolean(this.accountId && this.apiKey && this.model),
      images: false,
      structuredOutput: true,
      webSearch: false,
      urlRetrieval: false,
      tools: true,
      imageGeneration: false,
    };
  }

  private sdkOptions(request: AIRequest) {
    if (!this.accountId || !this.apiKey) throw new AIError("CONFIGURATION", "The AI provider is not configured.", 503);
    const provider = createOpenAI({
      apiKey: this.apiKey,
      baseURL: cloudflareAIBaseUrl(this.accountId),
      name: "cloudflare",
    });
    return sdkOptions(request, {
      name: "cloudflare",
      model: provider.chat(request.model ?? this.model),
      webSearch: () => {
        throw new AIError("CAPABILITY", "This AI provider does not support web search.", 400);
      },
      providerOptions: {},
    });
  }

  async generate(request: AIRequest): Promise<AIResult> {
    const generated = await generateText(this.sdkOptions(request));
    return resultFromSteps("cloudflare", generated.steps, generated.usage, request, []);
  }

  stream(request: AIRequest): AsyncIterable<AIStreamEvent> {
    return streamEvents(request, (next) => this.sdkOptions(next), {
      handle(part) {
        if (part.type !== "raw") return null;
        const first = chunk.safeParse(part.rawValue);
        return first.success
          ? { id: first.data.id, provider: "cloudflare", model: first.data.model, status: "running" }
          : null;
      },
      result: (steps, usage) => resultFromSteps("cloudflare", steps, usage, request, []),
    });
  }

  /** Chat Completions stores nothing, so there is nothing to delete. */
  async deleteResponse() {}

  async uploadFile(): Promise<never> {
    throw new AIError("CAPABILITY", "The selected AI model does not support images.", 400);
  }

  async deleteFile() {}
}
