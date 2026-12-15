import {
  DEFAULT_GENERATOR_OPTIONS,
  toCamelCase,
  toPascalCase,
  toSnakeCase,
  toUpperSnakeCase,
  transformFieldName,
  type EnumIR,
  type FieldIR,
  type GeneratorOptions,
  type ModelIR,
  type OutputTarget,
  type PrimitiveKind,
  type SchemaIR,
  type TypeExpr,
} from "./ir.ts";

export function resolveGeneratorOptions(partial?: Partial<GeneratorOptions>): GeneratorOptions {
  return {
    rootName: partial?.rootName?.trim() ? partial.rootName.trim() : DEFAULT_GENERATOR_OPTIONS.rootName,
    namingStyle:
      partial?.namingStyle === "camelCase" ||
      partial?.namingStyle === "snake_case" ||
      partial?.namingStyle === "preserve"
        ? partial.namingStyle
        : DEFAULT_GENERATOR_OPTIONS.namingStyle,
    optionality:
      partial?.optionality === "all-optional" ||
      partial?.optionality === "all-required" ||
      partial?.optionality === "infer"
        ? partial.optionality
        : DEFAULT_GENERATOR_OPTIONS.optionality,
    tsStyle:
      partial?.tsStyle === "type" || partial?.tsStyle === "interface"
        ? partial.tsStyle
        : DEFAULT_GENERATOR_OPTIONS.tsStyle,
    readonly: typeof partial?.readonly === "boolean" ? partial.readonly : DEFAULT_GENERATOR_OPTIONS.readonly,
    exportKeyword:
      typeof partial?.exportKeyword === "boolean" ? partial.exportKeyword : DEFAULT_GENERATOR_OPTIONS.exportKeyword,
    drizzleDialect:
      partial?.drizzleDialect === "sqlite" || partial?.drizzleDialect === "pg"
        ? partial.drizzleDialect
        : DEFAULT_GENERATOR_OPTIONS.drizzleDialect,
  };
}

function isFieldOptional(field: FieldIR, options: GeneratorOptions): boolean {
  if (options.optionality === "all-optional") return true;
  if (options.optionality === "all-required") return false;
  return field.optional;
}

function isFieldNullable(field: FieldIR, options: GeneratorOptions): boolean {
  if (options.optionality === "all-required") return false;
  return field.nullable;
}

function collectReferencedNames(expr: TypeExpr, out: Set<string>): void {
  switch (expr.kind) {
    case "ref":
      out.add(expr.name);
      return;
    case "array":
      collectReferencedNames(expr.item, out);
      return;
    case "record":
      collectReferencedNames(expr.value, out);
      return;
    case "union":
      for (const v of expr.variants) collectReferencedNames(v, out);
      return;
    case "object":
      for (const f of expr.fields) collectReferencedNames(f.type, out);
      return;
    default:
      return;
  }
}

/**
 * Dependency-first ordering for runtime schema libraries (Zod, Valibot, TypeBox, Drizzle)
 * where referenced declarations should appear before dependents.
 */
function orderModelsDependenciesFirst(models: readonly ModelIR[]): {
  ordered: readonly ModelIR[];
  cyclicNames: ReadonlySet<string>;
} {
  const byName = new Map(models.map((m) => [m.name, m]));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const cyclicNames = new Set<string>();
  const ordered: ModelIR[] = [];

  function visit(name: string) {
    if (visited.has(name)) return;
    if (visiting.has(name)) {
      cyclicNames.add(name);
      return;
    }
    const model = byName.get(name);
    if (!model) return;
    visiting.add(name);
    const deps = new Set<string>();
    for (const f of model.fields) {
      collectReferencedNames(f.type, deps);
      if (f.references) deps.add(f.references.model);
    }
    for (const dep of deps) {
      if (dep === name) {
        cyclicNames.add(name);
      } else if (byName.has(dep)) {
        visit(dep);
      }
    }
    visiting.delete(name);
    visited.add(name);
    ordered.push(model);
  }

  for (const m of models) {
    visit(m.name);
  }

  return { ordered, cyclicNames };
}

function formatTsPropKey(name: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name);
}

