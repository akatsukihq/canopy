import { load as loadYaml, YAMLException } from "js-yaml";

import { ToolError } from "../../lib/tool-framework/run.ts";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS" | "TRACE";

export type OpenApiIssue = {
  readonly code: string;
  readonly path: string;
  readonly message: string;
  readonly isError: boolean;
};

export type OpenApiServer = {
  readonly url: string;
  readonly description?: string;
};

export type OpenApiTag = {
  readonly name: string;
  readonly description?: string;
};

export type OpenApiSecurityScheme = {
  readonly name: string;
  readonly type: string;
  readonly scheme?: string;
  readonly in?: string;
  readonly headerName?: string;
};

export type SchemaPropertyRow = {
  readonly name: string;
  readonly type: string;
  readonly required: boolean;
  readonly description?: string;
  readonly example?: string;
};

export type NormalizedMediaEntry = {
  readonly mediaType: string;
  readonly typeLabel: string;
  readonly properties: readonly SchemaPropertyRow[];
  readonly exampleJson: string;
};

export type NormalizedParameter = {
  readonly name: string;
  readonly in: string;
  readonly required: boolean;
  readonly type: string;
  readonly description?: string;
  readonly example?: string;
};

export type NormalizedRequestBody = {
  readonly required: boolean;
  readonly description?: string;
  readonly content: readonly NormalizedMediaEntry[];
};

export type NormalizedResponse = {
  readonly status: string;
  readonly description: string;
  readonly content: readonly NormalizedMediaEntry[];
};

export type NormalizedEndpoint = {
  readonly id: string;
  readonly method: HttpMethod;
  readonly path: string;
  readonly tags: readonly string[];
  readonly summary?: string;
  readonly description?: string;
  readonly operationId?: string;
  readonly deprecated: boolean;
  readonly parameters: readonly NormalizedParameter[];
  readonly requestBody: NormalizedRequestBody | null;
  readonly responses: readonly NormalizedResponse[];
  readonly security: readonly string[];
};

export type ParsedOpenApiDocument = {
  readonly formatLabel: "OpenAPI 3.1" | "OpenAPI 3.0" | "Swagger 2.0" | "Unknown";
  readonly specVersion: string;
  readonly title: string;
  readonly version: string;
  readonly description?: string;
  readonly servers: readonly OpenApiServer[];
  readonly tags: readonly OpenApiTag[];
  readonly securitySchemes: readonly OpenApiSecurityScheme[];
  readonly endpoints: readonly NormalizedEndpoint[];
  readonly schemaCount: number;
  readonly issues: readonly OpenApiIssue[];
};

type JsonObject = Record<string, unknown>;

const HTTP_METHODS: readonly Lowercase<HttpMethod>[] = [
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "options",
  "trace",
];

const VALID_PATH_ITEM_KEYS = new Set<string>([
  ...HTTP_METHODS,
  "$ref",
  "summary",
  "description",
  "servers",
  "parameters",
]);

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function unescapeJsonPointerSegment(segment: string): string {
  return segment.replaceAll("~1", "/").replaceAll("~0", "~");
}

function resolvePointer(
  root: JsonObject,
  ref: string,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  if (!ref.startsWith("#/")) {
    return ref === "#" ? { ok: true, value: root } : { ok: false };
  }
  const segments = ref.slice(2).split("/").map(unescapeJsonPointerSegment);

  let current: unknown = root;
  for (const segment of segments) {
    if (Array.isArray(current)) {
      const idx = Number(segment);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return { ok: false };
      current = current[idx];
    } else if (isObject(current) && Object.hasOwn(current, segment)) {
      current = current[segment];
    } else {
      return { ok: false };
    }
  }
  return { ok: true, value: current };
}

function derefObject(root: JsonObject, value: unknown, seen: Set<string> = new Set()): JsonObject | null {
  if (!isObject(value)) return null;
  if (typeof value.$ref === "string") {
    const ref = value.$ref;
    if (seen.has(ref)) return null;
    const resolved = resolvePointer(root, ref);
    if (!resolved.ok || !isObject(resolved.value)) return null;
    const nextSeen = new Set(seen);
    nextSeen.add(ref);
    const target = derefObject(root, resolved.value, nextSeen);
    if (!target) return null;
    const { $ref: _ignored, ...siblingOverrides } = value;
    return Object.keys(siblingOverrides).length > 0 ? { ...target, ...siblingOverrides } : target;
  }
  return value;
}

