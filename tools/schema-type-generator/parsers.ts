import { dump as dumpYaml, load as loadYaml } from "js-yaml";

import {
  singularize,
  toPascalCase,
  type EnumIR,
  type FieldIR,
  type FieldReferenceIR,
  type InputFormat,
  type InputFormatOption,
  type ModelIR,
  type PrimitiveKind,
  type SchemaIR,
  type TypeExpr,
} from "./ir.ts";

export interface ParseError {
  readonly message: string;
  readonly line?: number;
  readonly column?: number;
}

export type SyntaxLanguage = "json" | "yaml" | "sql";

export type ParseResult =
  | {
      readonly ok: true;
      readonly format: InputFormat;
      readonly syntaxLanguage: SyntaxLanguage;
      readonly ir: SchemaIR;
    }
  | {
      readonly ok: false;
      readonly format: InputFormat;
      readonly syntaxLanguage: SyntaxLanguage;
      readonly error: ParseError;
    };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const URL_RE = /^https?:\/\/[^\s/$.?#].[^\s]*$/i;
const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const STRING_SUBTYPES = new Set<PrimitiveKind>(["string", "uuid", "email", "url", "date", "datetime"]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function positionToLineColumn(source: string, position: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(position, source.length));
  let line = 1;
  let column = 1;
  for (let i = 0; i < clamped; i++) {
    if (source.charCodeAt(i) === 10) {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }
  return { line, column };
}

function extractJsonParseError(source: string, err: unknown): ParseError {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const lineColMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(rawMessage);
  if (lineColMatch) {
    return {
      message: rawMessage,
      line: Number(lineColMatch[1]),
      column: Number(lineColMatch[2]),
    };
  }
  const posMatch = /position\s+(\d+)/i.exec(rawMessage);
  if (posMatch) {
    const pos = Number(posMatch[1]);
    const loc = positionToLineColumn(source, pos);
    return {
      message: rawMessage,
      line: loc.line,
      column: loc.column,
    };
  }
  return { message: rawMessage };
}

function extractYamlParseError(err: unknown): ParseError {
  if (err && typeof err === "object" && "mark" in err) {
    const mark = (err as { mark?: { line?: number; column?: number }; reason?: string; message?: string }).mark;
    const reason = (err as { reason?: string; message?: string }).reason ?? (err as { message?: string }).message;
    return {
      message: reason ? `YAML syntax error: ${reason}` : "Invalid YAML input.",
      ...(typeof mark?.line === "number" ? { line: mark.line + 1 } : {}),
      ...(typeof mark?.column === "number" ? { column: mark.column + 1 } : {}),
    };
  }
  return { message: err instanceof Error ? err.message : String(err) };
}

function looksLikeSqlDdl(source: string): boolean {
  const stripped = stripSqlComments(source).trim();
  if (!stripped) return false;
  if (stripped.startsWith("{") || stripped.startsWith("[")) return false;
  return (
    /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMP(?:ORARY)?\s+)?(?:TABLE|TYPE)\b/i.test(stripped) ||
    /\bALTER\s+TABLE\b/i.test(stripped)
  );
}

function isOpenApiDocument(obj: Record<string, unknown>): boolean {
  if (typeof obj.openapi === "string" || typeof obj.swagger === "string") return true;
  if (isPlainRecord(obj.components) && isPlainRecord(obj.components.schemas)) return true;
  return false;
}

function isJsonSchemaDocument(obj: Record<string, unknown>): boolean {
  if (typeof obj.$schema === "string") return true;
  if (isPlainRecord(obj.$defs) || isPlainRecord(obj.definitions)) return true;
  const typeVal = obj.type;
  const hasSchemaType =
    (typeof typeVal === "string" &&
      ["object", "array", "string", "number", "integer", "boolean", "null"].includes(typeVal)) ||
    Array.isArray(typeVal);
  if (
    hasSchemaType &&
    (isPlainRecord(obj.properties) ||
      obj.items !== undefined ||
      Array.isArray(obj.oneOf) ||
      Array.isArray(obj.anyOf) ||
      Array.isArray(obj.allOf) ||
      Array.isArray(obj.enum) ||
      obj.additionalProperties !== undefined)
  ) {
    return true;
  }
  return false;
}

export function detectInputFormat(source: string): {
  readonly format: InputFormat;
  readonly syntaxLanguage: SyntaxLanguage;
} {
  const trimmed = source.trim();
  if (!trimmed) {
    return { format: "json", syntaxLanguage: "json" };
  }

  if (looksLikeSqlDdl(trimmed)) {
    return { format: "sql", syntaxLanguage: "sql" };
  }

  // Try strict JSON first
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isPlainRecord(parsed)) {
        if (isOpenApiDocument(parsed)) {
          return { format: "openapi", syntaxLanguage: "json" };
        }
        if (isJsonSchemaDocument(parsed)) {
          return { format: "json-schema", syntaxLanguage: "json" };
        }
      }
      return { format: "json", syntaxLanguage: "json" };
    } catch {
      // Malformed JSON: use lightweight heuristic so errors stay on the right format
      if (/"openapi"\s*:|"swagger"\s*:/.test(trimmed)) {
        return { format: "openapi", syntaxLanguage: "json" };
      }
      if (/"\$schema"\s*:|"\$defs"\s*:|"definitions"\s*:/.test(trimmed)) {
        return { format: "json-schema", syntaxLanguage: "json" };
      }
      return { format: "json", syntaxLanguage: "json" };
    }
  }

  // Try YAML (for OpenAPI 3.x YAML or YAML JSON Schema)
  try {
    const parsed: unknown = loadYaml(trimmed);
    if (isPlainRecord(parsed)) {
      if (isOpenApiDocument(parsed)) {
        return { format: "openapi", syntaxLanguage: "yaml" };
      }
      if (isJsonSchemaDocument(parsed)) {
        return { format: "json-schema", syntaxLanguage: "yaml" };
      }
    }
  } catch {
    if (/^\s*(?:openapi|swagger|components)\s*:/m.test(trimmed)) {
      return { format: "openapi", syntaxLanguage: "yaml" };
    }
    if (/^\s*(?:\$schema|\$defs|properties)\s*:/m.test(trimmed)) {
      return { format: "json-schema", syntaxLanguage: "yaml" };
    }
  }

  if (/^\s*(?:openapi|swagger)\s*:/m.test(trimmed)) {
    return { format: "openapi", syntaxLanguage: "yaml" };
  }

  return { format: "json", syntaxLanguage: "json" };
}

// ============================================================================
// Shared IR Type Helpers
// ============================================================================

function typeExprKey(expr: TypeExpr): string {
  switch (expr.kind) {
    case "primitive":
      return `p:${expr.primitive}`;
    case "ref":
      return `r:${expr.name}`;
    case "array":
      return `a:${typeExprKey(expr.item)}`;
    case "record":
      return `m:${expr.keyType}:${typeExprKey(expr.value)}`;
    case "literal":
      return `l:${typeof expr.value}:${String(expr.value)}`;
    case "inline-enum":
      return `e:${expr.values.map(String).join("|")}`;
    case "union":
      return `u:${expr.variants.map(typeExprKey).sort().join("|")}`;
    case "object":
      return `o:${expr.fields.map((f) => `${f.name}:${typeExprKey(f.type)}`).join(",")}`;
  }
}