function formatJsDoc(description: string | undefined, indent = ""): string {
  if (!description) return "";
  const clean = description.replace(/\*\//g, "* /").trim();
  if (!clean) return "";
  return `${indent}/** ${clean} */\n`;
}

// ============================================================================
// 1. TypeScript Generator
// ============================================================================

function tsPrimitive(p: PrimitiveKind): string {
  switch (p) {
    case "string":
    case "uuid":
    case "email":
    case "url":
    case "date":
    case "datetime":
      return "string";
    case "integer":
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "unknown":
      return "unknown";
  }
}

function tsTypeExpr(expr: TypeExpr, options: GeneratorOptions): string {
  switch (expr.kind) {
    case "primitive":
      return tsPrimitive(expr.primitive);
    case "ref":
      return expr.name;
    case "literal":
      return JSON.stringify(expr.value);
    case "inline-enum":
      return expr.values.map((v) => JSON.stringify(v)).join(" | ");
    case "array": {
      const inner = tsTypeExpr(expr.item, options);
      const needsParens = expr.item.kind === "union" || expr.item.kind === "inline-enum";
      const wrapped = needsParens ? `(${inner})` : inner;
      return options.readonly ? `readonly ${wrapped}[]` : `${wrapped}[]`;
    }
    case "record": {
      const val = tsTypeExpr(expr.value, options);
      const rec = `Record<${expr.keyType}, ${val}>`;
      return options.readonly ? `Readonly<${rec}>` : rec;
    }
    case "union":
      return expr.variants.map((v) => tsTypeExpr(v, options)).join(" | ");
    case "object": {
      const body = expr.fields
        .map((f) => {
          const propName = formatTsPropKey(transformFieldName(f.name, options.namingStyle));
          const opt = isFieldOptional(f, options) ? "?" : "";
          const ro = options.readonly ? "readonly " : "";
          const base = tsTypeExpr(f.type, options);
          const full = isFieldNullable(f, options) ? `${base} | null` : base;
          return `${ro}${propName}${opt}: ${full}`;
        })
        .join("; ");
      return `{ ${body} }`;
    }
  }
}

export function generateTypeScript(ir: SchemaIR, partialOptions?: Partial<GeneratorOptions>): string {
  const options = resolveGeneratorOptions(partialOptions);
  const exp = options.exportKeyword ? "export " : "";
  const ro = options.readonly ? "readonly " : "";
  const blocks: string[] = [];

  for (const en of ir.enums) {
    const doc = formatJsDoc(en.description);
    const vals = en.values.map((v) => JSON.stringify(v)).join(" | ");
    blocks.push(`${doc}${exp}type ${en.name} = ${vals};`);
  }

  for (const model of ir.models) {
    const doc = formatJsDoc(model.description);
    const lines = model.fields.map((field) => {
      const fieldDoc = formatJsDoc(field.description, "  ");
      const key = formatTsPropKey(transformFieldName(field.name, options.namingStyle));
      const opt = isFieldOptional(field, options) ? "?" : "";
      const base = tsTypeExpr(field.type, options);
      const nullable = isFieldNullable(field, options);
      const fullType = nullable ? `${base} | null` : base;
      return `${fieldDoc}  ${ro}${key}${opt}: ${fullType};`;
    });

    if (options.tsStyle === "type") {
      blocks.push(`${doc}${exp}type ${model.name} = {\n${lines.join("\n")}\n};`);
    } else {
      blocks.push(`${doc}${exp}interface ${model.name} {\n${lines.join("\n")}\n}`);
    }
  }

  return blocks.join("\n\n");
}

// ============================================================================
// 2. Zod Generator
// ============================================================================

function zodPrimitive(p: PrimitiveKind): string {
  switch (p) {
    case "uuid":
      return "z.string().uuid()";
    case "email":
      return "z.string().email()";
    case "url":
      return "z.string().url()";
    case "datetime":
      return "z.string().datetime()";
    case "date":
      return "z.string().date()";
    case "string":
      return "z.string()";
    case "integer":
      return "z.number().int()";
    case "number":
      return "z.number()";
    case "boolean":
      return "z.boolean()";
    case "unknown":
      return "z.unknown()";
  }
}

function zodExpr(
  expr: TypeExpr,
  cyclicNames: ReadonlySet<string>,
  enumNames: ReadonlySet<string>,
  options: GeneratorOptions,
): string {
  switch (expr.kind) {
    case "primitive":
      return zodPrimitive(expr.primitive);
    case "ref": {
      const schemaName = `${expr.name}Schema`;
      if (!enumNames.has(expr.name) && cyclicNames.has(expr.name)) {
        return `z.lazy(() => ${schemaName})`;
      }
      return schemaName;
    }
    case "literal":
      return `z.literal(${JSON.stringify(expr.value)})`;
    case "inline-enum": {
      const allStrings = expr.values.every((v) => typeof v === "string");
      if (allStrings) {
        return `z.enum([${expr.values.map((v) => JSON.stringify(v)).join(", ")}])`;
      }
      return `z.union([${expr.values.map((v) => `z.literal(${JSON.stringify(v)})`).join(", ")}])`;
    }
    case "array":
      return `z.array(${zodExpr(expr.item, cyclicNames, enumNames, options)})`;
    case "record":
      return `z.record(z.string(), ${zodExpr(expr.value, cyclicNames, enumNames, options)})`;
    case "union": {
      if (expr.variants.length === 1) return zodExpr(expr.variants[0], cyclicNames, enumNames, options);
      return `z.union([${expr.variants.map((v) => zodExpr(v, cyclicNames, enumNames, options)).join(", ")}])`;
    }
    case "object": {
      const entries = expr.fields.map((f) => {
        const key = formatTsPropKey(transformFieldName(f.name, options.namingStyle));
        let inner = zodExpr(f.type, cyclicNames, enumNames, options);
        if (isFieldNullable(f, options)) inner += ".nullable()";
        if (isFieldOptional(f, options)) inner += ".optional()";
        return `${key}: ${inner}`;
      });
      return `z.object({ ${entries.join(", ")} })${options.readonly ? ".strict()" : ""}`;
    }
  }
}

export function generateZod(ir: SchemaIR, partialOptions?: Partial<GeneratorOptions>): string {
  const options = resolveGeneratorOptions(partialOptions);
  const exp = options.exportKeyword ? "export " : "";
  const enumNames = new Set(ir.enums.map((e) => e.name));
  const { ordered, cyclicNames } = orderModelsDependenciesFirst(ir.models);
  const blocks: string[] = ['import { z } from "zod";'];

  for (const en of ir.enums) {
    const allStrings = en.values.every((v) => typeof v === "string");
    const schemaExpr = allStrings
      ? `z.enum([${en.values.map((v) => JSON.stringify(v)).join(", ")}])`
      : `z.union([${en.values.map((v) => `z.literal(${JSON.stringify(v)})`).join(", ")}])`;
    blocks.push(
      `${exp}const ${en.name}Schema = ${schemaExpr};\n${exp}type ${en.name} = z.infer<typeof ${en.name}Schema>;`,
    );
  }

  for (const model of ordered) {
    const fieldLines = model.fields.map((field) => {
      const key = formatTsPropKey(transformFieldName(field.name, options.namingStyle));
      let exprStr = zodExpr(field.type, cyclicNames, enumNames, options);
      if (isFieldNullable(field, options)) exprStr += ".nullable()";
      if (isFieldOptional(field, options)) exprStr += ".optional()";
      if (field.description) exprStr += `.describe(${JSON.stringify(field.description)})`;
      return `  ${key}: ${exprStr},`;
    });

    const suffix = options.readonly ? ".strict().readonly()" : "";
    const schemaDecl = cyclicNames.has(model.name)
      ? `${exp}const ${model.name}Schema: z.ZodType<${model.name}> = z.object({\n${fieldLines.join("\n")}\n})${suffix};`
      : `${exp}const ${model.name}Schema = z.object({\n${fieldLines.join("\n")}\n})${suffix};`;

    const typeDecl = cyclicNames.has(model.name)
      ? generateTypeScript(
          { rootName: model.name, enums: [], models: [model], warnings: [] },
          { ...options, tsStyle: "interface" },
        )
      : `${exp}type ${model.name} = z.infer<typeof ${model.name}Schema>;`;

    blocks.push(cyclicNames.has(model.name) ? `${typeDecl}\n\n${schemaDecl}` : `${schemaDecl}\n${typeDecl}`);
  }

  return blocks.join("\n\n");
}

// ============================================================================
// 3. Valibot Generator
// ============================================================================

function valibotPrimitive(p: PrimitiveKind): string {
  switch (p) {
    case "uuid":
      return "v.pipe(v.string(), v.uuid())";
    case "email":
      return "v.pipe(v.string(), v.email())";
    case "url":
      return "v.pipe(v.string(), v.url())";
    case "datetime":
      return "v.pipe(v.string(), v.isoTimestamp())";
    case "date":
      return "v.pipe(v.string(), v.isoDate())";
    case "string":
      return "v.string()";
    case "integer":
      return "v.pipe(v.number(), v.integer())";
    case "number":
      return "v.number()";
    case "boolean":
      return "v.boolean()";
    case "unknown":
      return "v.unknown()";
  }
}

function valibotExpr(
  expr: TypeExpr,
  cyclicNames: ReadonlySet<string>,
  enumNames: ReadonlySet<string>,
  options: GeneratorOptions,
): string {
  switch (expr.kind) {
    case "primitive":
      return valibotPrimitive(expr.primitive);
    case "ref": {
      const schemaName = `${expr.name}Schema`;
      if (!enumNames.has(expr.name) && cyclicNames.has(expr.name)) {
        return `v.lazy(() => ${schemaName})`;
      }
      return schemaName;
    }
    case "literal":
      return `v.literal(${JSON.stringify(expr.value)})`;
    case "inline-enum":
      return `v.picklist([${expr.values.map((v) => JSON.stringify(v)).join(", ")}])`;
    case "array":
      return `v.array(${valibotExpr(expr.item, cyclicNames, enumNames, options)})`;
    case "record":
      return `v.record(v.string(), ${valibotExpr(expr.value, cyclicNames, enumNames, options)})`;
    case "union": {
      if (expr.variants.length === 1) return valibotExpr(expr.variants[0], cyclicNames, enumNames, options);
      return `v.union([${expr.variants.map((val) => valibotExpr(val, cyclicNames, enumNames, options)).join(", ")}])`;
    }
    case "object": {
      const objFn = options.readonly ? "v.strictObject" : "v.object";
      const entries = expr.fields.map((f) => {
        const key = formatTsPropKey(transformFieldName(f.name, options.namingStyle));
        let inner = valibotExpr(f.type, cyclicNames, enumNames, options);
        if (isFieldNullable(f, options)) inner = `v.nullable(${inner})`;
        if (isFieldOptional(f, options)) inner = `v.optional(${inner})`;
        return `${key}: ${inner}`;
      });
      return `${objFn}({ ${entries.join(", ")} })`;
    }
  }
}

export function generateValibot(ir: SchemaIR, partialOptions?: Partial<GeneratorOptions>): string {
  const options = resolveGeneratorOptions(partialOptions);
  const exp = options.exportKeyword ? "export " : "";
  const enumNames = new Set(ir.enums.map((e) => e.name));
  const { ordered, cyclicNames } = orderModelsDependenciesFirst(ir.models);
  const objFn = options.readonly ? "v.strictObject" : "v.object";
  const blocks: string[] = ['import * as v from "valibot";'];

  for (const en of ir.enums) {
    const vals = en.values.map((val) => JSON.stringify(val)).join(", ");
    blocks.push(
      `${exp}const ${en.name}Schema = v.picklist([${vals}]);\n${exp}type ${en.name} = v.InferOutput<typeof ${en.name}Schema>;`,
    );
  }

  for (const model of ordered) {
    const fieldLines = model.fields.map((field) => {
      const key = formatTsPropKey(transformFieldName(field.name, options.namingStyle));
      let exprStr = valibotExpr(field.type, cyclicNames, enumNames, options);
      if (isFieldNullable(field, options)) exprStr = `v.nullable(${exprStr})`;
      if (isFieldOptional(field, options)) exprStr = `v.optional(${exprStr})`;
      return `  ${key}: ${exprStr},`;
    });

    const body = `${objFn}({\n${fieldLines.join("\n")}\n})`;
    const schemaExpr = options.readonly ? `v.pipe(${body}, v.readonly())` : body;

    if (cyclicNames.has(model.name)) {
      const typeDecl = generateTypeScript(
        { rootName: model.name, enums: [], models: [model], warnings: [] },
        { ...options, tsStyle: "interface" },
      );
      blocks.push(`${typeDecl}\n\n${exp}const ${model.name}Schema: v.GenericSchema<${model.name}> = ${schemaExpr};`);
    } else {
      blocks.push(
        `${exp}const ${model.name}Schema = ${schemaExpr};\n${exp}type ${model.name} = v.InferOutput<typeof ${model.name}Schema>;`,
      );
    }
  }

  return blocks.join("\n\n");
}

// ============================================================================
// 4. TypeBox Generator
// ============================================================================

function typeboxPrimitive(p: PrimitiveKind): string {
  switch (p) {
    case "uuid":
      return 'Type.String({ format: "uuid" })';
    case "email":
      return 'Type.String({ format: "email" })';
    case "url":
      return 'Type.String({ format: "uri" })';
    case "datetime":
      return 'Type.String({ format: "date-time" })';
    case "date":
      return 'Type.String({ format: "date" })';
    case "string":
      return "Type.String()";
    case "integer":
      return "Type.Integer()";
    case "number":
      return "Type.Number()";
    case "boolean":
      return "Type.Boolean()";
    case "unknown":
      return "Type.Unknown()";
  }
}

function typeboxExpr(expr: TypeExpr, options: GeneratorOptions): string {
  switch (expr.kind) {
    case "primitive":
      return typeboxPrimitive(expr.primitive);
    case "ref":
      return `${expr.name}Schema`;
    case "literal":
      return `Type.Literal(${JSON.stringify(expr.value)})`;
    case "inline-enum":
      return `Type.Union([${expr.values.map((v) => `Type.Literal(${JSON.stringify(v)})`).join(", ")}])`;
    case "array":
      return `Type.Array(${typeboxExpr(expr.item, options)})`;
    case "record":
      return `Type.Record(Type.String(), ${typeboxExpr(expr.value, options)})`;
    case "union": {
      if (expr.variants.length === 1) return typeboxExpr(expr.variants[0], options);
      return `Type.Union([${expr.variants.map((v) => typeboxExpr(v, options)).join(", ")}])`;
    }
    case "object": {
      const entries = expr.fields.map((f) => {
        const key = formatTsPropKey(transformFieldName(f.name, options.namingStyle));
        let inner = typeboxExpr(f.type, options);
        if (isFieldNullable(f, options)) inner = `Type.Union([${inner}, Type.Null()])`;
        if (isFieldOptional(f, options)) inner = `Type.Optional(${inner})`;
        return `${key}: ${inner}`;
      });
      const extra = options.readonly ? ", { additionalProperties: false }" : "";
      return `Type.Object({ ${entries.join(", ")} }${extra})`;
    }
  }
}

export function generateTypeBox(ir: SchemaIR, partialOptions?: Partial<GeneratorOptions>): string {
  const options = resolveGeneratorOptions(partialOptions);
  const exp = options.exportKeyword ? "export " : "";
  const { ordered } = orderModelsDependenciesFirst(ir.models);
  const blocks: string[] = ['import { Type, type Static } from "@sinclair/typebox";'];

  for (const en of ir.enums) {
    const lits = en.values.map((v) => `Type.Literal(${JSON.stringify(v)})`).join(", ");
    blocks.push(
      `${exp}const ${en.name}Schema = Type.Union([${lits}]);\n${exp}type ${en.name} = Static<typeof ${en.name}Schema>;`,
    );
  }

  for (const model of ordered) {
    const fieldLines = model.fields.map((field) => {
      const key = formatTsPropKey(transformFieldName(field.name, options.namingStyle));
      let inner = typeboxExpr(field.type, options);
      if (isFieldNullable(field, options)) inner = `Type.Union([${inner}, Type.Null()])`;
      if (options.readonly) inner = `Type.Readonly(${inner})`;
      if (isFieldOptional(field, options)) inner = `Type.Optional(${inner})`;
      return `  ${key}: ${inner},`;
    });

    const objOpts = options.readonly ? ", { additionalProperties: false }" : "";
    blocks.push(
      `${exp}const ${model.name}Schema = Type.Object({\n${fieldLines.join("\n")}\n}${objOpts});\n${exp}type ${model.name} = Static<typeof ${model.name}Schema>;`,
    );
  }

  return blocks.join("\n\n");
}

// ============================================================================
// 5. Python (Pydantic v2) Generator
// ============================================================================

const PYTHON_KEYWORDS = new Set([
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "False",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "None",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "True",
  "try",
  "while",
  "with",
  "yield",
  "type",
]);

function safePythonIdentifier(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_]/g, "_").replace(/^(\d)/, "_$1") || "field";
  return PYTHON_KEYWORDS.has(cleaned) ? `${cleaned}_` : cleaned;
}

