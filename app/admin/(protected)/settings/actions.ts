"use server";

import { captureException } from "@sentry/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getActorUserId } from "@/lib/admin/access";
import { authUser, db, eq } from "@/db/index.ts";
import { AuthorizationError, requirePermission } from "@/lib/admin/index.ts";
import { activateProvider, RuntimeSettingValueError, saveSettings } from "@/lib/admin/runtimeSettings.ts";
import { AIError } from "@/lib/ai/errors.ts";
import { AI_PROVIDERS, listModels, type AIProviderName } from "@/lib/ai/models.ts";
import { cloudflareAIBaseUrl, isValidCloudflareGatewayId } from "@/lib/ai/providers/cloudflare.ts";
import { accountsFromAddress, aiCredentials, emailConfig } from "@/lib/config/integrations.ts";
import { loadRuntimeSettings } from "@/lib/config/runtimeSettings.ts";
import { createEmailSender, EMAIL_PROVIDERS, type EmailProvider } from "@/lib/email/sender.ts";
import { SystemLimitValueError } from "@/lib/admin/systemLimits.ts";
import { measureServerAction } from "@/lib/observability/sentry.ts";
import { errorMessage } from "@/utils/errorMessage.ts";

export type SettingsActionState = {
  status: "idle" | "success" | "error";
  message: string;
  /** Set when a value was rejected, so the form shows it beside that field. */
  fieldErrors?: Record<string, string>;
};

const changesSchema = z.object({
  limits: z.array(z.object({ key: z.string().max(100), value: z.number(), updatedAt: z.string().max(40) })).max(50),
  runtime: z
    .array(z.object({ key: z.string().max(100), value: z.union([z.string().max(320), z.boolean(), z.null()]) }))
    .max(50),
});

/** Saves every change on one Settings page in a single transaction; a rejected value saves nothing. */
export async function saveSettingsAction(
  _previous: SettingsActionState,
  formData: FormData,
): Promise<SettingsActionState> {
  return measureServerAction<SettingsActionState>("admin.settings.saveSettingsAction", async () => {
    let changes: z.infer<typeof changesSchema>;
    try {
      changes = changesSchema.parse(JSON.parse(String(formData.get("changes") ?? "")));
    } catch {
      return { status: "error", message: "The changes could not be read. Reload and try again." };
    }
    if (!changes.limits.length && !changes.runtime.length) return { status: "idle", message: "" };
    try {
      await saveSettings(await getActorUserId(), changes);
      revalidatePath("/admin/settings", "layout");
      revalidatePath("/", "layout");
      return { status: "success", message: "Settings saved." };
    } catch (error) {
      if (error instanceof SystemLimitValueError || error instanceof RuntimeSettingValueError) {
        return {
          status: "error",
          message: "Nothing was saved. Fix the highlighted field.",
          fieldErrors: { [error.key]: error.message },
        };
      }
      if (!(error instanceof AuthorizationError)) captureException(error);
      return { status: "error", message: errorMessage(error, "The settings could not be saved.") };
    }
  });
}

export type ProviderActionState = { status: "idle" | "success" | "error"; message: string; models?: string[] };

async function requireSettingsEditor(): Promise<string> {
  const actor = await getActorUserId();
  await requirePermission(actor, "settings", "edit");
  return actor;
}

const failure = (error: unknown, fallback: string): ProviderActionState => {
  if (!(error instanceof AuthorizationError) && !(error instanceof RuntimeSettingValueError)) captureException(error);
  // Messages from these modules are written to be safe; anything else gets the fallback.
  return {
    status: "error",
    message:
      error instanceof RuntimeSettingValueError || error instanceof AuthorizationError || error instanceof AIError
        ? error.message
        : fallback,
  };
};

/** Makes a fully configured provider the active one. Confirmed in the UI first. */
export async function activateProviderAction(setting: string, provider: string): Promise<ProviderActionState> {
  return measureServerAction<ProviderActionState>("admin.settings.activateProviderAction", async () => {
    try {
      await activateProvider(await getActorUserId(), setting, provider);
      revalidatePath("/admin/settings", "layout");
      return { status: "success", message: "Provider switched." };
    } catch (error) {
      return failure(error, "The provider could not be switched.");
    }
  });
}

async function verifyCloudflareGateway(
  accountId: string,
  apiToken: string,
  gatewayId: string,
  gatewayToken: string,
  model: string,
): Promise<string | null> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${apiToken}`,
    "content-type": "application/json",
  };
  if (gatewayToken) headers["cf-aig-authorization"] = `Bearer ${gatewayToken}`;
  let response: Response;
  try {
    response = await fetch(`${cloudflareAIBaseUrl(accountId, gatewayId)}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model, messages: [{ role: "user", content: "hi" }], max_tokens: 1 }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return "Could not reach Cloudflare AI Gateway. Try again.";
  }
  if (response.ok) {
    const body: unknown = await response.json().catch(() => null);
    if (body && typeof body === "object" && "success" in body && body.success === false) {
      return "Cloudflare AI Gateway rejected the request. Check the AI Gateway ID and token.";
    }
    return null;
  }
  if (response.status === 401 || response.status === 403) {
    return gatewayToken
      ? "Cloudflare AI Gateway rejected the gateway token or API token."
      : "Cloudflare AI Gateway requires authentication. Add an AI Gateway token.";
  }
  if (response.status === 400 || response.status === 404) {
    return "Cloudflare AI Gateway was not found or rejected the request. Check the AI Gateway ID.";
  }
  if (response.status === 429) {
    return "Cloudflare AI Gateway is rate-limited. Try again shortly.";
  }
  return "Cloudflare AI Gateway returned an error. Check your gateway settings and try again.";
}

