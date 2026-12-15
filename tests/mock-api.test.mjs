import { describe, expect, it } from "vitest";
import {
  ALLOWED_SIMULATED_STATUSES,
  buildApiManifest,
  buildOpenApiSpec,
  findForeignKeyToParent,
  findRecordById,
  findTableInSchema,
  formatCollectionPayload,
  getPrimaryKeyColumn,
  MAX_API_BODY_BYTES,
  MAX_API_COLUMNS_PER_TABLE,
  MAX_API_DELAY_MS,
  MAX_API_LIMIT,
  MAX_API_ROWS_PER_TABLE,
  MAX_API_TABLES,
  parseControlParams,
  parseSavedMockSchema,
  parseSelectColumns,
  pickRandomRecord,
  projectRowFields,
  queryCollectionRows,
  simulateCreateRecord,
  simulateDeleteRecord,
  simulateUpdateRecord,
} from "../lib/mock-api/engine.ts";
import {
  buildCacheControlHeader,
  MOCK_API_CORS_HEADERS,
  mockErrorResponse,
  mockJsonResponse,
  mockOptionsResponse,
  mockRateLimitResponse,
  readJsonBodySafe,
} from "../lib/mock-api/http.ts";
import { createPrng, generateDataset, generateFromRegex } from "../tools/mock-data-generator/generator.ts";
import { getPresetById } from "../tools/mock-data-generator/presets.ts";

describe("Live Mock REST API — Schema Parsing & Caps", () => {
  it("prefers JSON parsed.seed over payload.settings.seed and falls back cleanly when omitted", () => {
    const preset = getPresetById("saas-multi-tenant").schema;
    const withJsonSeed = parseSavedMockSchema({
      input: { text: JSON.stringify({ ...preset, seed: "json-authoritative-seed" }) },
      settings: { seed: "stale-settings-seed" },
    });
    expect(withJsonSeed.schema.seed).toBe("json-authoritative-seed");
    expect(withJsonSeed.cappedTables).toEqual([]);

    const withoutJsonSeed = parseSavedMockSchema({
      input: { text: JSON.stringify({ tables: preset.tables }) },
      settings: { seed: "settings-fallback-seed" },
    });
    expect(withoutJsonSeed.schema.seed).toBe("settings-fallback-seed");
  });

  it("parses raw SQL DDL and Prisma fallback payloads and enforces table/column/row caps", () => {
    const sqlParsed = parseSavedMockSchema({
      input: {
        text: `
          CREATE TABLE teams (id uuid PRIMARY KEY, company_name text NOT NULL);
          CREATE TABLE members (id serial PRIMARY KEY, team_id uuid REFERENCES teams(id), email text NOT NULL);
        `,
      },
      settings: { seed: "sql-seed-1" },
    });
    expect(sqlParsed.schema.seed).toBe("sql-seed-1");
    expect(sqlParsed.schema.tables.map((t) => t.name)).toEqual(["teams", "members"]);

    // Oversized schema cap test
    const hugeSchema = {
      seed: "caps-test",
      tables: Array.from({ length: MAX_API_TABLES + 5 }, (_, tIdx) => ({
        id: `t_${tIdx}`,
        name: `tbl_${tIdx}`,
        rowCount: tIdx === 0 ? 50_000 : 10,
        columns: Array.from({ length: MAX_API_COLUMNS_PER_TABLE + 8 }, (_, cIdx) => ({
          id: `c_${tIdx}_${cIdx}`,
          name: `col_${cIdx}`,
          generator: cIdx === 0 ? "auto_increment" : "integer",
          options: "1..100",
          nullPercent: 0,
          unique: cIdx === 0,
          primaryKey: cIdx === 0,
        })),
      })),
    };

    const capped = parseSavedMockSchema({
      input: { text: JSON.stringify(hugeSchema) },
      settings: {},
    });
    expect(capped.schema.tables).toHaveLength(MAX_API_TABLES);
    expect(capped.schema.tables[0].columns).toHaveLength(MAX_API_COLUMNS_PER_TABLE);
    expect(capped.schema.tables[0].rowCount).toBe(MAX_API_ROWS_PER_TABLE);
    expect(capped.cappedTables).toEqual(["tbl_0"]);
  });
});