function pyDefaultLiteral(val: string | number | boolean | null): string {
  if (val === null) return "None";
  if (typeof val === "boolean") return val ? "True" : "False";
  if (typeof val === "number") return String(val);
  // Skip SQL function calls like now() or gen_random_uuid()
  if (/^[a-zA-Z_][\w]*\([^)]*\)$/.test(val)) return "...";
  return JSON.stringify(val);
}

export function generatePydantic(ir: SchemaIR, partialOptions?: Partial<GeneratorOptions>): string {
  const options = resolveGeneratorOptions(partialOptions);
  const needs = {
    date: false,
    datetime: false,
    enum: ir.enums.length > 0,
    uuid: false,
    any: false,
    literal: false,
    optional: false,
    union: false,
    emailStr: false,
    httpUrl: false,
    field: false,
    configDict: options.readonly,
  };

  function pyType(expr: TypeExpr): string {
    switch (expr.kind) {
      case "primitive":
        switch (expr.primitive) {
          case "uuid":
            needs.uuid = true;
            return "UUID";
          case "email":
            needs.emailStr = true;
            return "EmailStr";
          case "url":
            needs.httpUrl = true;
            return "HttpUrl";
          case "datetime":
            needs.datetime = true;
            return "datetime";
          case "date":
            needs.date = true;
            return "date";
          case "string":
            return "str";
          case "integer":
            return "int";
          case "number":
            return "float";
          case "boolean":
            return "bool";
          case "unknown":
            needs.any = true;
            return "Any";
        }
      case "ref":
        return expr.name;
      case "literal":
        needs.literal = true;
        return `Literal[${typeof expr.value === "boolean" ? (expr.value ? "True" : "False") : JSON.stringify(expr.value)}]`;
      case "inline-enum":
        needs.literal = true;
        return `Literal[${expr.values.map((v) => JSON.stringify(v)).join(", ")}]`;
      case "array":
        return `list[${pyType(expr.item)}]`;
      case "record":
        return `dict[str, ${pyType(expr.value)}]`;
      case "union": {
        needs.union = true;
        return `Union[${expr.variants.map((v) => pyType(v)).join(", ")}]`;
      }
      case "object":
        needs.any = true;
        return "dict[str, Any]";
    }
  }

  const bodyBlocks: string[] = [];

  for (const en of ir.enums) {
    const allStrings = en.values.every((v) => typeof v === "string");
    const baseClass = allStrings ? "str, Enum" : "Enum";
    const lines: string[] = [`class ${en.name}(${baseClass}):`];
    if (en.description) lines.push(`    """${en.description}"""`);
    const usedMembers = new Set<string>();
    for (const v of en.values) {
      let member = toUpperSnakeCase(String(v), "VALUE");
      if (PYTHON_KEYWORDS.has(member)) member = `${member}_`;
      if (usedMembers.has(member)) {
        let i = 2;
        while (usedMembers.has(`${member}_${i}`)) i += 1;
        member = `${member}_${i}`;
      }
      usedMembers.add(member);
      lines.push(`    ${member} = ${JSON.stringify(v)}`);
    }
    bodyBlocks.push(lines.join("\n"));
  }

  for (const model of ir.models) {
    const lines: string[] = [`class ${model.name}(BaseModel):`];
    if (model.description) lines.push(`    """${model.description}"""`);
    if (options.readonly) {
      lines.push('    model_config = ConfigDict(frozen=True, extra="forbid")');
    }
    if (model.fields.length === 0) {
      lines.push("    pass");
      bodyBlocks.push(lines.join("\n"));
      continue;
    }

    for (const field of model.fields) {
      const styled =
        options.namingStyle === "preserve" ? field.name : transformFieldName(field.name, options.namingStyle);
      const pyName = safePythonIdentifier(styled);
      const baseType = pyType(field.type);
      const optional = isFieldOptional(field, options);
      const nullable = isFieldNullable(field, options);
      const isOptOrNull = optional || nullable;
      if (isOptOrNull) needs.optional = true;
      const fullType = isOptOrNull ? `Optional[${baseType}]` : baseType;

      const fieldArgs: string[] = [];
      let hasExplicitDefault = false;

      if (field.defaultValue !== undefined) {
        const lit = pyDefaultLiteral(field.defaultValue);
        if (lit !== "...") {
          fieldArgs.push(`default=${lit}`);
          hasExplicitDefault = true;
        }
      }
      if (!hasExplicitDefault && isOptOrNull) {
        fieldArgs.push("default=None");
      }
      if (pyName !== field.name) {
        fieldArgs.push(`alias=${JSON.stringify(field.name)}`);
      }
      if (field.description) {
        fieldArgs.push(`description=${JSON.stringify(field.description)}`);
      }

      const needsFieldCall = pyName !== field.name || Boolean(field.description) || hasExplicitDefault;
      if (needsFieldCall) {
        needs.field = true;
        const argsStr = !isOptOrNull && !hasExplicitDefault ? ["...", ...fieldArgs].join(", ") : fieldArgs.join(", ");
        lines.push(`    ${pyName}: ${fullType} = Field(${argsStr})`);
      } else if (isOptOrNull) {
        lines.push(`    ${pyName}: ${fullType} = None`);
      } else {
        lines.push(`    ${pyName}: ${fullType}`);
      }
    }

    bodyBlocks.push(lines.join("\n"));
  }

  const imports: string[] = ["from __future__ import annotations"];
  const dtImports: string[] = [];
  if (needs.date) dtImports.push("date");
  if (needs.datetime) dtImports.push("datetime");
  if (dtImports.length > 0) imports.push(`from datetime import ${dtImports.join(", ")}`);
  if (needs.enum) imports.push("from enum import Enum");
  const typingImports: string[] = [];
  if (needs.any) typingImports.push("Any");
  if (needs.literal) typingImports.push("Literal");
  if (needs.optional) typingImports.push("Optional");
  if (needs.union) typingImports.push("Union");
  if (typingImports.length > 0) imports.push(`from typing import ${typingImports.join(", ")}`);
  if (needs.uuid) imports.push("from uuid import UUID");

  const pydanticImports = ["BaseModel"];
  if (needs.configDict) pydanticImports.push("ConfigDict");
  if (needs.emailStr) pydanticImports.push("EmailStr");
  if (needs.field) pydanticImports.push("Field");
  if (needs.httpUrl) pydanticImports.push("HttpUrl");
  imports.push(`from pydantic import ${pydanticImports.join(", ")}`);

  return `${imports.join("\n")}\n\n\n${bodyBlocks.join("\n\n\n")}`;
}

