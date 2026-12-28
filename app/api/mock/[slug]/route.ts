import { captureException } from "@sentry/core";
import type { NextResponse } from "next/server";
import { buildApiManifest, parseSavedMockSchema } from "@/tools/mock-data-generator/mockApi.ts";
import {
  applySimulatedControls,
  buildCacheControlHeader,
  checkMockApiRateLimit,
  loadMockApiSave,
  mockErrorResponse,
  mockJsonResponse,
  mockOptionsResponse,
  mockRateLimitResponse,
  resolveRequestBaseUrl,
} from "@/tools/mock-data-generator/mockApiHttp.ts";
import { logError } from "@/lib/observability/logger.ts";

export const runtime = "nodejs";

export function OPTIONS(): NextResponse {
  return mockOptionsResponse();
}

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }): Promise<NextResponse> {
  try {
    const { slug } = await params;
    const rateLimit = await checkMockApiRateLimit(request.headers, slug);
    if (!rateLimit.allowed) return mockRateLimitResponse(rateLimit.retryAfterSeconds);

    const searchParams = new URL(request.url).searchParams;
    const controls = await applySimulatedControls(searchParams, request.signal);
    if (controls.response) return controls.response;

    const save = await loadMockApiSave(slug, request.headers);
    if (!save) {
      return mockErrorResponse(404, "MOCK_API_NOT_FOUND", "Mock API save not found or unavailable.");
    }

    const { schema, cappedTables } = parseSavedMockSchema(save.payload);
    const manifest = buildApiManifest({
      slug: save.slug,
      title: save.title,
      visibility: save.visibility,
      seed: schema.seed,
      baseUrl: resolveRequestBaseUrl(request),
      schema,
      cappedTables,
    });

    return mockJsonResponse(manifest, {
      status: 200,
      headers: {
        "Cache-Control": buildCacheControlHeader(save.visibility, "GET", controls.hasControls),
        "X-Mock-Seed": schema.seed,
        "X-Mock-Save-Slug": save.slug,
        "X-RateLimit-Remaining": String(rateLimit.remaining),
      },
    });
  } catch (error) {
    captureException(error);
    logError("api.mock.manifest_failed", error);
    return mockErrorResponse(500, "INTERNAL_ERROR", "Could not load mock API manifest.");
  }
}