describe("Live Mock REST API — Ancestor-Only Generation & DoS Hardening", () => {
  it("generates byte-for-byte identical rows for targetTableNames compared to full dataset while skipping unrelated tables & stats", () => {
    const base = getPresetById("saas-multi-tenant").schema;
    // Add an unrelated heavy table that should NOT be generated when targeting `projects`
    const schemaWithUnrelated = {
      ...base,
      tables: [
        ...base.tables,
        {
          id: "t_unrelated",
          name: "audit_logs",
          rowCount: 500,
          columns: [
            {
              id: "c_al_1",
              name: "id",
              generator: "uuid",
              options: "",
              nullPercent: 0,
              unique: true,
              primaryKey: true,
            },
            { id: "c_al_2", name: "message", generator: "sentence", options: "8..12", nullPercent: 0, unique: false },
          ],
        },
      ],
    };

    const full = generateDataset(schemaWithUnrelated);
    const targeted = generateDataset(schemaWithUnrelated, {
      targetTableNames: ["projects"],
      skipStats: true,
    });

    // `projects` depends on `organizations` and `users`, NOT `audit_logs`
    expect(targeted.tables.map((t) => t.tableName)).not.toContain("audit_logs");
    expect(targeted.tables.map((t) => t.tableName)).toContain("projects");

    for (const tbl of targeted.tables) {
      expect(tbl.stats).toEqual([]);
      const fullMatch = full.tables.find((ft) => ft.tableName === tbl.tableName);
      expect(fullMatch).toBeDefined();
      expect(JSON.stringify(tbl.rows)).toBe(JSON.stringify(fullMatch.rows));
    }
  });

  it("clamps maxRowsPerTable, pathological regexes, and extreme sentence/paragraph counts", () => {
    const rng = createPrng("dos-check");
    const maliciousRegex = "((((a{64}){64}){64}){64})";
    const start = performance.now();
    const out = generateFromRegex(maliciousRegex, rng);
    const elapsed = performance.now() - start;
    expect(out.length).toBeLessThanOrEqual(256);
    expect(elapsed).toBeLessThan(50);

    const deepParens = "(".repeat(200) + "abc" + ")".repeat(200);
    expect(generateFromRegex(deepParens, rng, 64).length).toBeLessThanOrEqual(64);

    const hostileSchema = {
      seed: "dos-schema",
      tables: [
        {
          id: "t1",
          name: "hostile",
          rowCount: 5000,
          columns: [
            {
              id: "c1",
              name: "id",
              generator: "auto_increment",
              options: "1, 1",
              nullPercent: 0,
              unique: true,
              primaryKey: true,
            },
            {
              id: "c2",
              name: "big_regex",
              generator: "regex",
              options: "([A-Z]{64}){64}",
              nullPercent: 0,
              unique: false,
            },
            { id: "c3", name: "big_sent", generator: "sentence", options: "500..1000", nullPercent: 0, unique: false },
            { id: "c4", name: "big_para", generator: "paragraph", options: "100..200", nullPercent: 0, unique: false },
          ],
        },
      ],
    };

    const ds = generateDataset(hostileSchema, {
      skipStats: true,
      maxRowsPerTable: 5,
      maxStringLength: 120,
    });
    expect(ds.tables[0].rows).toHaveLength(5);
    for (const row of ds.tables[0].rows) {
      expect(String(row.big_regex).length).toBeLessThanOrEqual(120);
      const wordCount = String(row.big_sent).trim().split(/\s+/).length;
      expect(wordCount).toBeLessThanOrEqual(50);
      const sentenceCount = String(row.big_para)
        .split(".")
        .filter((s) => s.trim().length > 0).length;
      expect(sentenceCount).toBeLessThanOrEqual(10);
    }
  });
});