// ============================================================================
// 6. Go Structs Generator
// ============================================================================

const GO_ACRONYMS: Readonly<Record<string, string>> = {
  id: "ID",
  ids: "IDs",
  url: "URL",
  urls: "URLs",
  uri: "URI",
  uuid: "UUID",
  http: "HTTP",
  https: "HTTPS",
  api: "API",
  json: "JSON",
  sql: "SQL",
  ip: "IP",
  sku: "SKU",
};

function toGoExportedName(raw: string): string {
  const words = raw
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .match(/[A-Za-z0-9]+/g);
  if (!words || words.length === 0) return "Field";
  const joined = words
    .map((w) => GO_ACRONYMS[w.toLowerCase()] ?? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join("");
  return /^\d/.test(joined) ? `Field${joined}` : joined;
}

export function generateGo(ir: SchemaIR, partialOptions?: Partial<GeneratorOptions>): string {
  const options = resolveGeneratorOptions(partialOptions);
  let needsTime = false;

  function goType(expr: TypeExpr): { typeStr: string; isReferenceKind: boolean } {
    switch (expr.kind) {
      case "primitive":
        switch (expr.primitive) {
          case "datetime":
            needsTime = true;
            return { typeStr: "time.Time", isReferenceKind: false };
          case "date":
          case "string":
          case "uuid":
          case "email":
          case "url":
            return { typeStr: "string", isReferenceKind: false };
          case "integer":
            return { typeStr: "int64", isReferenceKind: false };
          case "number":
            return { typeStr: "float64", isReferenceKind: false };
          case "boolean":
            return { typeStr: "bool", isReferenceKind: false };
          case "unknown":
            return { typeStr: "any", isReferenceKind: true };
        }
      case "ref":
        return { typeStr: expr.name, isReferenceKind: false };
      case "literal":
        if (typeof expr.value === "number")
          return { typeStr: Number.isInteger(expr.value) ? "int64" : "float64", isReferenceKind: false };
        if (typeof expr.value === "boolean") return { typeStr: "bool", isReferenceKind: false };
        return { typeStr: "string", isReferenceKind: false };
      case "inline-enum":
        return { typeStr: "string", isReferenceKind: false };
      case "array": {
        const inner = goType(expr.item);
        return { typeStr: `[]${inner.typeStr}`, isReferenceKind: true };
      }
      case "record": {
        const val = goType(expr.value);
        return { typeStr: `map[string]${val.typeStr}`, isReferenceKind: true };
      }
      case "union":
      case "object":
        return { typeStr: "any", isReferenceKind: true };
    }
  }

  const blocks: string[] = [];

  for (const en of ir.enums) {
    const comment = en.description ? `// ${en.description}\n` : "";
    const constLines = en.values.map((v) => {
      const constName = `${en.name}${toGoExportedName(String(v))}`;
      return `\t${constName} ${en.name} = ${JSON.stringify(String(v))}`;
    });
    blocks.push(`${comment}type ${en.name} string\n\nconst (\n${constLines.join("\n")}\n)`);
  }

  for (const model of ir.models) {
    const comment = model.description ? `// ${model.description}\n` : "";
    const rows = model.fields.map((field) => {
      const goFieldName = toGoExportedName(field.name);
      const { typeStr, isReferenceKind } = goType(field.type);
      const opt = isFieldOptional(field, options);
      const nullable = isFieldNullable(field, options);
      const usePointer = (opt || nullable) && !isReferenceKind;
      const finalType = usePointer ? `*${typeStr}` : typeStr;
      const jsonKey = transformFieldName(field.name, options.namingStyle);
      const omitempty = opt || nullable ? ",omitempty" : "";
      const tag = `\`json:"${jsonKey}${omitempty}"\``;
      const inlineDoc = field.description ? ` // ${field.description}` : "";
      return { goFieldName, finalType, tag, inlineDoc };
    });

    const maxName = Math.max(0, ...rows.map((r) => r.goFieldName.length));
    const maxType = Math.max(0, ...rows.map((r) => r.finalType.length));
    const fieldLines = rows.map(
      (r) => `\t${r.goFieldName.padEnd(maxName)} ${r.finalType.padEnd(maxType)} ${r.tag}${r.inlineDoc}`,
    );

    blocks.push(`${comment}type ${model.name} struct {\n${fieldLines.join("\n")}\n}`);
  }

  const header = needsTime ? 'package models\n\nimport "time"' : "package models";
  return `${header}\n\n${blocks.join("\n\n")}`;
}

// ============================================================================
// 7. Rust (Serde) Generator
// ============================================================================

const RUST_KEYWORDS = new Set([
  "as",
  "async",
  "await",
  "break",
  "const",
  "continue",
  "crate",
  "dyn",
  "else",
  "enum",
  "extern",
  "false",
  "fn",
  "for",
  "if",
  "impl",
  "in",
  "let",
  "loop",
  "match",
  "mod",
  "move",
  "mut",
  "pub",
  "ref",
  "return",
  "self",
  "Self",
  "static",
  "struct",
  "super",
  "trait",
  "true",
  "type",
  "unsafe",
  "use",
  "where",
  "while",
  "abstract",
  "become",
  "box",
  "do",
  "final",
  "macro",
  "override",
  "priv",
  "try",
  "typeof",
  "unsized",
  "virtual",
  "yield",
]);

function safeRustFieldName(raw: string, namingStyle: GeneratorOptions["namingStyle"]): string {
  const base =
    namingStyle === "camelCase"
      ? toCamelCase(raw, "field")
      : namingStyle === "preserve"
        ? raw.replace(/[^A-Za-z0-9_]/g, "_")
        : toSnakeCase(raw, "field");
  const prefixed = /^\d/.test(base) ? `f_${base}` : base || "field";
  return RUST_KEYWORDS.has(prefixed) ? `r#${prefixed}` : prefixed;
}

export function generateRust(ir: SchemaIR, partialOptions?: Partial<GeneratorOptions>): string {
  const options = resolveGeneratorOptions(partialOptions);
  let needsHashMap = false;

  function rustType(expr: TypeExpr): string {
    switch (expr.kind) {
      case "primitive":
        switch (expr.primitive) {
          case "string":
          case "uuid":
          case "email":
          case "url":
          case "date":
          case "datetime":
            return "String";
          case "integer":
            return "i64";
          case "number":
            return "f64";
          case "boolean":
            return "bool";
          case "unknown":
            return "serde_json::Value";
        }
      case "ref":
        return expr.name;
      case "literal":
        if (typeof expr.value === "number") return Number.isInteger(expr.value) ? "i64" : "f64";
        if (typeof expr.value === "boolean") return "bool";
        return "String";
      case "inline-enum":
        return "String";
      case "array":
        return `Vec<${rustType(expr.item)}>`;
      case "record":
        needsHashMap = true;
        return `HashMap<String, ${rustType(expr.value)}>`;
      case "union":
      case "object":
        return "serde_json::Value";
    }
  }

  const vis = options.exportKeyword ? "pub " : "";
  const blocks: string[] = [];

  for (const en of ir.enums) {
    const lines: string[] = [];
    if (en.description) lines.push(`/// ${en.description}`);
    lines.push("#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]");
    lines.push(`${vis}enum ${en.name} {`);
    const usedVariants = new Set<string>();
    for (const val of en.values) {
      const rawStr = String(val);
      let variant = toPascalCase(rawStr, "Variant");
      if (usedVariants.has(variant)) {
        let idx = 2;
        while (usedVariants.has(`${variant}${idx}`)) idx += 1;
        variant = `${variant}${idx}`;
      }
      usedVariants.add(variant);
      if (variant !== rawStr) {
        lines.push(`    #[serde(rename = ${JSON.stringify(rawStr)})]`);
      }
      lines.push(`    ${variant},`);
    }
    lines.push("}");
    blocks.push(lines.join("\n"));
  }

  for (const model of ir.models) {
    const lines: string[] = [];
    if (model.description) lines.push(`/// ${model.description}`);
    lines.push("#[derive(Debug, Clone, Serialize, Deserialize)]");
    if (options.readonly) {
      lines.push("#[serde(deny_unknown_fields)]");
    }
    lines.push(`${vis}struct ${model.name} {`);

    for (const field of model.fields) {
      if (field.description) lines.push(`    /// ${field.description}`);
      // Default idiomatic Rust is snake_case unless user explicitly picked camelCase or preserve
      const rustStyle = options.namingStyle === "preserve" ? "snake_case" : options.namingStyle;
      const rustField = safeRustFieldName(field.name, rustStyle);
      const rawIdentifier = rustField.startsWith("r#") ? rustField.slice(2) : rustField;
      const opt = isFieldOptional(field, options);
      const nullable = isFieldNullable(field, options);
      const isOption = opt || nullable;
      const base = rustType(field.type);
      const fullType = isOption ? `Option<${base}>` : base;

      const serdeAttrs: string[] = [];
      if (rawIdentifier !== field.name) {
        serdeAttrs.push(`rename = ${JSON.stringify(field.name)}`);
      }
      if (opt) {
        serdeAttrs.push('skip_serializing_if = "Option::is_none"');
      }
      if (serdeAttrs.length > 0) {
        lines.push(`    #[serde(${serdeAttrs.join(", ")})]`);
      }
      lines.push(`    ${vis}${rustField}: ${fullType},`);
    }

    lines.push("}");
    blocks.push(lines.join("\n"));
  }

  const imports = ["use serde::{Deserialize, Serialize};"];
  if (needsHashMap) imports.push("use std::collections::HashMap;");
  return `${imports.join("\n")}\n\n${blocks.join("\n\n")}`;
}

// ============================================================================
// 8. GraphQL SDL Generator
// ============================================================================

export function generateGraphQL(ir: SchemaIR, partialOptions?: Partial<GeneratorOptions>): string {
  const options = resolveGeneratorOptions(partialOptions);
  const scalars = new Set<string>();

  function gqlType(expr: TypeExpr): string {
    switch (expr.kind) {
      case "primitive":
        switch (expr.primitive) {
          case "uuid":
            scalars.add("UUID");
            return "UUID";
          case "datetime":
            scalars.add("DateTime");
            return "DateTime";
          case "date":
            scalars.add("Date");
            return "Date";
          case "string":
          case "email":
          case "url":
            return "String";
          case "integer":
            return "Int";
          case "number":
            return "Float";
          case "boolean":
            return "Boolean";
          case "unknown":
            scalars.add("JSON");
            return "JSON";
        }
      case "ref":
        return expr.name;
      case "literal":
        if (typeof expr.value === "number") return Number.isInteger(expr.value) ? "Int" : "Float";
        if (typeof expr.value === "boolean") return "Boolean";
        return "String";
      case "inline-enum":
        return "String";
      case "array":
        return `[${gqlType(expr.item)}!]`;
      case "record":
      case "union":
      case "object":
        scalars.add("JSON");
        return "JSON";
    }
  }

  const bodyBlocks: string[] = [];

  for (const en of ir.enums) {
    const lines: string[] = [];
    if (en.description) lines.push(`"""${en.description}"""`);
    lines.push(`enum ${en.name} {`);
    const used = new Set<string>();
    for (const v of en.values) {
      let valName = toUpperSnakeCase(String(v), "VALUE");
      if (used.has(valName)) {
        let i = 2;
        while (used.has(`${valName}_${i}`)) i += 1;
        valName = `${valName}_${i}`;
      }
      used.add(valName);
      lines.push(`  ${valName}`);
    }
    lines.push("}");
    bodyBlocks.push(lines.join("\n"));
  }

  for (const model of ir.models) {
    const lines: string[] = [];
    if (model.description) lines.push(`"""${model.description}"""`);
    lines.push(`type ${model.name} {`);
    for (const field of model.fields) {
      if (field.description) lines.push(`  """${field.description}"""`);
      const fieldName = transformFieldName(field.name, options.namingStyle).replace(/[^A-Za-z0-9_]/g, "_");
      const base =
        field.primaryKey && field.type.kind === "primitive" && field.type.primitive === "string"
          ? "ID"
          : gqlType(field.type);
      const required = !isFieldOptional(field, options) && !isFieldNullable(field, options);
      lines.push(`  ${fieldName}: ${base}${required ? "!" : ""}`);
    }
    lines.push("}");
    bodyBlocks.push(lines.join("\n"));
  }

  const scalarLines = [...scalars].sort().map((s) => `scalar ${s}`);
  if (scalarLines.length > 0) {
    return `${scalarLines.join("\n")}\n\n${bodyBlocks.join("\n\n")}`;
  }
  return bodyBlocks.join("\n\n");
}

// ============================================================================
// 9. Prisma Schema Generator
// ============================================================================

function prismaScalar(
  expr: TypeExpr,
  enumNames: ReadonlySet<string>,
  modelNames: ReadonlySet<string>,
): {
  typeStr: string;
  isList: boolean;
} {
  switch (expr.kind) {
    case "primitive":
      switch (expr.primitive) {
        case "string":
        case "uuid":
        case "email":
        case "url":
          return { typeStr: "String", isList: false };
        case "integer":
          return { typeStr: "Int", isList: false };
        case "number":
          return { typeStr: "Float", isList: false };
        case "boolean":
          return { typeStr: "Boolean", isList: false };
        case "date":
        case "datetime":
          return { typeStr: "DateTime", isList: false };
        case "unknown":
          return { typeStr: "Json", isList: false };
      }
    case "ref":
      if (enumNames.has(expr.name) || modelNames.has(expr.name)) {
        return { typeStr: expr.name, isList: false };
      }
      return { typeStr: "Json", isList: false };
    case "array": {
      const inner = prismaScalar(expr.item, enumNames, modelNames);
      return { typeStr: inner.typeStr, isList: true };
    }
    case "record":
    case "union":
    case "object":
      return { typeStr: "Json", isList: false };
    case "literal":
      if (typeof expr.value === "number")
        return { typeStr: Number.isInteger(expr.value) ? "Int" : "Float", isList: false };
      if (typeof expr.value === "boolean") return { typeStr: "Boolean", isList: false };
      return { typeStr: "String", isList: false };
    case "inline-enum":
      return { typeStr: "String", isList: false };
  }
}

function prismaDefaultAttr(field: FieldIR): string | null {
  const val = field.defaultValue;
  if (val === undefined || val === null) return null;
  if (typeof val === "boolean") return `@default(${val ? "true" : "false"})`;
  if (typeof val === "number") return `@default(${val})`;
  if (/^(?:gen_random_uuid|uuid_generate_v4)\(\)$/i.test(val)) return "@default(uuid())";
  if (/^(?:now|current_timestamp)\(\)?$/i.test(val)) return "@default(now())";
  if (/^[a-zA-Z_][\w]*\([^)]*\)$/.test(val)) return null;
  if (field.type.kind === "ref") {
    return `@default(${toSnakeCase(val, val)})`;
  }
  return `@default(${JSON.stringify(val)})`;
}