function mergeTwoTypes(a: TypeExpr, b: TypeExpr): TypeExpr {
  if (typeExprKey(a) === typeExprKey(b)) return a;

  if (a.kind === "primitive" && a.primitive === "unknown") return b;
  if (b.kind === "primitive" && b.primitive === "unknown") return a;

  if (a.kind === "primitive" && b.kind === "primitive") {
    if (
      (a.primitive === "integer" && b.primitive === "number") ||
      (a.primitive === "number" && b.primitive === "integer")
    ) {
      return { kind: "primitive", primitive: "number" };
    }
    if (STRING_SUBTYPES.has(a.primitive) && STRING_SUBTYPES.has(b.primitive)) {
      return { kind: "primitive", primitive: "string" };
    }
  }

  if (a.kind === "array" && b.kind === "array") {
    return { kind: "array", item: mergeTwoTypes(a.item, b.item) };
  }

  const flatVariants: TypeExpr[] = [];
  const pushVariant = (expr: TypeExpr) => {
    if (expr.kind === "union") {
      for (const v of expr.variants) pushVariant(v);
      return;
    }
    for (let i = 0; i < flatVariants.length; i++) {
      const existing = flatVariants[i];
      if (typeExprKey(existing) === typeExprKey(expr)) return;
      if (existing.kind === "primitive" && expr.kind === "primitive") {
        if (
          (existing.primitive === "integer" && expr.primitive === "number") ||
          (existing.primitive === "number" && expr.primitive === "integer")
        ) {
          flatVariants[i] = { kind: "primitive", primitive: "number" };
          return;
        }
        if (STRING_SUBTYPES.has(existing.primitive) && STRING_SUBTYPES.has(expr.primitive)) {
          flatVariants[i] = { kind: "primitive", primitive: "string" };
          return;
        }
      }
    }
    flatVariants.push(expr);
  };

  pushVariant(a);
  pushVariant(b);

  if (flatVariants.length === 1) return flatVariants[0];
  return { kind: "union", variants: flatVariants };
}

function inferStringPrimitive(value: string): PrimitiveKind {
  if (UUID_RE.test(value)) return "uuid";
  if (EMAIL_RE.test(value)) return "email";
  if (URL_RE.test(value)) return "url";
  if (ISO_DATETIME_RE.test(value)) return "datetime";
  if (ISO_DATE_RE.test(value)) return "date";
  return "string";
}

function mapFormatString(format: unknown): PrimitiveKind | null {
  if (typeof format !== "string") return null;
  const f = format.trim().toLowerCase();
  if (f === "uuid" || f === "guid") return "uuid";
  if (f === "email" || f === "idn-email") return "email";
  if (f === "uri" || f === "url" || f === "iri" || f === "uri-reference") return "url";
  if (f === "date-time" || f === "datetime") return "datetime";
  if (f === "date") return "date";
  return null;
}

class NameAllocator {
  private readonly used = new Set<string>();

  reserve(preferred: string, fallback = "Model"): string {
    const base = toPascalCase(preferred, fallback);
    if (!this.used.has(base)) {
      this.used.add(base);
      return base;
    }
    let counter = 2;
    while (this.used.has(`${base}${counter}`)) {
      counter += 1;
    }
    const candidate = `${base}${counter}`;
    this.used.add(candidate);
    return candidate;
  }

  claimExact(name: string): string {
    if (!this.used.has(name)) {
      this.used.add(name);
      return name;
    }
    return this.reserve(name);
  }
}

// ============================================================================
// 1. JSON Parser (with rich primitive inference & array-of-objects merging)
// ============================================================================