function validateRefs(root: JsonObject, node: unknown, currentPath: string, issues: OpenApiIssue[]): void {
  if (Array.isArray(node)) {
    node.forEach((item, index) => validateRefs(root, item, `${currentPath}[${index}]`, issues));
    return;
  }
  if (!isObject(node)) return;

  if (Object.hasOwn(node, "$ref")) {
    const ref = node.$ref;
    if (typeof ref !== "string" || !ref.trim()) {
      issues.push({
        code: "invalid-ref",
        path: `${currentPath}.$ref`,
        message: "$ref must be a non-empty string reference.",
        isError: true,
      });
    } else if (ref.startsWith("#")) {
      const resolved = resolvePointer(root, ref);
      if (!resolved.ok) {
        issues.push({
          code: "unresolved-ref",
          path: `${currentPath}.$ref`,
          message: `Unresolved $ref target "${ref}" does not exist in this document.`,
          isError: true,
        });
      }
    }
  }

  for (const [key, value] of Object.entries(node)) {
    if (key === "$ref") continue;
    const nextPath = currentPath ? `${currentPath}.${key}` : key;
    validateRefs(root, value, nextPath, issues);
  }
}

function schemaTypeLabel(root: JsonObject, rawSchema: unknown, seen: Set<string> = new Set()): string {
  if (!isObject(rawSchema)) return "any";
  if (typeof rawSchema.$ref === "string") {
    const refName = rawSchema.$ref.split("/").pop() ?? rawSchema.$ref;
    if (seen.has(rawSchema.$ref)) return refName;
    const nextSeen = new Set(seen);
    nextSeen.add(rawSchema.$ref);
    const resolved = derefObject(root, rawSchema, seen);
    if (!resolved) return refName;
    const inner = schemaTypeLabel(root, resolved, nextSeen);
    return inner === "object" ? refName : `${refName} (${inner})`;
  }
  const typeValue = rawSchema.type;
  const format = asString(rawSchema.format);
  if (Array.isArray(typeValue)) {
    return typeValue.map(String).join(" | ");
  }
  if (typeValue === "array") {
    const itemLabel = schemaTypeLabel(root, rawSchema.items, seen);
    return `array<${itemLabel}>`;
  }
  if (Array.isArray(rawSchema.enum) && rawSchema.enum.length > 0) {
    const base = typeof typeValue === "string" ? typeValue : "enum";
    const preview = rawSchema.enum
      .slice(0, 4)
      .map((item) => JSON.stringify(item))
      .join(" | ");
    return `${base} (${preview}${rawSchema.enum.length > 4 ? " | …" : ""})`;
  }
  if (Array.isArray(rawSchema.oneOf)) {
    return rawSchema.oneOf.map((branch) => schemaTypeLabel(root, branch, seen)).join(" | ");
  }
  if (Array.isArray(rawSchema.anyOf)) {
    return rawSchema.anyOf.map((branch) => schemaTypeLabel(root, branch, seen)).join(" | ");
  }
  if (Array.isArray(rawSchema.allOf)) {
    return rawSchema.allOf.map((branch) => schemaTypeLabel(root, branch, seen)).join(" & ");
  }
  if (typeof typeValue === "string") {
    return format ? `${typeValue} (${format})` : typeValue;
  }
  if (isObject(rawSchema.properties)) return "object";
  return "any";
}

function mergeSchema(root: JsonObject, rawSchema: unknown, seen: Set<string> = new Set()): JsonObject | null {
  const schema = derefObject(root, rawSchema, seen);
  if (!schema) return null;
  if (!Array.isArray(schema.allOf)) return schema;

  const mergedProps: JsonObject = {};
  const mergedRequired = new Set<string>();
  let mergedType = schema.type;

  for (const part of schema.allOf) {
    const resolvedPart = mergeSchema(root, part, seen);
    if (!resolvedPart) continue;
    if (resolvedPart.type && !mergedType) mergedType = resolvedPart.type;
    if (isObject(resolvedPart.properties)) {
      Object.assign(mergedProps, resolvedPart.properties);
    }
    if (Array.isArray(resolvedPart.required)) {
      for (const req of resolvedPart.required) {
        if (typeof req === "string") mergedRequired.add(req);
      }
    }
  }
  if (isObject(schema.properties)) {
    Object.assign(mergedProps, schema.properties);
  }
  if (Array.isArray(schema.required)) {
    for (const req of schema.required) {
      if (typeof req === "string") mergedRequired.add(req);
    }
  }

  return {
    ...schema,
    type: mergedType ?? "object",
    properties: mergedProps,
    required: [...mergedRequired],
  };
}

