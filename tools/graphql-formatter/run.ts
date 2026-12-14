import type { ToolResult } from "../../lib/tool-framework/result.ts";
import type { ToolRun } from "../../lib/tool-framework/run.ts";
import { buildGraphQLHttpPayload, formatGraphQL, minifyGraphQL, parseGraphQL } from "./graphql.ts";

type Settings = {
  readonly mode: string;
  readonly indent: string;
  readonly sortFields: boolean;
  readonly variablesJson: string;
};

function resolveIndent(value: string): string {
  if (value === "4") return "    ";
  if (value === "tab") return "\t";
  return "  ";
}

export const run: ToolRun<Settings> = (ctx): ToolResult => {
  ctx.signal.throwIfAborted();

  const indent = resolveIndent(ctx.settings.indent);
  const sortFields = Boolean(ctx.settings.sortFields);
  const mode = ctx.settings.mode;
  const doc = parseGraphQL(ctx.input.text);

  let code: string;
  let language: string;
  let downloadName: string;

  if (mode === "minify") {
    code = minifyGraphQL(ctx.input.text, sortFields);
    language = "graphql";
    downloadName = "query.min.graphql";
  } else if (mode === "json-payload") {
    code = buildGraphQLHttpPayload(ctx.input.text, {
      indent,
      sortFields,
      variablesJson: ctx.settings.variablesJson,
    });
    language = "json";
    downloadName = "graphql-payload.json";
  } else {
    code = formatGraphQL(doc, { indent, sortFields });
    language = "graphql";
    downloadName = "query.graphql";
  }

  const opCount = doc.definitions.filter((d) => d.kind === "OperationDefinition").length;
  const fragCount = doc.definitions.filter((d) => d.kind === "FragmentDefinition").length;
  const sdlCount = doc.definitions.length - opCount - fragCount;

  const stats = [
    { label: "Definitions", value: String(doc.definitions.length) },
    ...(opCount > 0 ? [{ label: "Operations", value: String(opCount) }] : []),
    ...(fragCount > 0 ? [{ label: "Fragments", value: String(fragCount) }] : []),
    ...(sdlCount > 0 ? [{ label: "Schema types", value: String(sdlCount) }] : []),
    { label: "Output size", value: `${code.length} chars` },
  ];

  return {
    render: "code",
    code,
    language,
    downloadName,
    stats,
  };
};

export default run;
