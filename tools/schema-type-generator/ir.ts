export type PrimitiveKind =
  "string" | "integer" | "number" | "boolean" | "date" | "datetime" | "uuid" | "email" | "url" | "unknown";

export type TypeExpr =
  | { readonly kind: "primitive"; readonly primitive: PrimitiveKind }
  | { readonly kind: "ref"; readonly name: string }
  | { readonly kind: "array"; readonly item: TypeExpr }
  | { readonly kind: "record"; readonly keyType: "string" | "number"; readonly value: TypeExpr }
  | { readonly kind: "union"; readonly variants: readonly TypeExpr[] }
  | { readonly kind: "literal"; readonly value: string | number | boolean }
  | { readonly kind: "inline-enum"; readonly values: readonly (string | number)[] }
  | { readonly kind: "object"; readonly fields: readonly FieldIR[] };

export interface FieldReferenceIR {
  readonly model: string;
  readonly field: string;
  readonly onDelete?: string;
}

export interface FieldIR {
  readonly name: string;
  readonly type: TypeExpr;
  readonly optional: boolean;
  readonly nullable: boolean;
  readonly defaultValue?: string | number | boolean | null;
  readonly description?: string;
  readonly primaryKey?: boolean;
  readonly unique?: boolean;
  readonly references?: FieldReferenceIR;
}

export interface EnumIR {
  readonly name: string;
  readonly values: readonly (string | number)[];
  readonly description?: string;
}

export interface ModelIR {
  readonly name: string;
  readonly fields: readonly FieldIR[];
  readonly description?: string;
  readonly isRoot?: boolean;
}

export interface SchemaIR {
  readonly rootName: string;
  readonly enums: readonly EnumIR[];
  readonly models: readonly ModelIR[];
  readonly warnings: readonly string[];
}

export type InputFormat = "json" | "json-schema" | "openapi" | "sql";
export type InputFormatOption = "auto" | InputFormat;

export type OutputTarget =
  "typescript" | "zod" | "valibot" | "typebox" | "pydantic" | "go" | "rust" | "graphql" | "prisma" | "drizzle";

export type NamingStyle = "preserve" | "camelCase" | "snake_case";
export type OptionalityMode = "infer" | "all-optional" | "all-required";
export type TypeScriptStyle = "interface" | "type";
export type DrizzleDialect = "pg" | "sqlite";

export interface GeneratorOptions {
  readonly rootName: string;
  readonly namingStyle: NamingStyle;
  readonly optionality: OptionalityMode;
  readonly tsStyle: TypeScriptStyle;
  readonly readonly: boolean;
  readonly exportKeyword: boolean;
  readonly drizzleDialect: DrizzleDialect;
}

export const DEFAULT_GENERATOR_OPTIONS: GeneratorOptions = {
  rootName: "Root",
  namingStyle: "preserve",
  optionality: "infer",
  tsStyle: "interface",
  readonly: false,
  exportKeyword: true,
  drizzleDialect: "pg",
};

export interface InputFormatMeta {
  readonly id: InputFormat;
  readonly label: string;
  readonly shortLabel: string;
}

export const INPUT_FORMATS: readonly InputFormatMeta[] = [
  { id: "json", label: "JSON", shortLabel: "JSON" },
  { id: "json-schema", label: "JSON Schema", shortLabel: "JSON Schema" },
  { id: "openapi", label: "OpenAPI 3.x", shortLabel: "OpenAPI" },
  { id: "sql", label: "SQL DDL", shortLabel: "SQL DDL" },
];

export interface OutputTargetMeta {
  readonly id: OutputTarget;
  readonly label: string;
  readonly shortLabel: string;
  readonly extension: string;
  readonly highlightLanguage: string;
  readonly downloadName: string;
}

export const OUTPUT_TARGETS: readonly OutputTargetMeta[] = [
  {
    id: "typescript",
    label: "TypeScript",
    shortLabel: "TypeScript",
    extension: ".ts",
    highlightLanguage: "typescript",
    downloadName: "types.ts",
  },
  {
    id: "zod",
    label: "Zod",
    shortLabel: "Zod",
    extension: ".ts",
    highlightLanguage: "typescript",
    downloadName: "schema.zod.ts",
  },
  {
    id: "valibot",
    label: "Valibot",
    shortLabel: "Valibot",
    extension: ".ts",
    highlightLanguage: "typescript",
    downloadName: "schema.valibot.ts",
  },
  {
    id: "typebox",
    label: "TypeBox",
    shortLabel: "TypeBox",
    extension: ".ts",
    highlightLanguage: "typescript",
    downloadName: "schema.typebox.ts",
  },
  {
    id: "pydantic",
    label: "Python (Pydantic v2)",
    shortLabel: "Python",
    extension: ".py",
    highlightLanguage: "python",
    downloadName: "models.py",
  },
  {
    id: "go",
    label: "Go Structs",
    shortLabel: "Go",
    extension: ".go",
    highlightLanguage: "go",
    downloadName: "models.go",
  },
  {
    id: "rust",
    label: "Rust (Serde)",
    shortLabel: "Rust",
    extension: ".rs",
    highlightLanguage: "rust",
    downloadName: "models.rs",
  },
  {
    id: "graphql",
    label: "GraphQL SDL",
    shortLabel: "GraphQL",
    extension: ".graphql",
    highlightLanguage: "graphql",
    downloadName: "schema.graphql",
  },
  {
    id: "prisma",
    label: "Prisma Schema",
    shortLabel: "Prisma",
    extension: ".prisma",
    highlightLanguage: "prisma",
    downloadName: "schema.prisma",
  },
  {
    id: "drizzle",
    label: "Drizzle ORM",
    shortLabel: "Drizzle",
    extension: ".ts",
    highlightLanguage: "typescript",
    downloadName: "schema.drizzle.ts",
  },
];

