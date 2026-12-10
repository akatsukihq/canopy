import { createHash, timingSafeEqual } from "node:crypto";
import { captureException } from "@sentry/core";
import config from "@/lib/config/config.ts";
import { log, logError } from "@/lib/observability/logger.ts";
import { purgeExpiredAndDeletedSaves } from "@/lib/tool-saves/repository.ts";
import { errorMessage } from "@/utils/errorMessage.ts";

export const runtime = "nodejs";

const TOKEN_PATTERN = /^[A-Za-z0-9._~+/-]+=*$/;
const validSecret = (value: string | undefined): value is string =>
  Boolean(value && value.length <= 1024 && TOKEN_PATTERN.test(value));

export async function POST(request: Request): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  const secret = config.schedulerSecret;
  if (!validSecret(secret)) {
    return Response.json({ error: "Save maintenance is not configured." }, { status: 503, headers });
  }
  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.length <= 1031 ? /^Bearer ([A-Za-z0-9._~+/-]+=*)$/i.exec(authorization)?.[1] : undefined;
  if (
    !token ||
    !timingSafeEqual(createHash("sha256").update(token).digest(), createHash("sha256").update(secret).digest())
  ) {
    return Response.json({ error: "Unauthorized." }, { status: 401, headers });
  }
  try {
    const counts = await purgeExpiredAndDeletedSaves();
    log("info", "cron.saves_maintenance.completed", counts);
    return Response.json(counts, { headers });
  } catch (error) {
    captureException(error);
    logError("cron.saves_maintenance.failed", error);
    return Response.json(
      { error: errorMessage(error, "Save maintenance is temporarily unavailable.") },
      { status: 503, headers },
    );
  }
}