describe("Live Mock REST API — Querying, DummyJSON Params, Projection & Formats", () => {
  const sampleTable = {
    id: "t_users",
    name: "users",
    rowCount: 5,
    columns: [
      {
        id: "c1",
        name: "id",
        generator: "auto_increment",
        options: "1, 1",
        nullPercent: 0,
        unique: true,
        primaryKey: true,
      },
      { id: "c2", name: "name", generator: "full_name", options: "", nullPercent: 0, unique: false },
      {
        id: "c3",
        name: "role",
        generator: "weighted_enum",
        options: "admin, member, owner",
        nullPercent: 0,
        unique: false,
      },
      { id: "c4", name: "age", generator: "integer", options: "20..60", nullPercent: 0, unique: false },
    ],
  };

  const sampleRows = [
    { id: 1, name: "Elena Chen", role: "admin", age: 34 },
    { id: 2, name: "Aarav Patel", role: "member", age: 9 },
    { id: 3, name: "Sofia Alvarez", role: "owner", age: 42 },
    { id: 4, name: "Liam Brooks", role: "member", age: 27 },
    { id: 5, name: "Nora Lindqvist", role: "admin", age: 100 },
  ];

  it("supports column filtering, DummyJSON key+value filtering, and ?q= full-text search", () => {
    const byCol = queryCollectionRows(sampleRows, sampleTable, new URLSearchParams("role=admin,owner"));
    expect(byCol.total).toBe(3);
    expect(byCol.items.map((r) => r.id)).toEqual([1, 3, 5]);

    const byKeyVal = queryCollectionRows(sampleRows, sampleTable, new URLSearchParams("key=role&value=member"));
    expect(byKeyVal.total).toBe(2);
    expect(byKeyVal.items.map((r) => r.id)).toEqual([2, 4]);

    const bySearch = queryCollectionRows(sampleRows, sampleTable, new URLSearchParams("q=alvarez"));
    expect(bySearch.total).toBe(1);
    expect(bySearch.items[0].id).toBe(3);
  });

  it("supports numeric-aware sorting via sortBy/sort/_sort and asc/desc order", () => {
    const asc = queryCollectionRows(sampleRows, sampleTable, new URLSearchParams("sortBy=age&order=asc"));
    expect(asc.items.map((r) => r.age)).toEqual([9, 27, 34, 42, 100]);

    const desc = queryCollectionRows(sampleRows, sampleTable, new URLSearchParams("_sort=age&_order=desc"));
    expect(desc.items.map((r) => r.age)).toEqual([100, 42, 34, 27, 9]);
  });

  it("supports DummyJSON skip+limit, limit=0 (all rows), and page+limit pagination", () => {
    const skipLimit = queryCollectionRows(sampleRows, sampleTable, new URLSearchParams("limit=2&skip=2"));
    expect(skipLimit.items.map((r) => r.id)).toEqual([3, 4]);
    expect(skipLimit.skip).toBe(2);
    expect(skipLimit.limit).toBe(2);
    expect(skipLimit.total).toBe(5);
    expect(skipLimit.totalPages).toBe(3);

    const pageLimit = queryCollectionRows(sampleRows, sampleTable, new URLSearchParams("page=2&limit=2"));
    expect(pageLimit.items.map((r) => r.id)).toEqual([3, 4]);
    expect(pageLimit.skip).toBe(2);
    expect(pageLimit.page).toBe(2);

    const allRows = queryCollectionRows(sampleRows, sampleTable, new URLSearchParams("limit=0"));
    expect(allRows.items).toHaveLength(5);
    expect(allRows.limit).toBe(5);
    expect(allRows.total).toBe(5);

    const clampedLimit = queryCollectionRows(sampleRows, sampleTable, new URLSearchParams("limit=9999"));
    expect(clampedLimit.limit).toBe(MAX_API_LIMIT);
  });

  it("supports comma-separated and repeated ?select= projection and DummyJSON/array/envelope formats", () => {
    const comma = queryCollectionRows(sampleRows, sampleTable, new URLSearchParams("select=id,name,invalid_col"));
    expect(comma.items[0]).toEqual({ id: 1, name: "Elena Chen" });

    const repeated = queryCollectionRows(sampleRows, sampleTable, new URLSearchParams("select=ID&select=role&limit=1"));
    expect(repeated.items[0]).toEqual({ id: 1, role: "admin" });

    const defaultObj = formatCollectionPayload("users", repeated);
    expect(defaultObj).toEqual({
      users: [{ id: 1, role: "admin" }],
      total: 5,
      skip: 0,
      limit: 1,
    });

    const rawArray = queryCollectionRows(sampleRows, sampleTable, new URLSearchParams("_format=array&limit=2"));
    expect(formatCollectionPayload("users", rawArray)).toHaveLength(2);
    expect(Array.isArray(formatCollectionPayload("users", rawArray))).toBe(true);

    const envelope = queryCollectionRows(sampleRows, sampleTable, new URLSearchParams("_envelope=1&limit=2"));
    const envPayload = formatCollectionPayload("users", envelope, { seed: "s1" });
    expect(envPayload.data).toHaveLength(2);
    expect(envPayload.meta).toMatchObject({ table: "users", total: 5, totalPages: 3, seed: "s1" });

    // Single-record select helper
    const cols = parseSelectColumns(sampleTable, new URLSearchParams("select=name,age"));
    expect(projectRowFields(sampleRows[0], cols)).toEqual({ name: "Elena Chen", age: 34 });
  });
});

