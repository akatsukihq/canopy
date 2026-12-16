import "server-only";
import { z } from "zod";
import { AIError } from "./errors.ts";
import { AI_EFFORTS, type AIEffort } from "./types.ts";

export const AI_PROVIDERS = ["openai", "anthropic", "gemini", "cloudflare", "compatible"] as const;
export type AIProviderName = (typeof AI_PROVIDERS)[number];

const TIMEOUT_MS = 10_000;
const MAX_PAGES = 20;
const OPENAI_CHAT = /^(gpt-|o1|o3|o4|chatgpt-)/;
const OPENAI_EXCLUDED = /audio|realtime|transcribe|tts|image|embedding|moderation|search/;
const GEMINI_CHAT = /^gemini-/;
const GEMINI_EXCLUDED =
  /(?:^|-)(?:image|tts|audio|live|transcribe|translate|embedding|robotics|computer-use|nano-banana|decision)(?:-|$)/;
const page = z.object({
  data: z.array(z.object({ id: z.string(), display_name: z.string().optional() })),
  has_more: z.boolean().optional(),
  last_id: z.string().nullish(),
});
const geminiPage = z.object({
  models: z
    .array(
      z.object({
        name: z.string(),
        displayName: z.string().optional(),
        supportedGenerationMethods: z.array(z.string()).optional(),
      }),
    )
    .optional(),
  nextPageToken: z.string().nullish(),
});
const cloudflarePage = z.object({
  result: z.array(z.object({ name: z.string() })).optional(),
  result_info: z
    .object({
      page: z.number().optional(),
      per_page: z.number().optional(),
      total_count: z.number().optional(),
      total_pages: z.number().optional(),
    })
    .optional(),
});

async function fetchJson<T>(url: string, headers: Record<string, string>, signal: AbortSignal, schema: z.ZodType<T>) {
  let response: Response;
  try {
    response = await fetch(url, { headers, signal });
  } catch (error) {
    if (signal.aborted && !(signal.reason instanceof DOMException && signal.reason.name === "TimeoutError"))
      throw new AIError("CANCELLED", "The model list request was cancelled.", 409);
    throw new AIError("PROVIDER", "The AI provider could not be reached. Try again.", 502, true, { cause: error });
  }
  if (response.status === 401 || response.status === 403)
    throw new AIError("CONFIGURATION", "The API key was rejected.", 400);
  if (response.status === 429)
    throw new AIError("RATE_LIMIT", "The AI provider is busy. Try again shortly.", 429, true);
  if (!response.ok) throw new AIError("PROVIDER", "The AI provider could not list models. Try again.", 502, true);
  const parsed = schema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new AIError("INVALID_OUTPUT", "The AI provider returned an invalid model list.");
  return parsed.data;
}

function fetchPage(url: string, headers: Record<string, string>, signal: AbortSignal) {
  return fetchJson(url, headers, signal, page);
}

export type ListedModel = { id: string; name?: string };

/**
 * Lists the chat-capable model ids the key can use, sorted and deduplicated.
 * `baseUrl` is required for `compatible`, whose key is optional.
 */
export async function listModels(
  provider: AIProviderName,
  apiKey: string,
  signal?: AbortSignal,
  baseUrl?: string,
  accountId?: string,
): Promise<string[]> {
  return (await listModelEntries(provider, apiKey, signal, baseUrl, accountId)).map((model) => model.id);
}

