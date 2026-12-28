import { captureException } from "@sentry/core";
import type { NextResponse } from "next/server";
import {
  findRecordById,
  findTableInSchema,
  formatCollectionPayload,
  getPrimaryKeyColumn,
  MAX_API_ROWS_PER_TABLE,
  parseSavedMockSchema,
  parseSelectColumns,
  pickRandomRecord,
  projectRowFields,
  queryCollectionRows,
  simulateCreateRecord,
  simulateDeleteRecord,
  simulateUpdateRecord,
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

async function resolveTableContext(
  request: Request,
  paramsPromise: Promise<{ slug: string; table: string; id: string }>,
) {
  const { slug, table: tableParam, id } = await paramsPromise;
  const rateLimit = await checkMockApiRateLimit(request.headers, slug);
  if (!rateLimit.allowed) {
    return { ok: false as const, response: mockRateLimitResponse(rateLimit.retryAfterSeconds) };
  }

  const searchParams = new URL(request.url).searchParams;
  const controls = await applySimulatedControls(searchParams, request.signal);
  if (controls.response) {
    return { ok: false as const, response: controls.response };
  }

  const save = await loadMockApiSave(slug, request.headers);
  if (!save) {
    return {
      ok: false as const,
      response: mockErrorResponse(404, "MOCK_API_NOT_FOUND", "Mock API save not found or unavailable."),
    };
  }

  const { schema } = parseSavedMockSchema(save.payload);
  const tableSpec = findTableInSchema(schema, tableParam);
  if (!tableSpec) {
    return {
      ok: false as const,
      response: mockErrorResponse(404, "TABLE_NOT_FOUND", `Table "${tableParam}" was not found in this mock API.`),
    };
  }

  return {
    ok: true as const,
    id,
    save,
    schema,
    tableSpec,
    searchParams,
    hasControls: controls.hasControls,
    rateLimitRemaining: rateLimit.remaining,
  };
}

async function resolveRecordContext(
  request: Request,
  paramsPromise: Promise<{ slug: string; table: string; id: string }>,
) {
  const tableCtx = await resolveTableContext(request, paramsPromise);
  if (!tableCtx.ok) return tableCtx;

  const pkCol = getPrimaryKeyColumn(tableCtx.tableSpec);
  if (!pkCol) {
    return {
      ok: false as const,
      response: mockErrorResponse(
        404,
        "RECORD_NOT_FOUND",
        `Table "${tableCtx.tableSpec.name}" has no queryable key column.`,
      ),
    };
  }

  const dataset = generateDataset(tableCtx.schema, {
    targetTableNames: [tableCtx.tableSpec.name],
    skipStats: true,
    maxRowsPerTable: MAX_API_ROWS_PER_TABLE,
  });
  const generated = dataset.tables.find((t) => t.tableName.toLowerCase() === tableCtx.tableSpec.name.toLowerCase());
  const rows = generated?.rows ?? [];
  const record = findRecordById(rows, pkCol.name, tableCtx.id);
  if (!record) {
    return {
      ok: false as const,
      response: mockErrorResponse(
        404,
        "RECORD_NOT_FOUND",
        `Record "${tableCtx.id}" was not found in "${tableCtx.tableSpec.name}".`,
      ),
    };
  }

  return {
    ...tableCtx,
    record,
    seed: dataset.seed,
  };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ slug: string; table: string; id: string }> },
): Promise<NextResponse> {
  try {
    const tableCtx = await resolveTableContext(request, params);
    if (!tableCtx.ok) return tableCtx.response;

    const pkCol = getPrimaryKeyColumn(tableCtx.tableSpec);
    const dataset = generateDataset(tableCtx.schema, {
      targetTableNames: [tableCtx.tableSpec.name],
      skipStats: true,
      maxRowsPerTable: MAX_API_ROWS_PER_TABLE,
    });
    const generated = dataset.tables.find((t) => t.tableName.toLowerCase() === tableCtx.tableSpec.name.toLowerCase());
    const rows = generated?.rows ?? [];

    // 1. Always prefer a real record matching the exact primary key first.
    const directMatch = pkCol ? findRecordById(rows, pkCol.name, tableCtx.id) : undefined;
    const selectedColumns = parseSelectColumns(tableCtx.tableSpec, tableCtx.searchParams);

    if (directMatch) {
      return mockJsonResponse(projectRowFields(directMatch, selectedColumns), {
        status: 200,
        headers: {
          "Cache-Control": buildCacheControlHeader(tableCtx.save.visibility, "GET", tableCtx.hasControls),
          "X-Mock-Seed": dataset.seed,
          "X-Mock-Save-Slug": tableCtx.save.slug,
          "X-RateLimit-Remaining": String(tableCtx.rateLimitRemaining),
        },
      });
    }

    const lowerId = tableCtx.id.toLowerCase();

    // 2. DummyJSON `/random` alias when no record has PK "random"
    if (lowerId === "random") {
      const randomRow = pickRandomRecord(rows);
      if (!randomRow) {
        return mockErrorResponse(404, "RECORD_NOT_FOUND", `Table "${tableCtx.tableSpec.name}" has no rows.`);
      }
      return mockJsonResponse(projectRowFields(randomRow, selectedColumns), {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
          "X-Mock-Seed": dataset.seed,
          "X-Mock-Save-Slug": tableCtx.save.slug,
          "X-RateLimit-Remaining": String(tableCtx.rateLimitRemaining),
        },
      });
    }

    // 3. DummyJSON `/search?q=...` alias when no record has PK "search"
    if (lowerId === "search") {
      const queried = queryCollectionRows(rows, tableCtx.tableSpec, tableCtx.searchParams);
      const body = formatCollectionPayload(tableCtx.tableSpec.name, queried, { seed: dataset.seed });
      return mockJsonResponse(body, {
        status: 200,
        headers: {
          "Cache-Control": buildCacheControlHeader(tableCtx.save.visibility, "GET", tableCtx.hasControls),
          "X-Total-Count": String(queried.total),
          "X-Mock-Seed": dataset.seed,
          "X-Mock-Save-Slug": tableCtx.save.slug,
          "X-RateLimit-Remaining": String(tableCtx.rateLimitRemaining),
        },
      });
    }

    return mockErrorResponse(
      404,
      "RECORD_NOT_FOUND",
      `Record "${tableCtx.id}" was not found in "${tableCtx.tableSpec.name}".`,
    );
  } catch (error) {
    captureException(error);
    logError("api.mock.get_record_failed", error);
    return mockErrorResponse(500, "INTERNAL_ERROR", "Could not load mock record.");
  }
}