describe("Live Mock REST API — Relational Lookups, Random, Mutations & Controls", () => {
  it("finds tables, primary keys, records by ID, random records, and parent FK relations", () => {
    const schema = getPresetById("saas-multi-tenant").schema;
    const orgs = findTableInSchema(schema, "ORGANIZATIONS");
    const users = findTableInSchema(schema, "users");
    expect(orgs?.name).toBe("organizations");
    expect(users?.name).toBe("users");

    const pk = getPrimaryKeyColumn(orgs);
    expect(pk?.name).toBe("id");

    const fk = findForeignKeyToParent(users, "organizations");
    expect(fk).not.toBeNull();
    expect(fk?.column.name).toBe("organization_id");
    expect(fk?.refColumn).toBe("id");

    const ds = generateDataset(schema, { targetTableNames: ["organizations"], skipStats: true });
    const rows = ds.tables[0].rows;
    const first = rows[0];
    expect(findRecordById(rows, pk.name, String(first.id))).toEqual(first);
    expect(findRecordById(rows, pk.name, "nonexistent-id")).toBeUndefined();

    const picked = pickRandomRecord(rows, () => 0.5);
    expect(picked).toEqual(rows[Math.floor(rows.length * 0.5)]);
  });

  it("simulates POST create, PATCH/PUT update, and DummyJSON DELETE with isDeleted + deletedOn", () => {
    const table = {
      id: "t_items",
      name: "items",
      rowCount: 10,
      columns: [
        {
          id: "c1",
          name: "id",
          generator: "auto_increment",
          options: "100, 5",
          nullPercent: 0,
          unique: true,
          primaryKey: true,
        },
        { id: "c2", name: "title", generator: "sentence", options: "3..5", nullPercent: 0, unique: false },
        {
          id: "c3",
          name: "status",
          generator: "weighted_enum",
          options: "open, closed",
          nullPercent: 0,
          unique: false,
        },
      ],
    };

    const invalidCreate = simulateCreateRecord(table, ["not-an-object"], "seed-1");
    expect(invalidCreate.ok).toBe(false);

    const created = simulateCreateRecord(table, { title: "Ship Mock API" }, "seed-1");
    expect(created.ok).toBe(true);
    if (created.ok) {
      expect(created.record.id).toBe(150); // 100 + 10 * 5
      expect(created.record.title).toBe("Ship Mock API");
      expect(["open", "closed"]).toContain(created.record.status);
    }

    const existing = { id: 105, title: "Original", status: "open" };

    const patched = simulateUpdateRecord(table, existing, { id: 999, status: "closed" }, false);
    expect(patched.ok).toBe(true);
    if (patched.ok) {
      expect(patched.record).toEqual({ id: 105, title: "Original", status: "closed" });
    }

    const replaced = simulateUpdateRecord(table, existing, { id: 999, title: "Replaced" }, true);
    expect(replaced.ok).toBe(true);
    if (replaced.ok) {
      expect(replaced.record).toEqual({ id: 105, title: "Replaced", status: null });
    }

    const fixedDate = new Date("2026-12-15T12:00:00.000Z");
    const deleted = simulateDeleteRecord(table, existing, fixedDate);
    expect(deleted).toEqual({
      id: 105,
      title: "Original",
      status: "open",
      isDeleted: true,
      deletedOn: "2026-12-15T12:00:00.000Z",
    });
  });

  it("clamps delay/_delay to MAX_API_DELAY_MS and allowlists _status", () => {
    expect(parseControlParams(new URLSearchParams("delay=99999"))).toEqual({
      delayMs: MAX_API_DELAY_MS,
      simulatedStatus: null,
    });
    expect(parseControlParams(new URLSearchParams("_delay=500&_status=503"))).toEqual({
      delayMs: 500,
      simulatedStatus: 503,
    });
    expect(parseControlParams(new URLSearchParams("_delay=-10&_status=418"))).toEqual({
      delayMs: 0,
      simulatedStatus: null,
    });
    expect(ALLOWED_SIMULATED_STATUSES.has(429)).toBe(true);
    expect(ALLOWED_SIMULATED_STATUSES.has(200)).toBe(false);
  });
});