export function parseJsonInput(source: string, rootName = "Root"): ParseResult {
  const trimmed = source.trim();
  if (!trimmed) {
    return {
      ok: false,
      format: "json",
      syntaxLanguage: "json",
      error: { message: "Input is empty. Paste JSON, JSON Schema, OpenAPI, or SQL DDL." },
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return {
      ok: false,
      format: "json",
      syntaxLanguage: "json",
      error: extractJsonParseError(trimmed, err),
    };
  }

  const cleanRootName = toPascalCase(rootName.trim() || "Root", "Root");
  const allocator = new NameAllocator();
  const models: ModelIR[] = [];
  const warnings: string[] = [];

  function inferMergedObjects(
    records: readonly Record<string, unknown>[],
    preferredName: string,
    isRoot: boolean,
  ): string {
    const modelName = allocator.reserve(preferredName, "Model");
    const fieldOrder: string[] = [];
    const fieldSamples = new Map<string, { presentCount: number; values: unknown[] }>();

    for (const rec of records) {
      for (const [key, value] of Object.entries(rec)) {
        let entry = fieldSamples.get(key);
        if (!entry) {
          entry = { presentCount: 0, values: [] };
          fieldSamples.set(key, entry);
          fieldOrder.push(key);
        }
        entry.presentCount += 1;
        entry.values.push(value);
      }
    }

    const total = records.length;
    const fields: FieldIR[] = [];

    for (const key of fieldOrder) {
      const sample = fieldSamples.get(key)!;
      const optional = sample.presentCount < total;
      let nullable = false;
      const nonNullValues: unknown[] = [];

      for (const v of sample.values) {
        if (v === null || v === undefined) {
          nullable = true;
        } else {
          nonNullValues.push(v);
        }
      }

      let fieldType: TypeExpr;
      if (nonNullValues.length === 0) {
        fieldType = { kind: "primitive", primitive: "unknown" };
      } else {
        fieldType = inferValueSet(nonNullValues, key);
      }

      fields.push({
        name: key,
        type: fieldType,
        optional,
        nullable,
      });
    }

    models.push({
      name: modelName,
      fields,
      ...(isRoot ? { isRoot: true } : {}),
    });
    return modelName;
  }

  function inferValueSet(values: readonly unknown[], hintName: string): TypeExpr {
    const objectValues: Record<string, unknown>[] = [];
    const arrayElements: unknown[] = [];
    let hasArray = false;
    const otherTypes: TypeExpr[] = [];

    for (const val of values) {
      if (val === null || val === undefined) continue;
      if (Array.isArray(val)) {
        hasArray = true;
        for (const item of val) {
          arrayElements.push(item);
        }
      } else if (isPlainRecord(val)) {
        objectValues.push(val);
      } else if (typeof val === "string") {
        otherTypes.push({ kind: "primitive", primitive: inferStringPrimitive(val) });
      } else if (typeof val === "number") {
        otherTypes.push({
          kind: "primitive",
          primitive: Number.isInteger(val) ? "integer" : "number",
        });
      } else if (typeof val === "boolean") {
        otherTypes.push({ kind: "primitive", primitive: "boolean" });
      } else {
        otherTypes.push({ kind: "primitive", primitive: "unknown" });
      }
    }

    const candidates: TypeExpr[] = [];

    if (objectValues.length > 0) {
      const refName = inferMergedObjects(objectValues, hintName, false);
      candidates.push({ kind: "ref", name: refName });
    }

    if (hasArray) {
      const nonNullItems = arrayElements.filter((el) => el !== null && el !== undefined);
      const hasNullItem = nonNullItems.length < arrayElements.length;
      let itemType: TypeExpr;
      if (nonNullItems.length === 0) {
        itemType = { kind: "primitive", primitive: "unknown" };
      } else {
        itemType = inferValueSet(nonNullItems, singularize(hintName));
      }
      if (hasNullItem) {
        // Keep clean item type and record warning for nullable array elements
        warnings.push(`Array "${hintName}" contains null elements.`);
      }
      candidates.push({ kind: "array", item: itemType });
    }

    for (const t of otherTypes) {
      candidates.push(t);
    }

    if (candidates.length === 0) {
      return { kind: "primitive", primitive: "unknown" };
    }

    return candidates.reduce((acc, cur) => mergeTwoTypes(acc, cur));
  }

  if (isPlainRecord(parsed)) {
    inferMergedObjects([parsed], cleanRootName, true);
  } else if (Array.isArray(parsed)) {
    const objectItems = parsed.filter(isPlainRecord);
    if (objectItems.length > 0 && objectItems.length === parsed.filter((x) => x !== null).length) {
      inferMergedObjects(objectItems, cleanRootName, true);
    } else {
      const itemType =
        parsed.length > 0
          ? inferValueSet(parsed, `${cleanRootName}Item`)
          : ({ kind: "primitive", primitive: "unknown" } as const);
      models.push({
        name: allocator.reserve(cleanRootName, "Root"),
        isRoot: true,
        fields: [
          {
            name: "items",
            type: { kind: "array", item: itemType },
            optional: false,
            nullable: false,
          },
        ],
      });
    }
  } else {
    const primType = inferValueSet([parsed], cleanRootName);
    models.push({
      name: allocator.reserve(cleanRootName, "Root"),
      isRoot: true,
      fields: [
        {
          name: "value",
          type: primType,
          optional: false,
          nullable: parsed === null,
        },
      ],
    });
  }

  // Place root model first, then nested models in discovery order
  const sortedModels = [...models].sort((a, b) => Number(Boolean(b.isRoot)) - Number(Boolean(a.isRoot)));

  return {
    ok: true,
    format: "json",
    syntaxLanguage: "json",
    ir: {
      rootName: sortedModels[0]?.name ?? cleanRootName,
      enums: [],
      models: sortedModels,
      warnings,
    },
  };
}

// ============================================================================
// 2 & 3. JSON Schema (Draft 7 / 2020-12) & OpenAPI 3.x Shared Schema Engine
// ============================================================================

interface SchemaBuildContext {
  readonly defsMap: Map<string, Record<string, unknown>>;
  readonly defNameMap: Map<string, string>;
  readonly allocator: NameAllocator;
  readonly enums: EnumIR[];
  readonly models: ModelIR[];
  readonly warnings: string[];
  readonly buildingRefs: Set<string>;
  readonly builtRefs: Set<string>;
}

function resolveRefKey(ref: string): string | null {
  const match = /^#\/(?:\$defs|definitions|components\/schemas)\/(.+)$/.exec(ref.trim());
  if (!match) return null;
  return decodeURIComponent(match[1].replace(/~1/g, "/").replace(/~0/g, "~"));
}

function isNullSchema(node: unknown): boolean {
  if (!isPlainRecord(node)) return false;
  return node.type === "null" || (Array.isArray(node.enum) && node.enum.length === 1 && node.enum[0] === null);
}

function extractSchemaNode(
  node: unknown,
  hintName: string,
  ctx: SchemaBuildContext,
): { type: TypeExpr; nullable: boolean } {
  if (!isPlainRecord(node)) {
    return { type: { kind: "primitive", primitive: "unknown" }, nullable: false };
  }

  // Handle $ref
  if (typeof node.$ref === "string") {
    const refKey = resolveRefKey(node.$ref);
    if (refKey && ctx.defsMap.has(refKey)) {
      const targetName = ensureDefBuilt(refKey, ctx);
      return {
        type: { kind: "ref", name: targetName },
        nullable: Boolean(node.nullable),
      };
    }
    const fallbackName = toPascalCase(node.$ref.split("/").pop() ?? hintName, "Ref");
    ctx.warnings.push(`Unresolved $ref "${node.$ref}" mapped to "${fallbackName}".`);
    return { type: { kind: "ref", name: fallbackName }, nullable: Boolean(node.nullable) };
  }

  let nullable = Boolean(node.nullable);

  // Handle anyOf / oneOf
  const unionList = Array.isArray(node.oneOf) ? node.oneOf : Array.isArray(node.anyOf) ? node.anyOf : null;

  if (unionList && unionList.length > 0) {
    const variants: TypeExpr[] = [];
    for (let i = 0; i < unionList.length; i++) {
      const branch = unionList[i];
      if (isNullSchema(branch)) {
        nullable = true;
        continue;
      }
      const extracted = extractSchemaNode(branch, `${hintName}Option${i + 1}`, ctx);
      if (extracted.nullable) nullable = true;
      variants.push(extracted.type);
    }
    if (variants.length === 0) {
      return { type: { kind: "primitive", primitive: "unknown" }, nullable: true };
    }
    if (variants.length === 1) {
      return { type: variants[0], nullable };
    }
    return { type: { kind: "union", variants }, nullable };
  }

  // Handle allOf composition (merge object schemas)
  if (Array.isArray(node.allOf) && node.allOf.length > 0) {
    const mergedProps: Record<string, unknown> = {};
    const mergedRequired = new Set<string>();
    let hasObjectBranch = false;

    for (const branch of node.allOf) {
      let resolved: unknown = branch;
      if (isPlainRecord(branch) && typeof branch.$ref === "string") {
        const refKey = resolveRefKey(branch.$ref);
        if (refKey && ctx.defsMap.has(refKey)) {
          resolved = ctx.defsMap.get(refKey);
        }
      }
      if (isPlainRecord(resolved)) {
        if (isPlainRecord(resolved.properties)) {
          hasObjectBranch = true;
          Object.assign(mergedProps, resolved.properties);
        }
        if (Array.isArray(resolved.required)) {
          for (const req of resolved.required) {
            if (typeof req === "string") mergedRequired.add(req);
          }
        }
      }
    }

    if (hasObjectBranch) {
      const modelName = buildObjectModel(
        {
          ...node,
          type: "object",
          properties: mergedProps,
          required: [...mergedRequired],
        },
        hintName,
        ctx,
        false,
      );
      return { type: { kind: "ref", name: modelName }, nullable };
    }
  }

  // Handle const
  if (node.const !== undefined) {
    if (node.const === null) {
      return { type: { kind: "primitive", primitive: "unknown" }, nullable: true };
    }
    if (typeof node.const === "string" || typeof node.const === "number" || typeof node.const === "boolean") {
      return { type: { kind: "literal", value: node.const }, nullable };
    }
  }

  // Handle enum
  if (Array.isArray(node.enum) && node.enum.length > 0) {
    const cleanValues: (string | number)[] = [];
    for (const item of node.enum) {
      if (item === null) {
        nullable = true;
      } else if (typeof item === "string" || typeof item === "number") {
        cleanValues.push(item);
      }
    }
    if (cleanValues.length > 0) {
      const enumName = ctx.allocator.reserve(hintName, "Enum");
      ctx.enums.push({
        name: enumName,
        values: cleanValues,
        ...(typeof node.description === "string" ? { description: node.description } : {}),
      });
      return { type: { kind: "ref", name: enumName }, nullable };
    }
  }

  // Normalize type (Draft 2020-12 / OAS 3.1 allows type: ["string", "null"])
  let primaryTypes: string[] = [];
  if (typeof node.type === "string") {
    primaryTypes = [node.type];
  } else if (Array.isArray(node.type)) {
    for (const t of node.type) {
      if (t === "null") nullable = true;
      else if (typeof t === "string") primaryTypes.push(t);
    }
  } else if (isPlainRecord(node.properties) || node.additionalProperties !== undefined) {
    primaryTypes = ["object"];
  } else if (node.items !== undefined) {
    primaryTypes = ["array"];
  }

  if (primaryTypes.length > 1) {
    const variants = primaryTypes.map((t) => extractSingleTypeNode({ ...node, type: t }, hintName, ctx));
    return { type: { kind: "union", variants }, nullable };
  }

  const singleType = primaryTypes[0];
  return {
    type: extractSingleTypeNode({ ...node, type: singleType }, hintName, ctx),
    nullable,
  };
}

function extractSingleTypeNode(node: Record<string, unknown>, hintName: string, ctx: SchemaBuildContext): TypeExpr {
  const t = typeof node.type === "string" ? node.type : "";
  const formatPrim = mapFormatString(node.format);

  if (t === "string") {
    return { kind: "primitive", primitive: formatPrim ?? "string" };
  }
  if (t === "integer") {
    return { kind: "primitive", primitive: "integer" };
  }
  if (t === "number") {
    return { kind: "primitive", primitive: "number" };
  }
  if (t === "boolean") {
    return { kind: "primitive", primitive: "boolean" };
  }
  if (t === "array") {
    const itemsNode = node.items;
    if (Array.isArray(itemsNode) && itemsNode.length > 0) {
      const variants = itemsNode.map(
        (item, idx) => extractSchemaNode(item, `${singularize(hintName)}${idx + 1}`, ctx).type,
      );
      return {
        kind: "array",
        item: variants.length === 1 ? variants[0] : { kind: "union", variants },
      };
    }
    if (isPlainRecord(itemsNode)) {
      const extracted = extractSchemaNode(itemsNode, singularize(hintName), ctx);
      return { kind: "array", item: extracted.type };
    }
    return { kind: "array", item: { kind: "primitive", primitive: "unknown" } };
  }
  if (t === "object" || isPlainRecord(node.properties) || node.additionalProperties !== undefined) {
    const hasProperties = isPlainRecord(node.properties) && Object.keys(node.properties).length > 0;
    if (!hasProperties && node.additionalProperties !== undefined && node.additionalProperties !== false) {
      if (node.additionalProperties === true) {
        return { kind: "record", keyType: "string", value: { kind: "primitive", primitive: "unknown" } };
      }
      if (isPlainRecord(node.additionalProperties)) {
        const val = extractSchemaNode(node.additionalProperties, `${hintName}Value`, ctx);
        return { kind: "record", keyType: "string", value: val.type };
      }
    }
    if (hasProperties) {
      const modelName = buildObjectModel(node, hintName, ctx, false);
      return { kind: "ref", name: modelName };
    }
    return { kind: "record", keyType: "string", value: { kind: "primitive", primitive: "unknown" } };
  }

  return { kind: "primitive", primitive: formatPrim ?? "unknown" };
}

function buildObjectModel(
  node: Record<string, unknown>,
  preferredName: string,
  ctx: SchemaBuildContext,
  isRoot: boolean,
  exactName?: string,
): string {
  const modelName = exactName ?? ctx.allocator.reserve(preferredName, "Model");
  const requiredSet = new Set<string>(
    Array.isArray(node.required) ? node.required.filter((x): x is string => typeof x === "string") : [],
  );
  const props = isPlainRecord(node.properties) ? node.properties : {};
  const fields: FieldIR[] = [];

  for (const [propName, propSchema] of Object.entries(props)) {
    const extracted = extractSchemaNode(propSchema, propName, ctx);
    const propRecord = isPlainRecord(propSchema) ? propSchema : {};
    const defaultVal =
      typeof propRecord.default === "string" ||
      typeof propRecord.default === "number" ||
      typeof propRecord.default === "boolean" ||
      propRecord.default === null
        ? propRecord.default
        : undefined;
    const description = typeof propRecord.description === "string" ? propRecord.description : undefined;

    fields.push({
      name: propName,
      type: extracted.type,
      optional: !requiredSet.has(propName),
      nullable: extracted.nullable,
      ...(defaultVal !== undefined ? { defaultValue: defaultVal } : {}),
      ...(description ? { description } : {}),
    });
  }

  ctx.models.push({
    name: modelName,
    fields,
    ...(typeof node.description === "string" ? { description: node.description } : {}),
    ...(isRoot ? { isRoot: true } : {}),
  });
  return modelName;
}

function ensureDefBuilt(defKey: string, ctx: SchemaBuildContext): string {
  const assignedName = ctx.defNameMap.get(defKey) ?? toPascalCase(defKey, "Model");
  if (ctx.builtRefs.has(defKey) || ctx.buildingRefs.has(defKey)) {
    return assignedName;
  }

  const defNode = ctx.defsMap.get(defKey);
  if (!defNode) return assignedName;

  ctx.buildingRefs.add(defKey);

  // Top-level enum definition
  if (Array.isArray(defNode.enum) && defNode.enum.length > 0) {
    const values = defNode.enum.filter((v): v is string | number => typeof v === "string" || typeof v === "number");
    if (values.length > 0) {
      ctx.enums.push({
        name: assignedName,
        values,
        ...(typeof defNode.description === "string" ? { description: defNode.description } : {}),
      });
      ctx.buildingRefs.delete(defKey);
      ctx.builtRefs.add(defKey);
      return assignedName;
    }
  }

  // Top-level allOf object composition
  if (Array.isArray(defNode.allOf) && defNode.allOf.length > 0) {
    const mergedProps: Record<string, unknown> = {};
    const mergedRequired = new Set<string>();
    for (const branch of defNode.allOf) {
      let resolved: unknown = branch;
      if (isPlainRecord(branch) && typeof branch.$ref === "string") {
        const refKey = resolveRefKey(branch.$ref);
        if (refKey && ctx.defsMap.has(refKey)) {
          ensureDefBuilt(refKey, ctx);
          resolved = ctx.defsMap.get(refKey);
        }
      }
      if (isPlainRecord(resolved)) {
        if (isPlainRecord(resolved.properties)) Object.assign(mergedProps, resolved.properties);
        if (Array.isArray(resolved.required)) {
          for (const r of resolved.required) {
            if (typeof r === "string") mergedRequired.add(r);
          }
        }
      }
    }
    buildObjectModel(
      { ...defNode, type: "object", properties: mergedProps, required: [...mergedRequired] },
      assignedName,
      ctx,
      false,
      assignedName,
    );
    ctx.buildingRefs.delete(defKey);
    ctx.builtRefs.add(defKey);
    return assignedName;
  }

  // Top-level object model
  if (isPlainRecord(defNode.properties) || defNode.type === "object") {
    buildObjectModel(defNode, assignedName, ctx, false, assignedName);
    ctx.buildingRefs.delete(defKey);
    ctx.builtRefs.add(defKey);
    return assignedName;
  }

  // Fallback wrapper for primitive/union/array alias definition
  const extracted = extractSchemaNode(defNode, assignedName, ctx);
  ctx.models.push({
    name: assignedName,
    ...(typeof defNode.description === "string" ? { description: defNode.description } : {}),
    fields: [
      {
        name: "value",
        type: extracted.type,
        optional: false,
        nullable: extracted.nullable,
      },
    ],
  });

  ctx.buildingRefs.delete(defKey);
  ctx.builtRefs.add(defKey);
  return assignedName;
}

function parseJsonOrYamlObject(
  source: string,
):
  | { ok: true; data: Record<string, unknown>; syntaxLanguage: "json" | "yaml" }
  | { ok: false; syntaxLanguage: "json" | "yaml"; error: ParseError } {
  const trimmed = source.trim();
  const startsJson = trimmed.startsWith("{") || trimmed.startsWith("[");
  if (startsJson) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (!isPlainRecord(parsed)) {
        return {
          ok: false,
          syntaxLanguage: "json",
          error: { message: "Expected a JSON object at the document root." },
        };
      }
      return { ok: true, data: parsed, syntaxLanguage: "json" };
    } catch (err) {
      return { ok: false, syntaxLanguage: "json", error: extractJsonParseError(trimmed, err) };
    }
  }

  try {
    const parsed: unknown = loadYaml(trimmed);
    if (!isPlainRecord(parsed)) {
      return {
        ok: false,
        syntaxLanguage: "yaml",
        error: { message: "Expected a YAML mapping object at the document root." },
      };
    }
    return { ok: true, data: parsed, syntaxLanguage: "yaml" };
  } catch (err) {
    return { ok: false, syntaxLanguage: "yaml", error: extractYamlParseError(err) };
  }
}