function extractSchemaProperties(
  root: JsonObject,
  rawSchema: unknown,
  prefix = "",
  depth = 0,
  seen: Set<string> = new Set(),
): SchemaPropertyRow[] {
  if (depth > 3) return [];
  if (isObject(rawSchema) && typeof rawSchema.$ref === "string") {
    if (seen.has(rawSchema.$ref)) return [];
    seen = new Set([...seen, rawSchema.$ref]);
  }
  const schema = mergeSchema(root, rawSchema, seen);
  if (!schema) return [];

  if (schema.type === "array" && schema.items) {
    return extractSchemaProperties(root, schema.items, prefix ? `${prefix}[]` : "[]", depth + 1, seen);
  }

  if (!isObject(schema.properties)) return [];

  const requiredSet = new Set<string>(
    Array.isArray(schema.required) ? schema.required.filter((item): item is string => typeof item === "string") : [],
  );

  const rows: SchemaPropertyRow[] = [];
  for (const [propName, propSchema] of Object.entries(schema.properties)) {
    const resolvedProp = derefObject(root, propSchema, seen);
    const fullName = prefix ? `${prefix}.${propName}` : propName;
    const exampleVal = resolvedProp?.example ?? resolvedProp?.default;
    rows.push({
      name: fullName,
      type: schemaTypeLabel(root, propSchema, seen),
      required: requiredSet.has(propName),
      description: asString(resolvedProp?.description),
      example:
        exampleVal !== undefined
          ? typeof exampleVal === "string"
            ? exampleVal
            : JSON.stringify(exampleVal)
          : undefined,
    });
    if (resolvedProp && isObject(resolvedProp.properties) && depth < 2) {
      rows.push(...extractSchemaProperties(root, propSchema, fullName, depth + 1, seen));
    }
  }
  return rows;
}

function sampleValueForSchema(
  root: JsonObject,
  rawSchema: unknown,
  fieldHint = "",
  depth = 0,
  seen: Set<string> = new Set(),
): unknown {
  if (depth > 5) return {};
  if (isObject(rawSchema) && typeof rawSchema.$ref === "string") {
    if (seen.has(rawSchema.$ref)) return "<circular>";
    seen = new Set([...seen, rawSchema.$ref]);
  }
  const schema = mergeSchema(root, rawSchema, seen);
  if (!schema) return null;

  if (schema.example !== undefined) return schema.example;
  if (Array.isArray(schema.examples) && schema.examples.length > 0) return schema.examples[0];
  if (schema.default !== undefined) return schema.default;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];

  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    return sampleValueForSchema(root, schema.oneOf[0], fieldHint, depth + 1, seen);
  }
  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
    return sampleValueForSchema(root, schema.anyOf[0], fieldHint, depth + 1, seen);
  }

  const primaryType = Array.isArray(schema.type)
    ? (schema.type.find((item) => item !== "null") ?? "string")
    : schema.type;

  if (primaryType === "object" || isObject(schema.properties)) {
    const out: JsonObject = {};
    if (isObject(schema.properties)) {
      for (const [key, propSchema] of Object.entries(schema.properties)) {
        out[key] = sampleValueForSchema(root, propSchema, key, depth + 1, seen);
      }
    } else if (isObject(schema.additionalProperties)) {
      out.key = sampleValueForSchema(root, schema.additionalProperties, "key", depth + 1, seen);
    }
    return out;
  }

  if (primaryType === "array") {
    return [sampleValueForSchema(root, schema.items, fieldHint, depth + 1, seen)];
  }
  if (primaryType === "integer") return typeof schema.minimum === "number" ? schema.minimum : 42;
  if (primaryType === "number") return typeof schema.minimum === "number" ? schema.minimum : 19.99;
  if (primaryType === "boolean") return true;

  const format = asString(schema.format);
  if (format === "date-time") return "2026-12-14T10:30:00Z";
  if (format === "date") return "2026-12-14";
  if (format === "email") return "ada@example.com";
  if (format === "uuid") return "550e8400-e29b-41d4-a716-446655440000";
  if (format === "uri" || format === "url") return "https://api.example.com/resource";

  const lower = fieldHint.toLowerCase();
  if (lower.includes("email")) return "ada@example.com";
  if (lower.includes("name")) return "Milo";
  if (lower.includes("id")) return "ord_1042";
  if (lower.includes("status")) return "available";
  if (lower.includes("url") || lower.includes("uri")) return "https://example.com";
  return "string";
}