export function generatePrisma(ir: SchemaIR, partialOptions?: Partial<GeneratorOptions>): string {
  const options = resolveGeneratorOptions(partialOptions);
  const enumNames = new Set(ir.enums.map((e) => e.name));
  const modelNames = new Set(ir.models.map((m) => m.name));
  const blocks: string[] = [];

  for (const en of ir.enums) {
    const lines: string[] = [];
    if (en.description) lines.push(`/// ${en.description}`);
    lines.push(`enum ${en.name} {`);
    for (const v of en.values) {
      const clean = String(v)
        .replace(/[^A-Za-z0-9_]/g, "_")
        .replace(/^(\d)/, "_$1");
      lines.push(`  ${clean}`);
    }
    lines.push("}");
    blocks.push(lines.join("\n"));
  }

  for (const model of ir.models) {
    const lines: string[] = [];
    if (model.description) lines.push(`/// ${model.description}`);
    lines.push(`model ${model.name} {`);

    const hasExplicitPk = model.fields.some((f) => f.primaryKey);
    const fieldRows: { name: string; typeCol: string; attrs: string; doc?: string }[] = [];

    for (const field of model.fields) {
      const styled = transformFieldName(field.name, options.namingStyle).replace(/[^A-Za-z0-9_]/g, "_");
      const { typeStr, isList } = prismaScalar(field.type, enumNames, modelNames);
      const optional = isFieldOptional(field, options) || isFieldNullable(field, options);
      const typeCol = isList ? `${typeStr}[]` : `${typeStr}${optional ? "?" : ""}`;

      const attrs: string[] = [];
      const isId = field.primaryKey || (!hasExplicitPk && field.name.toLowerCase() === "id");
      if (isId) attrs.push("@id");
      if (field.unique) attrs.push("@unique");
      const defAttr = prismaDefaultAttr(field);
      if (defAttr) attrs.push(defAttr);
      else if (isId && field.type.kind === "primitive" && field.type.primitive === "uuid") {
        attrs.push("@default(uuid())");
      }
      if (styled !== field.name) {
        attrs.push(`@map(${JSON.stringify(field.name)})`);
      }

      fieldRows.push({
        name: styled,
        typeCol,
        attrs: attrs.join(" "),
        doc: field.description,
      });
    }

    const maxName = Math.max(0, ...fieldRows.map((r) => r.name.length));
    const maxType = Math.max(0, ...fieldRows.map((r) => r.typeCol.length));

    for (const row of fieldRows) {
      if (row.doc) lines.push(`  /// ${row.doc}`);
      const attrSuffix = row.attrs ? ` ${row.attrs}` : "";
      lines.push(`  ${row.name.padEnd(maxName)} ${row.typeCol.padEnd(maxType)}${attrSuffix}`.trimEnd());
    }

    lines.push("}");
    blocks.push(lines.join("\n"));
  }

  return blocks.join("\n\n");
}