export function parseJsonSchemaInput(source: string, rootName = "Root"): ParseResult {
  const trimmed = source.trim();
  if (!trimmed) {
    return {
      ok: false,
      format: "json-schema",
      syntaxLanguage: "json",
      error: { message: "Input is empty. Paste a JSON Schema document." },
    };
  }

  const loaded = parseJsonOrYamlObject(trimmed);
  if (!loaded.ok) {
    return {
      ok: false,
      format: "json-schema",
      syntaxLanguage: loaded.syntaxLanguage,
      error: loaded.error,
    };
  }

  const doc = loaded.data;
  const effectiveRootName = toPascalCase(
    (rootName && rootName !== "Root" ? rootName : typeof doc.title === "string" ? doc.title : rootName) || "Root",
    "Root",
  );

  const allocator = new NameAllocator();
  const defsMap = new Map<string, Record<string, unknown>>();
  const defNameMap = new Map<string, string>();

  const rawDefs = isPlainRecord(doc.$defs) ? doc.$defs : isPlainRecord(doc.definitions) ? doc.definitions : {};

  // Reserve root name first if root has properties
  const rootHasOwnModel = isPlainRecord(doc.properties) || Array.isArray(doc.allOf);
  const rootModelName = rootHasOwnModel ? allocator.claimExact(effectiveRootName) : effectiveRootName;

  for (const [key, val] of Object.entries(rawDefs)) {
    if (isPlainRecord(val)) {
      defsMap.set(key, val);
      defNameMap.set(key, allocator.reserve(key, "Def"));
    }
  }

  const ctx: SchemaBuildContext = {
    defsMap,
    defNameMap,
    allocator,
    enums: [],
    models: [],
    warnings: [],
    buildingRefs: new Set(),
    builtRefs: new Set(),
  };

  // Build all definitions first so references resolve deterministically
  for (const key of defsMap.keys()) {
    ensureDefBuilt(key, ctx);
  }

  // Build root schema
  if (isPlainRecord(doc.properties)) {
    buildObjectModel(doc, rootModelName, ctx, true, rootModelName);
  } else if (Array.isArray(doc.allOf)) {
    const mergedProps: Record<string, unknown> = {};
    const mergedRequired = new Set<string>();
    for (const branch of doc.allOf) {
      let resolved: unknown = branch;
      if (isPlainRecord(branch) && typeof branch.$ref === "string") {
        const refKey = resolveRefKey(branch.$ref);
        if (refKey && ctx.defsMap.has(refKey)) resolved = ctx.defsMap.get(refKey);
      }
      if (isPlainRecord(resolved)) {
        if (isPlainRecord(resolved.properties)) Object.assign(mergedProps, resolved.properties);
        if (Array.isArray(resolved.required)) {
          for (const req of resolved.required) {
            if (typeof req === "string") mergedRequired.add(req);
          }
        }
      }
    }
    buildObjectModel(
      { ...doc, type: "object", properties: mergedProps, required: [...mergedRequired] },
      rootModelName,
      ctx,
      true,
      rootModelName,
    );
  } else if (doc.type === "array" && isPlainRecord(doc.items)) {
    const item = extractSchemaNode(doc.items, singularize(effectiveRootName), ctx);
    if (item.type.kind !== "ref") {
      ctx.models.push({
        name: allocator.reserve(effectiveRootName, "Root"),
        isRoot: true,
        fields: [{ name: "items", type: { kind: "array", item: item.type }, optional: false, nullable: item.nullable }],
      });
    }
  } else if (ctx.models.length === 0 && ctx.enums.length === 0) {
    const extracted = extractSchemaNode(doc, effectiveRootName, ctx);
    ctx.models.push({
      name: allocator.reserve(effectiveRootName, "Root"),
      isRoot: true,
      fields: [{ name: "value", type: extracted.type, optional: false, nullable: extracted.nullable }],
    });
  }

  const sortedModels = [...ctx.models].sort((a, b) => Number(Boolean(b.isRoot)) - Number(Boolean(a.isRoot)));

  return {
    ok: true,
    format: "json-schema",
    syntaxLanguage: loaded.syntaxLanguage,
    ir: {
      rootName: sortedModels[0]?.name ?? effectiveRootName,
      enums: ctx.enums,
      models: sortedModels,
      warnings: ctx.warnings,
    },
  };
}