/**
 * Lists the models a key can use. `apiKey` is the unsaved key typed in the form;
 * empty uses the saved one. Doubles as the AI connection test.
 */
export async function listModelsAction(
  provider: string,
  apiKey: string,
  baseUrl = "",
  accountId = "",
  gatewayId?: string,
  gatewayToken = "",
): Promise<ProviderActionState> {
  return measureServerAction<ProviderActionState>("admin.settings.listModelsAction", async () => {
    try {
      await requireSettingsEditor();
      if (!(AI_PROVIDERS as readonly string[]).includes(provider)) throw new Error("Unknown AI provider.");
      const aiProvider = provider as AIProviderName;
      const saved = aiCredentials(await loadRuntimeSettings(), aiProvider);
      const key = apiKey.trim() || saved.apiKey;
      const url = baseUrl.trim() || ("baseUrl" in saved ? (saved.baseUrl ?? "") : "");
      const cfAccountId = accountId.trim() || ("accountId" in saved ? (saved.accountId ?? "") : "");
      const cfGatewayId = gatewayId !== undefined ? gatewayId.trim() : "";
      const cfGatewayToken = gatewayToken.trim() || ("gatewayToken" in saved ? (saved.gatewayToken ?? "") : "");
      if (aiProvider === "compatible") {
        // Same check the setting applies on save; the draft has not been validated yet.
        if (!url || !/^https?:\/\/\S+$/.test(url) || !URL.canParse(url))
          return { status: "error", message: "Add an http(s) base URL first." };
      } else if (aiProvider === "cloudflare") {
        if (!cfAccountId || !/^[a-zA-Z0-9]+$/.test(cfAccountId))
          return { status: "error", message: "Add a Cloudflare Account ID first." };
        if (!key) return { status: "error", message: "Add an API token first." };
        if (cfGatewayId && !isValidCloudflareGatewayId(cfGatewayId)) {
          return {
            status: "error",
            message: "AI Gateway ID may contain only letters, digits, hyphens, and underscores (up to 64 characters).",
          };
        }
      } else if (!key) return { status: "error", message: "Add an API key first." };
      const models = await listModels(aiProvider, key, undefined, url, cfAccountId);
      if (aiProvider === "cloudflare" && cfGatewayId) {
        const probeModel =
          (saved.titleModel && models.includes(saved.titleModel) ? saved.titleModel : "") ||
          (saved.chatModel && models.includes(saved.chatModel) ? saved.chatModel : "") ||
          models[0] ||
          saved.titleModel ||
          saved.chatModel ||
          "@cf/meta/llama-3.1-8b-instruct-fast";
        const gatewayError = await verifyCloudflareGateway(cfAccountId, key, cfGatewayId, cfGatewayToken, probeModel);
        if (gatewayError) return { status: "error", message: gatewayError, models };
        return {
          status: "success",
          message: models.length
            ? `Key and AI Gateway work. ${models.length} models available.`
            : "Key and AI Gateway work, but it lists no chat models.",
          models,
        };
      }
      return {
        status: "success",
        message: models.length
          ? `Key works. ${models.length} models available.`
          : "Key works, but it lists no chat models.",
        models,
      };
    } catch (error) {
      return failure(error, "Could not reach the provider. Try again.");
    }
  });
}

/** Checks the saved credentials, then sends a test email to the signed-in admin. */
export async function testEmailAction(provider: string): Promise<ProviderActionState> {
  return measureServerAction<ProviderActionState>("admin.settings.testEmailAction", async () => {
    try {
      const actor = await requireSettingsEditor();
      if (!(EMAIL_PROVIDERS as readonly string[]).includes(provider)) throw new Error("Unknown email provider.");
      const settings = await loadRuntimeSettings();
      const from = accountsFromAddress(settings);
      if (!from) return { status: "error", message: "Save a From address first." };
      const [user] = await db.select({ email: authUser.email }).from(authUser).where(eq(authUser.id, actor)).limit(1);
      if (!user?.email) return { status: "error", message: "Your account has no email address to send the test to." };
      let sender;
      try {
        sender = createEmailSender(emailConfig(settings, provider as EmailProvider));
      } catch (error) {
        return {
          status: "error",
          message: error instanceof Error ? error.message : "This provider is not configured.",
        };
      }
      await sender.verify();
      await sender.send({
        from: { address: from, name: "SmartTools Accounts" },
        to: [user.email],
        subject: "SmartTools test email",
        html: "<p>This test email confirms the email provider settings work.</p>",
        text: "This test email confirms the email provider settings work.",
      });
      return { status: "success", message: `Test email sent to ${user.email}.` };
    } catch (error) {
      return {
        status: "error",
        message:
          error instanceof Error && /provider|credentials|reach|send/i.test(error.message)
            ? error.message
            : "The test email could not be sent.",
      };
    }
  });
}