function buildMediaEntry(root: JsonObject, mediaType: string, mediaObj: JsonObject): NormalizedMediaEntry {
  const schema = mediaObj.schema;
  let exampleValue: unknown = mediaObj.example;
  if (exampleValue === undefined && isObject(mediaObj.examples)) {
    const first = Object.values(mediaObj.examples)[0];
    const resolvedFirst = derefObject(root, first);
    if (resolvedFirst && resolvedFirst.value !== undefined) {
      exampleValue = resolvedFirst.value;
    }
  }
  if (exampleValue === undefined && schema !== undefined) {
    exampleValue = sampleValueForSchema(root, schema);
  }
  const exampleJson =
    exampleValue === undefined
      ? ""
      : typeof exampleValue === "string"
        ? exampleValue
        : JSON.stringify(exampleValue, null, 2);

  return {
    mediaType,
    typeLabel: schemaTypeLabel(root, schema),
    properties: extractSchemaProperties(root, schema),
    exampleJson,
  };
}

function normalizeParameter(root: JsonObject, rawParam: unknown): NormalizedParameter | null {
  const param = derefObject(root, rawParam);
  if (!param) return null;
  const name = asString(param.name);
  const location = asString(param.in);
  if (!name || !location) return null;

  const schemaObj = isObject(param.schema) ? param.schema : param;
  const exampleVal =
    param.example ?? (isObject(param.schema) ? (param.schema.example ?? param.schema.default) : param.default);

  return {
    name,
    in: location,
    required: location === "path" ? true : Boolean(param.required),
    type: schemaTypeLabel(root, schemaObj),
    description: asString(param.description),
    example:
      exampleVal !== undefined ? (typeof exampleVal === "string" ? exampleVal : JSON.stringify(exampleVal)) : undefined,
  };
}

function extractServers(root: JsonObject, isSwagger2: boolean): OpenApiServer[] {
  if (!isSwagger2 && Array.isArray(root.servers)) {
    const servers: OpenApiServer[] = [];
    for (const item of root.servers) {
      if (!isObject(item) || typeof item.url !== "string" || !item.url.trim()) continue;
      let url = item.url.trim();
      if (isObject(item.variables)) {
        for (const [varName, varDef] of Object.entries(item.variables)) {
          if (isObject(varDef) && typeof varDef.default === "string") {
            url = url.replaceAll(`{${varName}}`, varDef.default);
          }
        }
      }
      servers.push({ url, description: asString(item.description) });
    }
    if (servers.length > 0) return servers;
  }

  if (isSwagger2) {
    const host = asString(root.host);
    const basePath = asString(root.basePath) ?? "";
    const schemes = Array.isArray(root.schemes)
      ? root.schemes.filter((s): s is string => typeof s === "string")
      : ["https"];
    if (host) {
      return schemes.map((scheme) => ({
        url: `${scheme}://${host}${basePath.startsWith("/") || !basePath ? basePath : `/${basePath}`}`,
      }));
    }
    if (basePath) {
      return [{ url: `https://api.example.com${basePath.startsWith("/") ? basePath : `/${basePath}`}` }];
    }
  }

  return [{ url: "https://api.example.com", description: "Default base URL" }];
}

