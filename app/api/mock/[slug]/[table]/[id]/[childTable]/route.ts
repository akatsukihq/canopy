import { captureException } from "@sentry/core";
import type { NextResponse } from "next/server";
import {
  findForeignKeyToParent,
  findRecordById,
  findTableInSchema,
  formatCollectionPayload,
  getPrimaryKeyColumn,
  MAX_API_ROWS_PER_TABLE,
  parseSavedMockSchema,
  queryCollectionRows,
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
} from "@/tools/mock-data-generator/mockApiHttp.ts";
import { logError } from "@/lib/observability/logger.ts";
import { generateDataset } from "@/tools/mock-data-generator/generator.ts";

export const runtime = "nodejs";

export function OPTIONS(): NextResponse {
  return mockOptionsResponse();
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ slug: string; table: string; id: string; childTable: string }> },
): Promise<NextResponse> {
  try {
    const { slug, table: parentParam, id, childTable: childParam } = await params;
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
    const parentTable = findTableInSchema(schema, parentParam);
    if (!parentTable) {
      return mockErrorResponse(404, "TABLE_NOT_FOUND", `Table "${parentParam}" was not found in this mock API.`);
    }

    const childTable = findTableInSchema(schema, childParam);
    if (!childTable) {
      return mockErrorResponse(404, "TABLE_NOT_FOUND", `Table "${childParam}" was not found in this mock API.`);
    }

    const fk = findForeignKeyToParent(childTable, parentTable.name);
    if (!fk) {
      return mockErrorResponse(
        404,
        "RELATION_NOT_FOUND",
        `Table "${childTable.name}" does not have a foreign key referencing "${parentTable.name}".`,
      );
    }

    const parentPk = getPrimaryKeyColumn(parentTable);
    if (!parentPk) {
      return mockErrorResponse(
        404,
        "RECORD_NOT_FOUND",
        `Table "${parentTable.name}" has no queryable primary key column.`,
      );
    }

    const dataset = generateDataset(schema, {
      targetTableNames: [parentTable.name, childTable.name],
      skipStats: true,
      maxRowsPerTable: MAX_API_ROWS_PER_TABLE,
    });
    const generatedParent = dataset.tables.find((t) => t.tableName.toLowerCase() === parentTable.name.toLowerCase());
    const generatedChild = dataset.tables.find((t) => t.tableName.toLowerCase() === childTable.name.toLowerCase());

    const parentRecord = findRecordById(generatedParent?.rows ?? [], parentPk.name, id);
    if (!parentRecord) {
      return mockErrorResponse(404, "RECORD_NOT_FOUND", `Record "${id}" was not found in "${parentTable.name}".`);
    }

    const resolvedRefCol =
      parentTable.columns.find((c) => c.name.toLowerCase() === fk.refColumn.toLowerCase())?.name ?? parentPk.name;
    const parentKeyValue = parentRecord[resolvedRefCol];

    const relatedRows =
      parentKeyValue === null || parentKeyValue === undefined
        ? []
        : (generatedChild?.rows ?? []).filter((row) => {
            const cell = row[fk.column.name];
            return cell !== null && cell !== undefined && String(cell) === String(parentKeyValue);
          });

    const queried = queryCollectionRows(relatedRows, childTable, searchParams);
    const body = formatCollectionPayload(childTable.name, queried, {
      parentTable: parentTable.name,
      parentId: id,
      foreignKey: fk.column.name,
      seed: dataset.seed,
    });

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
    logError("api.mock.nested_list_failed", error);
    return mockErrorResponse(500, "INTERNAL_ERROR", "Could not generate related mock records.");
  }
}