export function parseOpenApiInput(source: string, rootName = "Root"): ParseResult {
  const trimmed = source.trim();
  if (!trimmed) {
    return {
      ok: false,
      format: "openapi",
      syntaxLanguage: "yaml",
      error: { message: "Input is empty. Paste an OpenAPI 3.x YAML or JSON specification." },
    };
  }

  const loaded = parseJsonOrYamlObject(trimmed);
  if (!loaded.ok) {
    return {
      ok: false,
      format: "openapi",
      syntaxLanguage: loaded.syntaxLanguage,
      error: loaded.error,
    };
  }

  const doc = loaded.data;
  const schemasObj =
    isPlainRecord(doc.components) && isPlainRecord(doc.components.schemas)
      ? doc.components.schemas
      : isPlainRecord(doc.definitions)
        ? doc.definitions
        : null;

  if (!schemasObj || Object.keys(schemasObj).length === 0) {
    return {
      ok: false,
      format: "openapi",
      syntaxLanguage: loaded.syntaxLanguage,
      error: {
        message: "No schemas found under components.schemas (OpenAPI 3.x) or definitions (Swagger 2.0).",
      },
    };
  }

  const allocator = new NameAllocator();
  const defsMap = new Map<string, Record<string, unknown>>();
  const defNameMap = new Map<string, string>();

  for (const [key, val] of Object.entries(schemasObj)) {
    if (isPlainRecord(val)) {
      defsMap.set(key, val);
      defNameMap.set(key, allocator.reserve(key, "Schema"));
    }
  }

  const ctx: SchemaBuildContext = {
    defsMap,
    defNameMap,
    allocator,
    enums: [],
    models: [],
    warnings: [],
    buildingRefs: new Set(),
    builtRefs: new Set(),
  };

  for (const key of defsMap.keys()) {
    ensureDefBuilt(key, ctx);
  }

  const resolvedRoot = ctx.models[ctx.models.length - 1]?.name ?? toPascalCase(rootName, "Root");

  return {
    ok: true,
    format: "openapi",
    syntaxLanguage: loaded.syntaxLanguage,
    ir: {
      rootName: resolvedRoot,
      enums: ctx.enums,
      models: ctx.models,
      warnings: ctx.warnings,
    },
  };
}