function extractSecuritySchemes(root: JsonObject, isSwagger2: boolean): OpenApiSecurityScheme[] {
  const rawSchemes = isSwagger2
    ? isObject(root.securityDefinitions)
      ? root.securityDefinitions
      : null
    : isObject(root.components) && isObject(root.components.securitySchemes)
      ? root.components.securitySchemes
      : null;

  if (!rawSchemes) return [];

  const schemes: OpenApiSecurityScheme[] = [];
  for (const [name, raw] of Object.entries(rawSchemes)) {
    const resolved = derefObject(root, raw);
    if (!resolved) continue;
    schemes.push({
      name,
      type: asString(resolved.type) ?? "unknown",
      scheme: asString(resolved.scheme),
      in: asString(resolved.in),
      headerName: asString(resolved.name),
    });
  }
  return schemes;
}

export function parseOpenApiDocument(rawInput: string): ParsedOpenApiDocument {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new ToolError(
      "empty-input",
      "OpenAPI or Swagger specification is empty.",
      "Paste an OpenAPI 3.x or Swagger 2.0 document in YAML or JSON, or load an example.",
    );
  }

  let parsed: unknown;
  try {
    parsed = loadYaml(trimmed);
  } catch (error) {
    if (error instanceof YAMLException) {
      const line = error.mark ? error.mark.line + 1 : undefined;
      const column = error.mark ? error.mark.column + 1 : undefined;
      const coord = line && column ? ` (line ${line}, column ${column})` : "";
      throw new ToolError(
        "invalid-syntax",
        `Could not parse YAML/JSON specification${coord}: ${error.reason || error.message}`,
        "Check indentation, quotes, colons, and brackets in your specification.",
        line && column ? { line, column } : undefined,
      );
    }
    throw new ToolError(
      "invalid-syntax",
      "Could not parse the specification as valid YAML or JSON.",
      "Verify that the document is valid OpenAPI YAML or JSON.",
    );
  }

  if (!isObject(parsed)) {
    throw new ToolError(
      "invalid-document",
      "Specification root must be a YAML or JSON object.",
      "An OpenAPI document starts with top-level keys such as openapi, info, and paths.",
    );
  }

  const root = parsed;
  const issues: OpenApiIssue[] = [];

  const openapiVersion = asString(root.openapi);
  const swaggerVersion = asString(root.swagger);
  let formatLabel: ParsedOpenApiDocument["formatLabel"] = "Unknown";
  let specVersion = "unknown";
  let isSwagger2 = false;

  if (openapiVersion) {
    specVersion = openapiVersion;
    if (/^3\.1(?:\.\d+)?(?:[-+].*)?$/.test(openapiVersion)) {
      formatLabel = "OpenAPI 3.1";
    } else if (/^3\.0(?:\.\d+)?(?:[-+].*)?$/.test(openapiVersion)) {
      formatLabel = "OpenAPI 3.0";
    } else {
      issues.push({
        code: "unsupported-version",
        path: "openapi",
        message: `Unrecognized OpenAPI version "${openapiVersion}". Expected 3.0.x or 3.1.x.`,
        isError: true,
      });
    }
  } else if (swaggerVersion) {
    specVersion = swaggerVersion;
    isSwagger2 = true;
    if (swaggerVersion === "2.0") {
      formatLabel = "Swagger 2.0";
    } else {
      issues.push({
        code: "unsupported-version",
        path: "swagger",
        message: `Unsupported Swagger version "${swaggerVersion}". Expected "2.0".`,
        isError: true,
      });
    }
  } else {
    issues.push({
      code: "missing-version",
      path: "root",
      message: 'Missing required "openapi" (3.0.x / 3.1.x) or "swagger" ("2.0") version field.',
      isError: true,
    });
  }

  let title = "Untitled API";
  let version = "0.0.0";
  let description: string | undefined;

  if (!isObject(root.info)) {
    issues.push({
      code: "missing-info",
      path: "info",
      message: 'Missing required top-level "info" object.',
      isError: true,
    });
  } else {
    const infoTitle = asString(root.info.title)?.trim();
    const infoVersion = asString(root.info.version)?.trim();
    description = asString(root.info.description);
    if (!infoTitle) {
      issues.push({
        code: "missing-info-title",
        path: "info.title",
        message: 'Missing required "info.title" field.',
        isError: true,
      });
    } else {
      title = infoTitle;
    }
    if (!infoVersion) {
      issues.push({
        code: "missing-info-version",
        path: "info.version",
        message: 'Missing required "info.version" field.',
        isError: true,
      });
    } else {
      version = infoVersion;
    }
  }

  validateRefs(root, root, "", issues);

  const rootTags: OpenApiTag[] = [];
  if (Array.isArray(root.tags)) {
    for (const item of root.tags) {
      if (isObject(item) && typeof item.name === "string" && item.name.trim()) {
        rootTags.push({ name: item.name.trim(), description: asString(item.description) });
      }
    }
  }

  const securitySchemes = extractSecuritySchemes(root, isSwagger2);
  const rootSecurity = Array.isArray(root.security)
    ? root.security.flatMap((entry) => (isObject(entry) ? Object.keys(entry) : []))
    : [];

  const endpoints: NormalizedEndpoint[] = [];
  const seenOperationIds = new Map<string, string>();

  if (!Object.hasOwn(root, "paths") || !isObject(root.paths)) {
    issues.push({
      code: "missing-paths",
      path: "paths",
      message: 'Missing required top-level "paths" object.',
      isError: true,
    });
  } else {
    const pathEntries = Object.entries(root.paths);
    if (pathEntries.length === 0) {
      issues.push({
        code: "empty-paths",
        path: "paths",
        message: '"paths" object defines no endpoints.',
        isError: false,
      });
    }

    for (const [pathKey, rawPathItem] of pathEntries) {
      if (!pathKey.startsWith("/")) {
        issues.push({
          code: "invalid-path-key",
          path: `paths.${pathKey}`,
          message: `Path "${pathKey}" must start with "/".`,
          isError: true,
        });
      }
      const pathItem = derefObject(root, rawPathItem);
      if (!pathItem) {
        issues.push({
          code: "invalid-path-item",
          path: `paths.${pathKey}`,
          message: `Path item for "${pathKey}" must be an object.`,
          isError: true,
        });
        continue;
      }

      const pathLevelParams = Array.isArray(pathItem.parameters) ? pathItem.parameters : [];

      for (const [itemKey, itemValue] of Object.entries(pathItem)) {
        if (itemKey.startsWith("x-")) continue;
        if (!VALID_PATH_ITEM_KEYS.has(itemKey)) {
          issues.push({
            code: "invalid-http-method",
            path: `paths.${pathKey}.${itemKey}`,
            message: `Invalid HTTP method or path field "${itemKey}" under "${pathKey}". Use lowercase HTTP methods (get, post, put, patch, delete, head, options, trace).`,
            isError: true,
          });
          continue;
        }
        if (!(HTTP_METHODS as readonly string[]).includes(itemKey)) continue;

        const method = itemKey.toUpperCase() as HttpMethod;
        const operation = isObject(itemValue) ? itemValue : null;
        if (!operation) {
          issues.push({
            code: "invalid-operation",
            path: `paths.${pathKey}.${itemKey}`,
            message: `Operation ${method} ${pathKey} must be an object.`,
            isError: true,
          });
          continue;
        }

        const operationId = asString(operation.operationId)?.trim();
        if (operationId) {
          const previous = seenOperationIds.get(operationId);
          if (previous) {
            issues.push({
              code: "duplicate-operation-id",
              path: `paths.${pathKey}.${itemKey}.operationId`,
              message: `Duplicate operationId "${operationId}" (already used by ${previous}).`,
              isError: true,
            });
          } else {
            seenOperationIds.set(operationId, `${method} ${pathKey}`);
          }
        }

        // Merge path-level and operation-level parameters
        const mergedParamMap = new Map<string, NormalizedParameter>();
        let swaggerBodyParam: JsonObject | null = null;
        const swaggerFormParams: NormalizedParameter[] = [];

        const opParams = Array.isArray(operation.parameters) ? operation.parameters : [];
        for (const rawParam of [...pathLevelParams, ...opParams]) {
          const resolvedParam = derefObject(root, rawParam);
          if (!resolvedParam) continue;
          if (isSwagger2 && resolvedParam.in === "body") {
            swaggerBodyParam = resolvedParam;
            continue;
          }
          const normalized = normalizeParameter(root, resolvedParam);
          if (!normalized) continue;
          if (isSwagger2 && normalized.in === "formData") {
            swaggerFormParams.push(normalized);
          }
          mergedParamMap.set(`${normalized.in}:${normalized.name}`, normalized);
        }

        const parameters = [...mergedParamMap.values()];

        // Check that path template variables are declared
        const templateMatches = pathKey.matchAll(/\{([^}]+)\}/g);
        for (const match of templateMatches) {
          const paramName = match[1];
          const declared = parameters.some((param) => param.in === "path" && param.name === paramName);
          if (!declared) {
            issues.push({
              code: "undeclared-path-param",
              path: `paths.${pathKey}.${itemKey}.parameters`,
              message: `Path parameter "{${paramName}}" in ${method} ${pathKey} is not declared with in: "path".`,
              isError: false,
            });
          }
        }

        // Request Body
        let requestBody: NormalizedRequestBody | null = null;
        if (!isSwagger2 && operation.requestBody !== undefined) {
          const resolvedBody = derefObject(root, operation.requestBody);
          if (resolvedBody && isObject(resolvedBody.content)) {
            const contentEntries: NormalizedMediaEntry[] = [];
            for (const [mediaType, rawMedia] of Object.entries(resolvedBody.content)) {
              if (!isObject(rawMedia)) continue;
              contentEntries.push(buildMediaEntry(root, mediaType, rawMedia));
            }
            requestBody = {
              required: Boolean(resolvedBody.required),
              description: asString(resolvedBody.description),
              content: contentEntries,
            };
          }
        } else if (isSwagger2 && swaggerBodyParam) {
          const consumes = Array.isArray(operation.consumes)
            ? operation.consumes
            : Array.isArray(root.consumes)
              ? root.consumes
              : ["application/json"];
          const mediaType = typeof consumes[0] === "string" ? consumes[0] : "application/json";
          requestBody = {
            required: Boolean(swaggerBodyParam.required),
            description: asString(swaggerBodyParam.description),
            content: [buildMediaEntry(root, mediaType, { schema: swaggerBodyParam.schema })],
          };
        } else if (isSwagger2 && swaggerFormParams.length > 0) {
          const exampleObj = Object.fromEntries(swaggerFormParams.map((p) => [p.name, p.example ?? "value"]));
          requestBody = {
            required: swaggerFormParams.some((p) => p.required),
            content: [
              {
                mediaType: "multipart/form-data",
                typeLabel: "object",
                properties: swaggerFormParams.map((p) => ({
                  name: p.name,
                  type: p.type,
                  required: p.required,
                  description: p.description,
                  example: p.example,
                })),
                exampleJson: JSON.stringify(exampleObj, null, 2),
              },
            ],
          };
        }

        // Responses
        const responses: NormalizedResponse[] = [];
        if (!isObject(operation.responses) || Object.keys(operation.responses).length === 0) {
          issues.push({
            code: "missing-responses",
            path: `paths.${pathKey}.${itemKey}.responses`,
            message: `Operation ${method} ${pathKey} is missing a non-empty "responses" object.`,
            isError: true,
          });
        } else {
          const defaultProduces = Array.isArray(operation.produces)
            ? operation.produces
            : Array.isArray(root.produces)
              ? root.produces
              : ["application/json"];

          for (const [status, rawResp] of Object.entries(operation.responses)) {
            const resolvedResp = derefObject(root, rawResp);
            if (!resolvedResp) continue;
            const respDesc = asString(resolvedResp.description) ?? "";
            const contentEntries: NormalizedMediaEntry[] = [];

            if (!isSwagger2 && isObject(resolvedResp.content)) {
              for (const [mediaType, rawMedia] of Object.entries(resolvedResp.content)) {
                if (!isObject(rawMedia)) continue;
                contentEntries.push(buildMediaEntry(root, mediaType, rawMedia));
              }
            } else if (isSwagger2 && resolvedResp.schema !== undefined) {
              const mediaType = typeof defaultProduces[0] === "string" ? defaultProduces[0] : "application/json";
              const examples = isObject(resolvedResp.examples) ? resolvedResp.examples[mediaType] : undefined;
              contentEntries.push(
                buildMediaEntry(root, mediaType, {
                  schema: resolvedResp.schema,
                  ...(examples !== undefined ? { example: examples } : {}),
                }),
              );
            }

            responses.push({
              status,
              description: respDesc,
              content: contentEntries,
            });
          }
        }

        const opTags = Array.isArray(operation.tags)
          ? operation.tags.filter((tag): tag is string => typeof tag === "string" && tag.trim().length > 0)
          : [];

        const opSecurity = Array.isArray(operation.security)
          ? operation.security.flatMap((entry) => (isObject(entry) ? Object.keys(entry) : []))
          : rootSecurity;

        endpoints.push({
          id: `${method}:${pathKey}`,
          method,
          path: pathKey,
          tags: opTags.length > 0 ? opTags : ["Untagged"],
          summary: asString(operation.summary),
          description: asString(operation.description),
          operationId,
          deprecated: Boolean(operation.deprecated),
          parameters,
          requestBody,
          responses,
          security: [...new Set(opSecurity)],
        });
      }
    }
  }

  const schemaSource = isSwagger2
    ? isObject(root.definitions)
      ? root.definitions
      : {}
    : isObject(root.components) && isObject(root.components.schemas)
      ? root.components.schemas
      : {};

  return {
    formatLabel,
    specVersion,
    title,
    version,
    description,
    servers: extractServers(root, isSwagger2),
    tags: rootTags,
    securitySchemes,
    endpoints,
    schemaCount: Object.keys(schemaSource).length,
    issues,
  };
}

function shellSingleQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

export function buildEndpointCurl(
  endpoint: NormalizedEndpoint,
  serverUrl: string,
  securitySchemes: readonly OpenApiSecurityScheme[],
): string {
  const base = serverUrl.replace(/\/+$/, "");
  let resolvedPath = endpoint.path;

  for (const param of endpoint.parameters) {
    if (param.in !== "path") continue;
    const fallback = param.type.includes("int") ? "101" : `sample_${param.name}`;
    const value = encodeURIComponent(param.example ?? fallback);
    resolvedPath = resolvedPath.replaceAll(`{${param.name}}`, value);
  }

  const queryParams = endpoint.parameters.filter((param) => param.in === "query");
  const queryString = queryParams
    .filter((param) => param.required || param.example !== undefined)
    .map((param) => {
      const value = param.example ?? (param.type.includes("int") ? "10" : "value");
      return `${encodeURIComponent(param.name)}=${encodeURIComponent(value)}`;
    })
    .join("&");

  const fullUrl = `${base}${resolvedPath}${queryString ? `?${queryString}` : ""}`;
  const lines: string[] = [];

  if (endpoint.method === "GET" && !endpoint.requestBody) {
    lines.push(`curl ${shellSingleQuote(fullUrl)}`);
  } else {
    lines.push(`curl -X ${endpoint.method} ${shellSingleQuote(fullUrl)}`);
  }

  lines.push(`  -H 'Accept: application/json'`);

  // Auth header hint from security scheme
  if (endpoint.security.length > 0) {
    const matched = securitySchemes.find((scheme) => endpoint.security.includes(scheme.name));
    if (matched) {
      if (matched.type === "http" && matched.scheme?.toLowerCase() === "bearer") {
        lines.push(`  -H 'Authorization: Bearer <YOUR_TOKEN>'`);
      } else if (matched.type === "http" && matched.scheme?.toLowerCase() === "basic") {
        lines.push(`  -u 'username:password'`);
      } else if (matched.type === "apiKey" && matched.in === "header" && matched.headerName) {
        lines.push(`  -H ${shellSingleQuote(`${matched.headerName}: <YOUR_API_KEY>`)}`);
      } else if (matched.type === "oauth2" || matched.type === "openIdConnect") {
        lines.push(`  -H 'Authorization: Bearer <YOUR_ACCESS_TOKEN>'`);
      }
    }
  }

  // Custom header params
  for (const param of endpoint.parameters) {
    if (param.in !== "header") continue;
    const val = param.example ?? `<${param.name}>`;
    lines.push(`  -H ${shellSingleQuote(`${param.name}: ${val}`)}`);
  }

  const primaryMedia = endpoint.requestBody?.content[0];
  if (primaryMedia) {
    lines.push(`  -H ${shellSingleQuote(`Content-Type: ${primaryMedia.mediaType}`)}`);
    if (primaryMedia.exampleJson) {
      lines.push(`  -d ${shellSingleQuote(primaryMedia.exampleJson)}`);
    }
  }

  return lines.join(" \\\n");
}