export function getOutputTargetMeta(target: OutputTarget): OutputTargetMeta {
  return OUTPUT_TARGETS.find((item) => item.id === target) ?? OUTPUT_TARGETS[0];
}

export function getInputFormatMeta(format: InputFormat): InputFormatMeta {
  return INPUT_FORMATS.find((item) => item.id === format) ?? INPUT_FORMATS[0];
}

export interface SchemaStats {
  readonly modelCount: number;
  readonly enumCount: number;
  readonly entityCount: number;
  readonly fieldCount: number;
}

export function computeSchemaStats(ir: SchemaIR): SchemaStats {
  const modelCount = ir.models.length;
  const enumCount = ir.enums.length;
  const fieldCount = ir.models.reduce((sum, model) => sum + model.fields.length, 0);
  return {
    modelCount,
    enumCount,
    entityCount: modelCount + enumCount,
    fieldCount,
  };
}

export function splitIdentifierWords(value: string): string[] {
  const normalized = value.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  return normalized.match(/[A-Za-z0-9]+/g) ?? [];
}

export function toPascalCase(value: string, fallback = "Model"): string {
  const words = splitIdentifierWords(value);
  if (words.length === 0) return fallback;
  const joined = words.map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join("");
  return /^\d/.test(joined) ? `${fallback}${joined}` : joined;
}

export function toCamelCase(value: string, fallback = "field"): string {
  const words = splitIdentifierWords(value);
  if (words.length === 0) return fallback;
  const [first, ...rest] = words;
  const joined =
    first.toLowerCase() + rest.map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join("");
  return /^\d/.test(joined) ? `_${joined}` : joined;
}

export function toSnakeCase(value: string, fallback = "field"): string {
  const words = splitIdentifierWords(value);
  if (words.length === 0) return fallback;
  const joined = words.map((word) => word.toLowerCase()).join("_");
  return /^\d/.test(joined) ? `_${joined}` : joined;
}

export function toUpperSnakeCase(value: string, fallback = "VALUE"): string {
  const words = splitIdentifierWords(value);
  if (words.length === 0) return fallback;
  const joined = words.map((word) => word.toUpperCase()).join("_");
  return /^\d/.test(joined) ? `_${joined}` : joined;
}

export function transformFieldName(name: string, style: NamingStyle): string {
  if (style === "camelCase") return toCamelCase(name, name);
  if (style === "snake_case") return toSnakeCase(name, name);
  return name;
}

export function singularize(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 2) return trimmed;
  if (/ies$/i.test(trimmed)) return trimmed.slice(0, -3) + "y";
  if (/(ses|xes|zes|ches|shes)$/i.test(trimmed)) return trimmed.slice(0, -2);
  if (/s$/i.test(trimmed) && !/(ss|us|is)$/i.test(trimmed)) return trimmed.slice(0, -1);
  return trimmed;
}

export interface StarterExample {
  readonly id: string;
  readonly label: string;
  readonly format: InputFormat;
  readonly rootName: string;
  readonly summary: string;
  readonly source: string;
}