/**
 * Supports DummyJSON's `POST /api/mock/{slug}/{table}/add` alias for simulated record creation.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ slug: string; table: string; id: string }> },
): Promise<NextResponse> {
  try {
    const tableCtx = await resolveTableContext(request, params);
    if (!tableCtx.ok) return tableCtx.response;

    if (tableCtx.id.toLowerCase() !== "add") {
      return mockErrorResponse(
        405,
        "METHOD_NOT_ALLOWED",
        `POST is supported on /${tableCtx.tableSpec.name} or /${tableCtx.tableSpec.name}/add.`,
      );
    }

    const bodyResult = await readJsonBodySafe(request);
    if (!bodyResult.ok) return bodyResult.response;

    const created = simulateCreateRecord(tableCtx.tableSpec, bodyResult.data, tableCtx.schema.seed);
    if (!created.ok) {
      return mockErrorResponse(400, "INVALID_BODY", created.error);
    }

    return mockJsonResponse(created.record, {
      status: 201,
      headers: {
        "Cache-Control": buildCacheControlHeader(tableCtx.save.visibility, "POST", tableCtx.hasControls),
        "X-Mock-Seed": tableCtx.schema.seed,
        "X-Mock-Save-Slug": tableCtx.save.slug,
        "X-RateLimit-Remaining": String(tableCtx.rateLimitRemaining),
      },
    });
  } catch (error) {
    captureException(error);
    logError("api.mock.add_record_failed", error);
    return mockErrorResponse(500, "INTERNAL_ERROR", "Could not simulate record creation.");
  }
}

async function handleUpdate(
  request: Request,
  params: Promise<{ slug: string; table: string; id: string }>,
  replace: boolean,
): Promise<NextResponse> {
  try {
    const resolved = await resolveRecordContext(request, params);
    if (!resolved.ok) return resolved.response;

    const bodyResult = await readJsonBodySafe(request);
    if (!bodyResult.ok) return bodyResult.response;

    const updated = simulateUpdateRecord(resolved.tableSpec, resolved.record, bodyResult.data, replace);
    if (!updated.ok) {
      return mockErrorResponse(400, "INVALID_BODY", updated.error);
    }

    return mockJsonResponse(updated.record, {
      status: 200,
      headers: {
        "Cache-Control": buildCacheControlHeader(
          resolved.save.visibility,
          replace ? "PUT" : "PATCH",
          resolved.hasControls,
        ),
        "X-Mock-Seed": resolved.seed,
        "X-Mock-Save-Slug": resolved.save.slug,
        "X-RateLimit-Remaining": String(resolved.rateLimitRemaining),
      },
    });
  } catch (error) {
    captureException(error);
    logError(replace ? "api.mock.put_record_failed" : "api.mock.patch_record_failed", error);
    return mockErrorResponse(500, "INTERNAL_ERROR", "Could not simulate record update.");
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ slug: string; table: string; id: string }> },
): Promise<NextResponse> {
  return handleUpdate(request, params, true);
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ slug: string; table: string; id: string }> },
): Promise<NextResponse> {
  return handleUpdate(request, params, false);
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ slug: string; table: string; id: string }> },
): Promise<NextResponse> {
  try {
    const resolved = await resolveRecordContext(request, params);
    if (!resolved.ok) return resolved.response;

    const deleted = simulateDeleteRecord(resolved.tableSpec, resolved.record);
    return mockJsonResponse(deleted, {
      status: 200,
      headers: {
        "Cache-Control": buildCacheControlHeader(resolved.save.visibility, "DELETE", resolved.hasControls),
        "X-Mock-Seed": resolved.seed,
        "X-Mock-Save-Slug": resolved.save.slug,
        "X-RateLimit-Remaining": String(resolved.rateLimitRemaining),
      },
    });
  } catch (error) {
    captureException(error);
    logError("api.mock.delete_record_failed", error);
    return mockErrorResponse(500, "INTERNAL_ERROR", "Could not simulate record deletion.");
  }
}