/** Like listModels, with the provider's display name when it gives one (Anthropic does). */
export async function listModelEntries(
  provider: AIProviderName,
  apiKey: string,
  signal?: AbortSignal,
  baseUrl?: string,
  accountId?: string,
): Promise<ListedModel[]> {
  if (!AI_PROVIDERS.includes(provider)) throw new AIError("CAPABILITY", "This AI provider is not supported.", 400);
  if (provider !== "compatible" && !apiKey.trim()) throw new AIError("VALIDATION", "Provide an API key.", 400);
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const ids: ListedModel[] = [];
  const entry = (model: { id: string; display_name?: string }): ListedModel =>
    model.display_name ? { id: model.id, name: model.display_name } : { id: model.id };
  if (provider === "compatible") {
    if (!baseUrl?.trim()) throw new AIError("VALIDATION", "Provide the endpoint base URL.", 400);
    // Endpoints differ in what they list; offer everything they return.
    const body = await fetchPage(
      `${baseUrl.trim().replace(/\/+$/, "")}/models`,
      apiKey.trim() ? { authorization: `Bearer ${apiKey.trim()}` } : {},
      combined,
    );
    ids.push(...body.data.map(entry));
  } else if (provider === "cloudflare") {
    const cleanAccountId = accountId?.trim() ?? "";
    if (!cleanAccountId || !/^[a-zA-Z0-9]+$/.test(cleanAccountId))
      throw new AIError("VALIDATION", "Provide a valid Cloudflare Account ID.", 400);
    const perPage = 100;
    for (let pageNumber = 1; pageNumber <= MAX_PAGES; pageNumber += 1) {
      const query = new URLSearchParams({
        task: "Text Generation",
        per_page: String(perPage),
        page: String(pageNumber),
      });
      const body = await fetchJson(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cleanAccountId)}/ai/models/search?${query}`,
        { authorization: `Bearer ${apiKey.trim()}` },
        combined,
        cloudflarePage,
      );
      const items = body.result ?? [];
      for (const model of items) ids.push({ id: model.name });
      const info = body.result_info;
      const doneByTotalPages = typeof info?.total_pages === "number" && pageNumber >= info.total_pages;
      const doneByCount = typeof info?.total_count === "number" && pageNumber * perPage >= info.total_count;
      if (items.length < perPage || doneByTotalPages || doneByCount) break;
    }
  } else if (provider === "openai") {
    const body = await fetchPage("https://api.openai.com/v1/models", { authorization: `Bearer ${apiKey}` }, combined);
    ids.push(...body.data.filter(({ id }) => OPENAI_CHAT.test(id) && !OPENAI_EXCLUDED.test(id)).map(entry));
  } else if (provider === "gemini") {
    let pageToken: string | null | undefined;
    for (let count = 0; count < MAX_PAGES; count += 1) {
      const query = new URLSearchParams({ pageSize: "1000", ...(pageToken ? { pageToken } : {}) });
      const body = await fetchJson(
        `https://generativelanguage.googleapis.com/v1beta/models?${query}`,
        { "x-goog-api-key": apiKey },
        combined,
        geminiPage,
      );
      for (const model of body.models ?? []) {
        if (model.supportedGenerationMethods && !model.supportedGenerationMethods.includes("generateContent")) continue;
        const id = model.name.replace(/^models\//, "");
        if (!GEMINI_CHAT.test(id) || GEMINI_EXCLUDED.test(id)) continue;
        ids.push(model.displayName ? { id, name: model.displayName } : { id });
      }
      pageToken = body.nextPageToken;
      if (!pageToken) break;
    }
  } else {
    let after: string | null | undefined;
    for (let count = 0; count < MAX_PAGES; count += 1) {
      const query = new URLSearchParams({ limit: "1000", ...(after ? { after_id: after } : {}) });
      const body = await fetchPage(
        `https://api.anthropic.com/v1/models?${query}`,
        { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        combined,
      );
      ids.push(...body.data.map(entry));
      after = body.last_id;
      if (!body.has_more || !after) break;
    }
  }
  const unique = new Map(ids.map((model) => [model.id, model]));
  return [...unique.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Reasoning efforts a chat model accepts, lowest first; empty when it takes none.
 * Compatible endpoints are not assumed to, since many reject the field.
 * ponytail: id patterns; move to provider model metadata if the APIs expose it.
 */
export function effortLevels(provider: string, model: string): AIEffort[] {
  if (provider === "anthropic") {
    if (!/^claude-/.test(model) || /^claude-3-(?:haiku|opus|sonnet|5)/.test(model)) return [];
    return /haiku/.test(model) ? ["low", "medium", "high"] : [...AI_EFFORTS];
  }
  if (provider === "openai" && /^(?:o\d|gpt-(?:[5-9]|\d{2}))/.test(model) && !/chat-latest/.test(model))
    return ["low", "medium", "high"];
  if (provider === "gemini" && GEMINI_CHAT.test(model) && !GEMINI_EXCLUDED.test(model)) {
    if (/^gemini-2\.5-flash-lite(?:$|-)/.test(model)) return [];
    if (/^gemini-4-(?:hydrogen|neon)(?:$|-)/.test(model)) return ["low", "medium", "high", "xhigh"];
    if (/^gemini-(?:2\.5|[3-9]|\d{2})(?:[.-]|$)/.test(model)) return ["low", "medium", "high"];
  }
  return [];
}

const VERSIONS_PER_FAMILY = 3;
const SNAPSHOT = /-(?:\d{8}|\d{4}-\d{2}-\d{2})$|latest|preview/;
/** Family and numeric version of a current-generation id; null for legacy or unknown ids. */
function family(provider: string, id: string): { name: string; version: number } | null {
  if (provider === "anthropic") {
    const match = /^claude-([a-z]+)-(\d+)(?:-(\d))?$/.exec(id);
    return match ? { name: match[1], version: Number(match[2]) + Number(match[3] ?? 0) / 10 } : null;
  }
  if (provider === "openai") {
    const match = /^gpt-(\d+(?:\.\d+)?)/.exec(id);
    return match && Number(match[1]) >= 5 ? { name: "gpt", version: Number(match[1]) } : null;
  }
  if (provider === "gemini") {
    const match = /^gemini-(\d+(?:\.\d+)?)-([a-z]+(?:-[a-z]+)?)$/.exec(id);
    if (!match || GEMINI_EXCLUDED.test(id)) return null;
    const version = Number(match[1]);
    if (version < 2.5) return null;
    const tier = match[2];
    return { name: version >= 4 ? "gemini" : tier, version };
  }
  return null;
}

/** `gpt-5.6-terra` → `GPT-5.6 Terra`, `gemini-4-neon` → `Gemini 4 Neon`. */
function readableName(id: string) {
  const gpt = /^gpt-([\d.]+)(?:-(.+))?$/.exec(id);
  if (gpt) {
    const variant = gpt[2]
      ?.split("-")
      .map((word) => word[0].toUpperCase() + word.slice(1))
      .join(" ");
    return `GPT-${gpt[1]}${variant ? ` ${variant}` : ""}`;
  }
  const gemini = /^gemini-([\d.]+)(?:-(.+))?$/.exec(id);
  if (gemini) {
    const variant = gemini[2]
      ?.split("-")
      .map((word) => word[0].toUpperCase() + word.slice(1))
      .join(" ");
    return `Gemini ${gemini[1]}${variant ? ` ${variant}` : ""}`;
  }
  return id;
}

/**
 * The short list the assistant offers: current generations only, no dated snapshots or
 * previews, and the newest few versions of each family. The admin default always stays.
 * Compatible endpoints are unknown, so their list is kept as returned.
 */
export function pickerModels(provider: string, listed: ListedModel[], defaultModel: string) {
  const versions = new Map<string, number[]>();
  for (const model of listed) {
    const kind = SNAPSHOT.test(model.id) ? null : family(provider, model.id);
    if (kind) versions.set(kind.name, [...new Set([...(versions.get(kind.name) ?? []), kind.version])]);
  }
  const kept = listed.filter((model) => {
    if (model.id === defaultModel || provider === "compatible" || provider === "cloudflare") return true;
    const kind = SNAPSHOT.test(model.id) ? null : family(provider, model.id);
    if (!kind) return false;
    const newest = (versions.get(kind.name) ?? []).sort((a, b) => b - a).slice(0, VERSIONS_PER_FAMILY);
    return newest.includes(kind.version);
  });
  if (!kept.some((model) => model.id === defaultModel) && defaultModel) kept.unshift({ id: defaultModel });
  // Newest first within each family, families in a stable order.
  const rank = (model: ListedModel) => family(provider, model.id);
  return kept
    .sort((a, b) => {
      const [x, y] = [rank(a), rank(b)];
      if (!x || !y) return a.id.localeCompare(b.id);
      return x.name === y.name ? y.version - x.version || a.id.localeCompare(b.id) : x.name.localeCompare(y.name);
    })
    .map((model) => ({
      id: model.id,
      name: model.name ?? readableName(model.id),
      efforts: effortLevels(provider, model.id),
    }));
}