export const STARTER_EXAMPLES: readonly StarterExample[] = [
  {
    id: "json-order-webhook",
    label: "Order Webhook Payload (JSON)",
    format: "json",
    rootName: "OrderEvent",
    summary: "Nested JSON with UUIDs, emails, URLs, ISO timestamps, and array schema merging",
    source: `{
  "event_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "created_at": "2026-04-12T15:30:00Z",
  "ship_date": "2026-04-15",
  "currency": "USD",
  "total_amount": 184.5,
  "paid": true,
  "receipt_url": "https://billing.example.com/receipts/ord_8421",
  "customer": {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "email": "ada.lovelace@example.com",
    "full_name": "Ada Lovelace",
    "company": null
  },
  "items": [
    {
      "sku": "PRO-ANNUAL",
      "quantity": 1,
      "unit_price": 149.5,
      "discount_code": "SPRING26",
      "notes": null
    },
    {
      "sku": "PRIORITY-SUPPORT",
      "quantity": 2,
      "unit_price": 17.5,
      "notes": "24/7 SLA included"
    }
  ]
}`,
  },
  {
    id: "json-schema-subscription",
    label: "Billing Subscription (JSON Schema)",
    format: "json-schema",
    rootName: "Subscription",
    summary: "Draft 2020-12 schema with $defs, $ref, enums, unions, and record maps",
    source: `{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Subscription",
  "type": "object",
  "required": ["id", "customerEmail", "plan", "status", "seats", "createdAt"],
  "properties": {
    "id": {
      "type": "string",
      "format": "uuid",
      "description": "Unique subscription identifier"
    },
    "customerEmail": {
      "type": "string",
      "format": "email"
    },
    "billingPortalUrl": {
      "type": ["string", "null"],
      "format": "uri"
    },
    "plan": {
      "$ref": "#/$defs/PlanTier"
    },
    "status": {
      "$ref": "#/$defs/SubscriptionStatus"
    },
    "seats": {
      "type": "integer",
      "default": 1
    },
    "trialEndsAt": {
      "type": ["string", "null"],
      "format": "date-time"
    },
    "paymentMethod": {
      "oneOf": [
        { "$ref": "#/$defs/CardPayment" },
        { "$ref": "#/$defs/BankTransfer" }
      ]
    },
    "metadata": {
      "type": "object",
      "additionalProperties": { "type": "string" }
    },
    "createdAt": {
      "type": "string",
      "format": "date-time"
    }
  },
  "$defs": {
    "PlanTier": {
      "type": "string",
      "enum": ["starter", "growth", "enterprise"]
    },
    "SubscriptionStatus": {
      "type": "string",
      "enum": ["trialing", "active", "past_due", "canceled"]
    },
    "CardPayment": {
      "type": "object",
      "required": ["brand", "last4", "expMonth", "expYear"],
      "properties": {
        "brand": { "type": "string" },
        "last4": { "type": "string" },
        "expMonth": { "type": "integer" },
        "expYear": { "type": "integer" }
      }
    },
    "BankTransfer": {
      "type": "object",
      "required": ["bankName", "routingNumber"],
      "properties": {
        "bankName": { "type": "string" },
        "routingNumber": { "type": "string" }
      }
    }
  }
}`,
  },
  {
    id: "openapi-payments-yaml",
    label: "Payments API Spec (OpenAPI YAML)",
    format: "openapi",
    rootName: "PaymentIntent",
    summary: "OpenAPI 3.1 YAML with components.schemas, enums, and $ref composition",
    source: `openapi: 3.1.0
info:
  title: Payments API
  version: 1.0.0
components:
  schemas:
    PaymentStatus:
      type: string
      description: Lifecycle state of a payment intent
      enum:
        - requires_payment_method
        - processing
        - succeeded
        - failed
    Address:
      type: object
      required:
        - line1
        - city
        - country
      properties:
        line1:
          type: string
        line2:
          type:
            - string
            - "null"
        city:
          type: string
        postal_code:
          type: string
        country:
          type: string
    Customer:
      type: object
      required:
        - id
        - email
        - created_at
      properties:
        id:
          type: string
          format: uuid
        email:
          type: string
          format: email
        website:
          type:
            - string
            - "null"
          format: uri
        billing_address:
          $ref: "#/components/schemas/Address"
        created_at:
          type: string
          format: date-time
    PaymentIntent:
      type: object
      description: Represents a single customer payment attempt
      required:
        - id
        - amount_cents
        - currency
        - status
        - customer
        - created_at
      properties:
        id:
          type: string
          format: uuid
        amount_cents:
          type: integer
        currency:
          type: string
          default: USD
        status:
          $ref: "#/components/schemas/PaymentStatus"
        customer:
          $ref: "#/components/schemas/Customer"
        tags:
          type: array
          items:
            type: string
        metadata:
          type: object
          additionalProperties:
            type: string
        created_at:
          type: string
          format: date-time`,
  },
  {
    id: "sql-saas-ddl",
    label: "SaaS Multi-Tenant Schema (SQL DDL)",
    format: "sql",
    rootName: "Organization",
    summary: "PostgreSQL DDL with enums, primary keys, defaults, and foreign-key references",
    source: `CREATE TYPE user_role AS ENUM ('owner', 'admin', 'member', 'viewer');
CREATE TYPE deploy_status AS ENUM ('queued', 'building', 'live', 'failed');

CREATE TABLE organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(120) NOT NULL,
  slug varchar(80) NOT NULL UNIQUE,
  plan_seats integer NOT NULL DEFAULT 5,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email varchar(255) NOT NULL UNIQUE,
  full_name varchar(140) NOT NULL,
  role user_role NOT NULL DEFAULT 'member',
  avatar_url text,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE deployments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  triggered_by uuid REFERENCES users(id) ON DELETE SET NULL,
  git_sha varchar(40) NOT NULL,
  status deploy_status NOT NULL DEFAULT 'queued',
  duration_seconds numeric(10, 2),
  deployed_on date,
  created_at timestamptz NOT NULL DEFAULT now()
);`,
  },
];
