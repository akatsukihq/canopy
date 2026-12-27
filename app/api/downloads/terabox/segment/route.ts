import { extractClientIp } from "@/lib/downloaders/terabox/rateLimit";
import { handleTeraBoxSegmentRequest } from "@/lib/downloaders/terabox/proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function serve(request: Request, method: "GET" | "HEAD") {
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
