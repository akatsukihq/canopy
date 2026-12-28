import { captureException } from "@sentry/core";
import type { NextResponse } from "next/server";
import {
  findTableInSchema,
  formatCollectionPayload,
  MAX_API_ROWS_PER_TABLE,
  parseSavedMockSchema,
  queryCollectionRows,
  simulateCreateRecord,
} from "@/tools/mock-data-generator/mockApi.ts";
import {
  applySimulatedControls,
  buildCacheControlHeader,
  checkMockApiRateLimit,
  loadMockApiSave,
  mockErrorResponse,
  mockJsonResponse,
  mockOptionsResponse,
  mockRateLimitResponse,
  readJsonBodySafe,
} from "@/tools/mock-data-generator/mockApiHttp.ts";
import { logError } from "@/lib/observability/logger.ts";
import { generateDataset } from "@/tools/mock-data-generator/generator.ts";

export const runtime = "nodejs";

export function OPTIONS(): NextResponse {
  return mockOptionsResponse();
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ slug: string; table: string }> },
): Promise<NextResponse> {
  try {
    const { slug, table: tableParam } = await params;
    const rateLimit = await checkMockApiRateLimit(request.headers, slug);
    if (!rateLimit.allowed) return mockRateLimitResponse(rateLimit.retryAfterSeconds);

    const searchParams = new URL(request.url).searchParams;
    const controls = await applySimulatedControls(searchParams, request.signal);
    if (controls.response) return controls.response;

    const save = await loadMockApiSave(slug, request.headers);
    if (!save) {
      return mockErrorResponse(404, "MOCK_API_NOT_FOUND", "Mock API save not found or unavailable.");
    }

    const { schema } = parseSavedMockSchema(save.payload);
    const tableSpec = findTableInSchema(schema, tableParam);
    if (!tableSpec) {
      return mockErrorResponse(404, "TABLE_NOT_FOUND", `Table "${tableParam}" was not found in this mock API.`);
    }

    const dataset = generateDataset(schema, {
      targetTableNames: [tableSpec.name],
      skipStats: true,
      maxRowsPerTable: MAX_API_ROWS_PER_TABLE,
    });
    const generated = dataset.tables.find((t) => t.tableName.toLowerCase() === tableSpec.name.toLowerCase());
    const rows = generated?.rows ?? [];
    const queried = queryCollectionRows(rows, tableSpec, searchParams);
    const body = formatCollectionPayload(tableSpec.name, queried, { seed: dataset.seed });

    return mockJsonResponse(body, {
      status: 200,
      headers: {
        "Cache-Control": buildCacheControlHeader(save.visibility, "GET", controls.hasControls),
        "X-Total-Count": String(queried.total),
        "X-Mock-Seed": dataset.seed,
        "X-Mock-Save-Slug": save.slug,
        "X-RateLimit-Remaining": String(rateLimit.remaining),
      },
    });
  } catch (error) {
    captureException(error);
    logError("api.mock.list_failed", error);
    return mockErrorResponse(500, "INTERNAL_ERROR", "Could not generate mock collection.");
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ slug: string; table: string }> },
): Promise<NextResponse> {
  try {
    const { slug, table: tableParam } = await params;
    const rateLimit = await checkMockApiRateLimit(request.headers, slug);
    if (!rateLimit.allowed) return mockRateLimitResponse(rateLimit.retryAfterSeconds);

    const searchParams = new URL(request.url).searchParams;
    const controls = await applySimulatedControls(searchParams, request.signal);
    if (controls.response) return controls.response;

    const save = await loadMockApiSave(slug, request.headers);
    if (!save) {
      return mockErrorResponse(404, "MOCK_API_NOT_FOUND", "Mock API save not found or unavailable.");
    }

    const { schema } = parseSavedMockSchema(save.payload);
    const tableSpec = findTableInSchema(schema, tableParam);
    if (!tableSpec) {
      return mockErrorResponse(404, "TABLE_NOT_FOUND", `Table "${tableParam}" was not found in this mock API.`);
    }

    const bodyResult = await readJsonBodySafe(request);
    if (!bodyResult.ok) return bodyResult.response;

    const created = simulateCreateRecord(tableSpec, bodyResult.data, schema.seed);
    if (!created.ok) {
      return mockErrorResponse(400, "INVALID_BODY", created.error);
    }

    return mockJsonResponse(created.record, {
      status: 201,
      headers: {
        "Cache-Control": buildCacheControlHeader(save.visibility, "POST", controls.hasControls),
        "X-Mock-Seed": schema.seed,
        "X-Mock-Save-Slug": save.slug,
        "X-RateLimit-Remaining": String(rateLimit.remaining),
      },
    });
  } catch (error) {
    captureException(error);
    logError("api.mock.create_failed", error);
    return mockErrorResponse(500, "INTERNAL_ERROR", "Could not simulate record creation.");
  }
}