// ============================================================================
// 4. SQL DDL Parser (PostgreSQL / MySQL / SQLite)
// ============================================================================

function stripSqlComments(source: string): string {
  let out = "";
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let i = 0;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (inSingle) {
      out += ch;
      if (ch === "'" && next === "'") {
        out += next;
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      i += 1;
      continue;
    }
    if (inDouble) {
      out += ch;
      if (ch === '"') inDouble = false;
      i += 1;
      continue;
    }
    if (inBacktick) {
      out += ch;
      if (ch === "`") inBacktick = false;
      i += 1;
      continue;
    }

    if (ch === "-" && next === "-") {
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") out += "\n";
        i += 1;
      }
      i += 2;
      continue;
    }

    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === "`") inBacktick = true;

    out += ch;
    i += 1;
  }

  return out;
}

function unquoteSqlIdent(raw: string): string {
  const parts = raw.trim().split(".");
  const last = parts[parts.length - 1] ?? raw.trim();
  return last.replace(/^[`"\[]|[`"\]]$/g, "").trim();
}

function splitTopLevelCommas(body: string): string[] {
  const items: string[] = [];
  let current = "";
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (inSingle) {
      current += ch;
      if (ch === "'" && body[i + 1] === "'") {
        current += body[i + 1];
        i += 1;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      current += ch;
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inBacktick) {
      current += ch;
      if (ch === "`") inBacktick = false;
      continue;
    }

    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === "`") inBacktick = true;
    else if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);

    if (ch === "," && depth === 0) {
      if (current.trim()) items.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }

  if (current.trim()) items.push(current.trim());
  return items;
}

function extractBalancedParens(source: string, openIndex: number): { content: string; endIndex: number } | null {
  if (source[openIndex] !== "(") return null;
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;

  for (let i = openIndex; i < source.length; i++) {
    const ch = source[i];
    if (inSingle) {
      if (ch === "'" && source[i + 1] === "'") {
        i += 1;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inBacktick) {
      if (ch === "`") inBacktick = false;
      continue;
    }

    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === "`") inBacktick = true;
    else if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        return { content: source.slice(openIndex + 1, i), endIndex: i };
      }
    }
  }
  return null;
}

function parseSqlQuotedList(listText: string): string[] {
  const values: string[] = [];
  const regex = /'((?:''|[^'])*)'/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(listText)) !== null) {
    values.push(match[1].replace(/''/g, "'"));
  }
  return values;
}

function parseSqlDefault(raw: string): string | number | boolean | null {
  const trimmed = raw.trim();
  if (/^null$/i.test(trimmed)) return null;
  if (/^true$/i.test(trimmed)) return true;
  if (/^false$/i.test(trimmed)) return false;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  const strMatch = /^'((?:''|[^'])*)'(?:::[a-z0-9_ "]+)?$/i.exec(trimmed);
  if (strMatch) return strMatch[1].replace(/''/g, "'");
  return trimmed;
}

function mapSqlTypeToIR(
  rawType: string,
  enumLookup: Map<string, string>,
  allocator: NameAllocator,
  enums: EnumIR[],
  colHint: string,
): TypeExpr {
  const trimmed = rawType.trim();
  const isArray = /\[\]$/.test(trimmed);
  const withoutArray = isArray ? trimmed.replace(/\[\]$/, "").trim() : trimmed;

  // Inline MySQL ENUM('a', 'b')
  const inlineEnumMatch = /^enum\s*\(([\s\S]+)\)$/i.exec(withoutArray);
  if (inlineEnumMatch) {
    const values = parseSqlQuotedList(inlineEnumMatch[1]);
    if (values.length > 0) {
      const enumName = allocator.reserve(colHint, "Enum");
      enums.push({ name: enumName, values });
      const refExpr: TypeExpr = { kind: "ref", name: enumName };
      return isArray ? { kind: "array", item: refExpr } : refExpr;
    }
  }

  const baseType = unquoteSqlIdent(withoutArray.replace(/\([^)]*\)/g, "").trim()).toLowerCase();

  // Check declared enum types first
  const enumRef = enumLookup.get(baseType);
  if (enumRef) {
    const refExpr: TypeExpr = { kind: "ref", name: enumRef };
    return isArray ? { kind: "array", item: refExpr } : refExpr;
  }

  let baseExpr: TypeExpr;
  if (baseType === "uuid" || baseType === "uniqueidentifier") {
    baseExpr = { kind: "primitive", primitive: "uuid" };
  } else if (
    /^(?:tinyint|smallint|mediumint|int|int2|int4|int8|integer|bigint|serial|smallserial|bigserial)(?:\s+unsigned)?$/.test(
      baseType,
    )
  ) {
    baseExpr = { kind: "primitive", primitive: "integer" };
  } else if (/^(?:numeric|decimal|real|float|float4|float8|double|double\s+precision|money)$/.test(baseType)) {
    baseExpr = { kind: "primitive", primitive: "number" };
  } else if (/^(?:bool|boolean)$/.test(baseType)) {
    baseExpr = { kind: "primitive", primitive: "boolean" };
  } else if (
    /^(?:timestamp|timestamptz|datetime|datetime2|timestamp\s+with\s+time\s+zone|timestamp\s+without\s+time\s+zone)$/.test(
      baseType,
    )
  ) {
    baseExpr = { kind: "primitive", primitive: "datetime" };
  } else if (baseType === "date") {
    baseExpr = { kind: "primitive", primitive: "date" };
  } else if (baseType === "json" || baseType === "jsonb") {
    baseExpr = { kind: "record", keyType: "string", value: { kind: "primitive", primitive: "unknown" } };
  } else if (
    /^(?:varchar|nvarchar|char|nchar|character|character\s+varying|text|tinytext|mediumtext|longtext|citext|clob|inet|cidr|macaddr|time|timetz|interval)$/.test(
      baseType,
    )
  ) {
    baseExpr = { kind: "primitive", primitive: "string" };
  } else {
    baseExpr = { kind: "primitive", primitive: "string" };
  }

  return isArray ? { kind: "array", item: baseExpr } : baseExpr;
}

