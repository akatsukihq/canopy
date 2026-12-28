import { TERABOX_TOOL_ID } from "@/lib/downloaders/terabox/contracts";
import { extractClientIp } from "@/lib/rateLimit";
import { handleTeraBoxMediaRequest } from "@/lib/downloaders/terabox/proxy";
import { downloaderUnavailableResponse, isDownloaderToolAvailable } from "@/lib/downloaders/toolAccess";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function serve(request: Request, paramsPromise: Promise<{ token: string }>, method: "GET" | "HEAD") {
  if (!(await isDownloaderToolAvailable(TERABOX_TOOL_ID))) return downloaderUnavailableResponse();
  const { token } = await paramsPromise;
  const quality = new URL(request.url).searchParams.get("quality") ?? "480";
  if (quality !== "360" && quality !== "480") {
    return Response.json(
      { code: "INVALID_TOKEN", error: "Unsupported video quality." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  const clientIp = extractClientIp(request.headers);
  return handleTeraBoxMediaRequest({
    token,
    clientIp,
    method,
    rangeHeader: request.headers.get("range"),
    signal: request.signal,
    quality,
  });
}

export async function GET(request: Request, context: { params: Promise<{ token: string }> }) {
  return serve(request, context.params, "GET");
}

export async function HEAD(request: Request, context: { params: Promise<{ token: string }> }) {
  return serve(request, context.params, "HEAD");
}