describe("Live Mock REST API — Manifest, OpenAPI 3.0.3 & HTTP/CORS Helpers", () => {
  it("builds a complete API manifest and valid OpenAPI 3.0.3 spec with tables, relations, and query params", () => {
    const schema = getPresetById("saas-multi-tenant").schema;
    const manifest = buildApiManifest({
      slug: "AbCd123456",
      title: "SaaS Starter",
      visibility: "public",
      seed: schema.seed,
      baseUrl: "https://canopy.example.com/",
      schema,
      cappedTables: [],
    });

    expect(manifest.baseUrl).toBe("https://canopy.example.com/api/mock/AbCd123456");
    expect(manifest.openapiUrl).toBe("https://canopy.example.com/api/mock/AbCd123456/openapi.json");
    expect(manifest.tables).toHaveLength(3);
    const orgsManifest = manifest.tables.find((t) => t.name === "organizations");
    expect(orgsManifest?.endpoints.random).toBe("https://canopy.example.com/api/mock/AbCd123456/organizations/random");
    expect(orgsManifest?.relations.children.some((c) => c.childTable === "users")).toBe(true);

    const openapi = buildOpenApiSpec({
      slug: "AbCd123456",
      title: "SaaS Starter",
      seed: schema.seed,
      baseUrl: "https://canopy.example.com",
      schema,
    });

    expect(openapi.openapi).toBe("3.0.3");
    expect(openapi.servers[0].url).toBe("https://canopy.example.com/api/mock/AbCd123456");
    expect(openapi.paths["/organizations"]).toBeDefined();
    expect(openapi.paths["/organizations/random"]).toBeDefined();
    expect(openapi.paths["/organizations/search"]).toBeDefined();
    expect(openapi.paths["/organizations/add"]).toBeDefined();
    expect(openapi.paths["/organizations/{id}"]).toBeDefined();
    expect(openapi.paths["/organizations/{id}/users"]).toBeDefined();
    expect(openapi.components.schemas.Organizations).toBeDefined();
    expect(openapi.components.schemas.UsersListResponse).toBeDefined();
    expect(openapi.components.schemas.UsersDeleteResponse).toBeDefined();
    expect(openapi.components.parameters.SelectParam).toBeDefined();
    expect(openapi.components.parameters.SkipParam).toBeDefined();
    expect(openapi.components.parameters.DelayParam).toBeDefined();
  });

  it("attaches CORS headers on OPTIONS, JSON, error, and 429 responses and enforces safe JSON body size limits", async () => {
    for (const res of [
      mockOptionsResponse(),
      mockJsonResponse({ ok: true }),
      mockErrorResponse(404, "NOT_FOUND", "Missing"),
      mockRateLimitResponse(12),
    ]) {
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe(MOCK_API_CORS_HEADERS["Access-Control-Allow-Origin"]);
      expect(res.headers.get("Access-Control-Allow-Methods")).toContain("PATCH");
      expect(res.headers.get("Access-Control-Expose-Headers")).toContain("X-Total-Count");
    }

    expect(buildCacheControlHeader("public", "GET", false)).toContain("public, max-age=15");
    expect(buildCacheControlHeader("unlisted", "GET", false)).toContain("public, max-age=15");
    expect(buildCacheControlHeader("public", "GET", true)).toBe("no-store");
    expect(buildCacheControlHeader("private", "GET", false)).toBe("no-store");
    expect(buildCacheControlHeader("public", "POST", false)).toBe("no-store");

    // Oversized body returns 413 with CORS
    const oversized = new Request("https://canopy.example.com/api/mock/AbCd123456/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ payload: "x".repeat(MAX_API_BODY_BYTES + 128) }),
    });
    const tooLarge = await readJsonBodySafe(oversized);
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) {
      expect(tooLarge.response.status).toBe(413);
      expect(tooLarge.response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    }

    // Malformed JSON returns 400 with CORS
    const malformed = new Request("https://canopy.example.com/api/mock/AbCd123456/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad json",
    });
    const badRes = await readJsonBodySafe(malformed);
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) {
      expect(badRes.response.status).toBe(400);
      expect(badRes.response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    }
  });
});