interface RawSqlColumn {
  name: string;
  type: TypeExpr;
  primaryKey: boolean;
  notNull: boolean;
  unique: boolean;
  defaultValue?: string | number | boolean | null;
  references?: { table: string; column: string; onDelete?: string };
}

interface RawSqlTable {
  rawName: string;
  modelName: string;
  columns: RawSqlColumn[];
}

export function parseSqlDdlInput(source: string, rootName = "Root"): ParseResult {
  const trimmed = source.trim();
  if (!trimmed) {
    return {
      ok: false,
      format: "sql",
      syntaxLanguage: "sql",
      error: { message: "Input is empty. Paste SQL DDL (CREATE TABLE / CREATE TYPE)." },
    };
  }

  const cleaned = stripSqlComments(trimmed);
  const allocator = new NameAllocator();
  const enums: EnumIR[] = [];
  const enumLookup = new Map<string, string>();
  const warnings: string[] = [];

  // 1. Parse CREATE TYPE ... AS ENUM (...)
  const enumRe = /CREATE\s+TYPE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"\[\]\w.]+)\s+AS\s+ENUM\s*\(([\s\S]*?)\)\s*;/gi;
  let enumMatch: RegExpExecArray | null;
  while ((enumMatch = enumRe.exec(cleaned)) !== null) {
    const rawEnumName = unquoteSqlIdent(enumMatch[1]);
    const values = parseSqlQuotedList(enumMatch[2]);
    if (values.length > 0) {
      const enumModelName = allocator.reserve(rawEnumName, "Enum");
      enums.push({ name: enumModelName, values });
      enumLookup.set(rawEnumName.toLowerCase(), enumModelName);
    }
  }

  // 2. Parse CREATE TABLE ... (...)
  const rawTables: RawSqlTable[] = [];
  const tableNameToModel = new Map<string, string>();
  const createTableRe = /CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"\[\]\w.]+)\s*\(/gi;

  let tableMatch: RegExpExecArray | null;
  while ((tableMatch = createTableRe.exec(cleaned)) !== null) {
    const rawTableName = unquoteSqlIdent(tableMatch[1]);
    const openParenIdx = tableMatch.index + tableMatch[0].length - 1;
    const extracted = extractBalancedParens(cleaned, openParenIdx);
    if (!extracted) {
      const loc = positionToLineColumn(cleaned, openParenIdx);
      return {
        ok: false,
        format: "sql",
        syntaxLanguage: "sql",
        error: {
          message: `Unclosed parenthesis in CREATE TABLE "${rawTableName}".`,
          line: loc.line,
          column: loc.column,
        },
      };
    }

    const modelName = allocator.reserve(singularize(rawTableName), "Table");
    tableNameToModel.set(rawTableName.toLowerCase(), modelName);

    const clauses = splitTopLevelCommas(extracted.content);
    const columns: RawSqlColumn[] = [];
    const tablePks: string[] = [];
    const tableUniques: string[] = [];
    const tableFks: { column: string; refTable: string; refColumn: string; onDelete?: string }[] = [];

    for (const clause of clauses) {
      const upper = clause.trim().toUpperCase();
      if (!upper) continue;

      // Table-level constraints
      const pkMatch = /^(?:CONSTRAINT\s+[`"\[\]\w]+\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)/i.exec(clause);
      if (pkMatch) {
        for (const col of pkMatch[1].split(",")) {
          tablePks.push(unquoteSqlIdent(col).toLowerCase());
        }
        continue;
      }

      const fkMatch =
        /^(?:CONSTRAINT\s+[`"\[\]\w]+\s+)?FOREIGN\s+KEY\s*\(([^)]+)\)\s+REFERENCES\s+([`"\[\]\w.]+)\s*\(([^)]+)\)(?:\s+ON\s+DELETE\s+(CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION))?/i.exec(
          clause,
        );
      if (fkMatch) {
        const fromCol = unquoteSqlIdent(fkMatch[1].split(",")[0]).toLowerCase();
        const refTable = unquoteSqlIdent(fkMatch[2]);
        const refCol = unquoteSqlIdent(fkMatch[3].split(",")[0]);
        tableFks.push({
          column: fromCol,
          refTable,
          refColumn: refCol,
          ...(fkMatch[4] ? { onDelete: fkMatch[4].toUpperCase() } : {}),
        });
        continue;
      }

      const uniqueKeyMatch =
        /^(?:CONSTRAINT\s+[`"\[\]\w]+\s+)?UNIQUE(?:\s+(?:KEY|INDEX))?(?:\s+[`"\[\]\w]+)?\s*\(([^)]+)\)/i.exec(clause);
      if (uniqueKeyMatch) {
        const cols = uniqueKeyMatch[1].split(",").map((c) => unquoteSqlIdent(c).toLowerCase());
        if (cols.length === 1) tableUniques.push(cols[0]);
        continue;
      }

      if (/^(?:CONSTRAINT\s+[`"\[\]\w]+\s+)?(?:CHECK|INDEX|KEY|FULLTEXT|SPATIAL|EXCLUDE)\b/i.test(clause)) {
        continue;
      }

      // Column definition: <name> <type...> [constraints...]
      const colNameMatch = /^([`"\[]?[A-Za-z_][\w$]*[`"\]]?)\s+([\s\S]+)$/.exec(clause);
      if (!colNameMatch) continue;

      const colName = unquoteSqlIdent(colNameMatch[1]);
      const rest = colNameMatch[2].trim();

      // Match SQL type (handles multi-word types like "character varying(120)", "double precision", "timestamp with time zone", "numeric(10, 2)", "enum('a','b')", "text[]")
      const typeMatch =
        /^((?:character\s+varying|double\s+precision|timestamp\s+with(?:out)?\s+time\s+zone|time\s+with(?:out)?\s+time\s+zone|enum\s*\([^)]*\)|[`"\[\]\w.]+(?:\s*\([^)]*\))?(?:\s+unsigned)?)(?:\[\])?)/i.exec(
          rest,
        );
      if (!typeMatch) continue;

      const rawColType = typeMatch[1];
      const constraintsStr = rest.slice(typeMatch[0].length);

      const primaryKey = /\bPRIMARY\s+KEY\b/i.test(constraintsStr);
      const notNull = primaryKey || /\bNOT\s+NULL\b/i.test(constraintsStr);
      const unique = /\bUNIQUE\b/i.test(constraintsStr);

      let defaultValue: string | number | boolean | null | undefined;
      const defaultMatch = /\bDEFAULT\s+((?:'(?:''|[^'])*'(?:::[a-z0-9_ "]+)?)|[a-zA-Z_][\w]*\([^)]*\)|[^\s,]+)/i.exec(
        constraintsStr,
      );
      if (defaultMatch) {
        defaultValue = parseSqlDefault(defaultMatch[1]);
      }

      let references: { table: string; column: string; onDelete?: string } | undefined;
      const refMatch =
        /\bREFERENCES\s+([`"\[\]\w.]+)\s*\(([^)]+)\)(?:\s+ON\s+DELETE\s+(CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION))?/i.exec(
          constraintsStr,
        );
      if (refMatch) {
        references = {
          table: unquoteSqlIdent(refMatch[1]),
          column: unquoteSqlIdent(refMatch[2].split(",")[0]),
          ...(refMatch[3] ? { onDelete: refMatch[3].toUpperCase() } : {}),
        };
      }

      const irType = mapSqlTypeToIR(rawColType, enumLookup, allocator, enums, `${rawTableName}_${colName}`);
      columns.push({
        name: colName,
        type: irType,
        primaryKey,
        notNull,
        unique,
        ...(defaultValue !== undefined ? { defaultValue } : {}),
        ...(references ? { references } : {}),
      });
    }

    // Apply table-level constraints
    for (const pkCol of tablePks) {
      const col = columns.find((c) => c.name.toLowerCase() === pkCol);
      if (col) {
        col.primaryKey = true;
        col.notNull = true;
      }
    }
    for (const uqCol of tableUniques) {
      const col = columns.find((c) => c.name.toLowerCase() === uqCol);
      if (col) col.unique = true;
    }
    for (const fk of tableFks) {
      const col = columns.find((c) => c.name.toLowerCase() === fk.column);
      if (col && !col.references) {
        col.references = {
          table: fk.refTable,
          column: fk.refColumn,
          ...(fk.onDelete ? { onDelete: fk.onDelete } : {}),
        };
      }
    }

    rawTables.push({ rawName: rawTableName, modelName, columns });
    createTableRe.lastIndex = extracted.endIndex + 1;
  }

  // 3. Parse ALTER TABLE ... ADD [CONSTRAINT ...] FOREIGN KEY (...) REFERENCES ...
  const alterFkRe =
    /ALTER\s+TABLE\s+(?:ONLY\s+)?([`"\[\]\w.]+)\s+ADD\s+(?:CONSTRAINT\s+[`"\[\]\w]+\s+)?FOREIGN\s+KEY\s*\(([^)]+)\)\s+REFERENCES\s+([`"\[\]\w.]+)\s*\(([^)]+)\)(?:\s+ON\s+DELETE\s+(CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION))?/gi;
  let alterMatch: RegExpExecArray | null;
  while ((alterMatch = alterFkRe.exec(cleaned)) !== null) {
    const tblName = unquoteSqlIdent(alterMatch[1]).toLowerCase();
    const colName = unquoteSqlIdent(alterMatch[2].split(",")[0]).toLowerCase();
    const refTable = unquoteSqlIdent(alterMatch[3]);
    const refCol = unquoteSqlIdent(alterMatch[4].split(",")[0]);
    const target = rawTables.find((t) => t.rawName.toLowerCase() === tblName);
    const col = target?.columns.find((c) => c.name.toLowerCase() === colName);
    if (col && !col.references) {
      col.references = {
        table: refTable,
        column: refCol,
        ...(alterMatch[5] ? { onDelete: alterMatch[5].toUpperCase() } : {}),
      };
    }
  }

  if (rawTables.length === 0 && enums.length === 0) {
    return {
      ok: false,
      format: "sql",
      syntaxLanguage: "sql",
      error: {
        message: "No CREATE TABLE or CREATE TYPE AS ENUM statements found in SQL input.",
        line: 1,
        column: 1,
      },
    };
  }

  const models: ModelIR[] = rawTables.map((tbl, idx) => ({
    name: tbl.modelName,
    ...(idx === 0 ? { isRoot: true } : {}),
    fields: tbl.columns.map((col): FieldIR => {
      const nullable = !col.notNull && !col.primaryKey;
      let ref: FieldReferenceIR | undefined;
      if (col.references) {
        const mappedModel =
          tableNameToModel.get(col.references.table.toLowerCase()) ??
          toPascalCase(singularize(col.references.table), "Model");
        ref = {
          model: mappedModel,
          field: col.references.column,
          ...(col.references.onDelete ? { onDelete: col.references.onDelete } : {}),
        };
      }
      return {
        name: col.name,
        type: col.type,
        optional: nullable,
        nullable,
        ...(col.defaultValue !== undefined ? { defaultValue: col.defaultValue } : {}),
        ...(col.primaryKey ? { primaryKey: true } : {}),
        ...(col.unique ? { unique: true } : {}),
        ...(ref ? { references: ref } : {}),
      };
    }),
  }));

  return {
    ok: true,
    format: "sql",
    syntaxLanguage: "sql",
    ir: {
      rootName: models[0]?.name ?? toPascalCase(rootName, "Root"),
      enums,
      models,
      warnings,
    },
  };
}

// ============================================================================
// Unified Parse Entrypoint + Source Formatter
// ============================================================================

export function parseInput(source: string, formatOption: InputFormatOption = "auto", rootName = "Root"): ParseResult {
  const detected = detectInputFormat(source);
  const chosenFormat: InputFormat = formatOption === "auto" ? detected.format : formatOption;

  switch (chosenFormat) {
    case "json":
      return parseJsonInput(source, rootName);
    case "json-schema":
      return parseJsonSchemaInput(source, rootName);
    case "openapi":
      return parseOpenApiInput(source, rootName);
    case "sql":
      return parseSqlDdlInput(source, rootName);
  }
}

export function formatSourceInput(
  source: string,
  format: InputFormat,
  syntaxLanguage: SyntaxLanguage,
): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly message: string } {
  const trimmed = source.trim();
  if (!trimmed) return { ok: false, message: "Nothing to format." };

  if (format === "sql" || syntaxLanguage === "sql") {
    const normalized = trimmed
      .replace(/\r\n/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n");
    return { ok: true, text: normalized };
  }

  if (syntaxLanguage === "yaml") {
    try {
      const parsed = loadYaml(trimmed);
      const formatted = dumpYaml(parsed, { indent: 2, lineWidth: 100, noRefs: true });
      return { ok: true, text: formatted.trimEnd() };
    } catch (err) {
      return { ok: false, message: extractYamlParseError(err).message };
    }
  }

  try {
    const parsed = JSON.parse(trimmed);
    return { ok: true, text: JSON.stringify(parsed, null, 2) };
  } catch (err) {
    return { ok: false, message: extractJsonParseError(trimmed, err).message };
  }
}