// ============================================================================
// 10. Drizzle ORM Generator (PostgreSQL & SQLite)
// ============================================================================

function toPluralTableName(modelName: string): string {
  const snake = toSnakeCase(modelName, "table");
  if (snake.endsWith("s")) return snake;
  if (snake.endsWith("y") && !/[aeiou]y$/.test(snake)) return `${snake.slice(0, -1)}ies`;
  return `${snake}s`;
}

export function generateDrizzle(ir: SchemaIR, partialOptions?: Partial<GeneratorOptions>): string {
  const options = resolveGeneratorOptions(partialOptions);
  const isPg = options.drizzleDialect === "pg";
  const exp = options.exportKeyword ? "export " : "";
  const { ordered } = orderModelsDependenciesFirst(ir.models);

  const imports = new Set<string>([isPg ? "pgTable" : "sqliteTable"]);
  const enumVarByName = new Map<string, string>();
  const tableVarByModel = new Map<string, string>();

  for (const en of ir.enums) {
    enumVarByName.set(en.name, `${toCamelCase(en.name)}Enum`);
  }
  for (const model of ordered) {
    tableVarByModel.set(model.name, toCamelCase(toPluralTableName(model.name)));
  }

  const blocks: string[] = [];

  if (isPg && ir.enums.length > 0) {
    imports.add("pgEnum");
    for (const en of ir.enums) {
      const varName = enumVarByName.get(en.name)!;
      const sqlName = toSnakeCase(en.name);
      const vals = en.values.map((v) => JSON.stringify(String(v))).join(", ");
      blocks.push(`${exp}const ${varName} = pgEnum(${JSON.stringify(sqlName)}, [${vals}]);`);
    }
  }

  function drizzleColumnCall(field: FieldIR, sqlColName: string): string {
    const quotedCol = JSON.stringify(sqlColName);

    if (field.type.kind === "ref" && enumVarByName.has(field.type.name)) {
      if (isPg) {
        return `${enumVarByName.get(field.type.name)!}(${quotedCol})`;
      }
      const en = ir.enums.find((e) => e.name === (field.type as { kind: "ref"; name: string }).name);
      imports.add("text");
      if (en && en.values.length > 0) {
        return `text(${quotedCol}, { enum: [${en.values.map((v) => JSON.stringify(String(v))).join(", ")}] })`;
      }
      return `text(${quotedCol})`;
    }

    if (field.type.kind === "primitive") {
      switch (field.type.primitive) {
        case "uuid":
          if (isPg) {
            imports.add("uuid");
            return `uuid(${quotedCol})`;
          }
          imports.add("text");
          return `text(${quotedCol})`;
        case "integer":
          imports.add("integer");
          return `integer(${quotedCol})`;
        case "number":
          if (isPg) {
            imports.add("doublePrecision");
            return `doublePrecision(${quotedCol})`;
          }
          imports.add("real");
          return `real(${quotedCol})`;
        case "boolean":
          if (isPg) {
            imports.add("boolean");
            return `boolean(${quotedCol})`;
          }
          imports.add("integer");
          return `integer(${quotedCol}, { mode: "boolean" })`;
        case "datetime":
          if (isPg) {
            imports.add("timestamp");
            return `timestamp(${quotedCol}, { withTimezone: true })`;
          }
          imports.add("text");
          return `text(${quotedCol})`;
        case "date":
          if (isPg) {
            imports.add("date");
            return `date(${quotedCol})`;
          }
          imports.add("text");
          return `text(${quotedCol})`;
        case "string":
        case "email":
        case "url":
          imports.add("text");
          return `text(${quotedCol})`;
        case "unknown":
          if (isPg) {
            imports.add("jsonb");
            return `jsonb(${quotedCol})`;
          }
          imports.add("text");
          return `text(${quotedCol}, { mode: "json" })`;
      }
    }

    if (isPg) {
      imports.add("jsonb");
      return `jsonb(${quotedCol})`;
    }
    imports.add("text");
    return `text(${quotedCol}, { mode: "json" })`;
  }

  for (const model of ordered) {
    const tableVar = tableVarByModel.get(model.name)!;
    const sqlTableName = toPluralTableName(model.name);
    const hasExplicitPk = model.fields.some((f) => f.primaryKey);

    const colLines = model.fields.map((field) => {
      const propName = formatTsPropKey(
        transformFieldName(field.name, options.namingStyle === "preserve" ? "camelCase" : options.namingStyle),
      );
      const sqlColName = toSnakeCase(field.name, field.name);
      let call = drizzleColumnCall(field, sqlColName);

      const isPk = field.primaryKey || (!hasExplicitPk && field.name.toLowerCase() === "id");
      if (isPk) call += ".primaryKey()";
      if (!isFieldOptional(field, options) && !isFieldNullable(field, options) && !isPk) {
        call += ".notNull()";
      }
      if (field.unique) call += ".unique()";

      if (field.defaultValue !== undefined && field.defaultValue !== null) {
        if (typeof field.defaultValue === "boolean" || typeof field.defaultValue === "number") {
          call += `.default(${String(field.defaultValue)})`;
        } else if (isPg && /^(?:gen_random_uuid|uuid_generate_v4)\(\)$/i.test(field.defaultValue)) {
          call += ".defaultRandom()";
        } else if (isPg && /^(?:now|current_timestamp)\(\)?$/i.test(field.defaultValue)) {
          call += ".defaultNow()";
        } else if (!/^[a-zA-Z_][\w]*\([^)]*\)$/.test(field.defaultValue)) {
          call += `.default(${JSON.stringify(field.defaultValue)})`;
        }
      }

      if (field.references && tableVarByModel.has(field.references.model)) {
        const refTableVar = tableVarByModel.get(field.references.model)!;
        const refColProp = transformFieldName(
          field.references.field,
          options.namingStyle === "preserve" ? "camelCase" : options.namingStyle,
        );
        const onDeleteOpt =
          field.references.onDelete === "CASCADE"
            ? ', { onDelete: "cascade" }'
            : field.references.onDelete === "SET NULL"
              ? ', { onDelete: "set null" }'
              : "";
        call += `.references(() => ${refTableVar}.${refColProp}${onDeleteOpt})`;
      }

      return `  ${propName}: ${call},`;
    });

    const tableFn = isPg ? "pgTable" : "sqliteTable";
    blocks.push(
      `${exp}const ${tableVar} = ${tableFn}(${JSON.stringify(sqlTableName)}, {\n${colLines.join("\n")}\n});\n${exp}type ${model.name} = typeof ${tableVar}.$inferSelect;\n${exp}type New${model.name} = typeof ${tableVar}.$inferInsert;`,
    );
  }

  const pkg = isPg ? "drizzle-orm/pg-core" : "drizzle-orm/sqlite-core";
  const importLine = `import { ${[...imports].sort().join(", ")} } from ${JSON.stringify(pkg)};`;
  return `${importLine}\n\n${blocks.join("\n\n")}`;
}

// ============================================================================
// Unified Generator Dispatcher
// ============================================================================

export function generateCode(ir: SchemaIR, target: OutputTarget, partialOptions?: Partial<GeneratorOptions>): string {
  switch (target) {
    case "typescript":
      return generateTypeScript(ir, partialOptions);
    case "zod":
      return generateZod(ir, partialOptions);
    case "valibot":
      return generateValibot(ir, partialOptions);
    case "typebox":
      return generateTypeBox(ir, partialOptions);
    case "pydantic":
      return generatePydantic(ir, partialOptions);
    case "go":
      return generateGo(ir, partialOptions);
    case "rust":
      return generateRust(ir, partialOptions);
    case "graphql":
      return generateGraphQL(ir, partialOptions);
    case "prisma":
      return generatePrisma(ir, partialOptions);
    case "drizzle":
      return generateDrizzle(ir, partialOptions);
  }
}
