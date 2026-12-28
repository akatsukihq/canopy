import { TERABOX_TOOL_ID } from "@/lib/downloaders/terabox/contracts";
import { extractClientIp } from "@/lib/rateLimit";
import { handleTeraBoxSegmentRequest } from "@/lib/downloaders/terabox/proxy";
import { downloaderUnavailableResponse, isDownloaderToolAvailable } from "@/lib/downloaders/toolAccess";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function serve(request: Request, method: "GET" | "HEAD") {
  if (!(await isDownloaderToolAvailable(TERABOX_TOOL_ID))) return downloaderUnavailableResponse();
  return handleTeraBoxSegmentRequest({
    searchParams: new URL(request.url).searchParams,
    clientIp: extractClientIp(request.headers),
    method,
    rangeHeader: request.headers.get("range"),
    signal: request.signal,
  });
}

export async function GET(request: Request) {
  return serve(request, "GET");
}

export async function HEAD(request: Request) {
  return serve(request, "HEAD");
}
