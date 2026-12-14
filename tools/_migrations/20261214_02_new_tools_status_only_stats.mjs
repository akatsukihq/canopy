export const scope = "global";
export const summary =
  "Move secondary result stats to the workspace bottom status bar (resultStats: status-only) for newly added tools.";

const STATUS_ONLY_TOOL_IDS = [
  "pdf.pdf-ocr",
  "pdf.pdf-to-text",
  "pdf.compare-pdf",
  "pdf.markdown-to-pdf",
  "devtools.graphql-formatter",
  "devtools.curl-to-code",
  "devtools.cidr-calculator",
  "devtools.chmod-calculator",
  "devtools.docker-compose-converter",
  "devtools.env-to-json",
  "devtools.gitignore-generator",
  "design.svg-optimizer",
];

function applyStatusOnly(spec) {
  if (!spec || typeof spec !== "object") return spec;
  if (spec.resultStats === "status-only") return spec;
  return { ...spec, resultStats: "status-only" };
}

export async function up({ tx }) {
  const { rows } = await tx.query(
    `SELECT tool_id, spec, spec_draft
     FROM managed_tools
     WHERE tool_id = ANY($1)
       AND (spec IS NOT NULL OR spec_draft IS NOT NULL)
     FOR UPDATE`,
    [STATUS_ONLY_TOOL_IDS],
  );

  for (const row of rows) {
    const nextSpec = applyStatusOnly(row.spec);
    const nextDraft = applyStatusOnly(row.spec_draft);
    await tx.query(
      `UPDATE managed_tools
       SET spec = $1::json,
           spec_draft = $2::json,
           updated_at = now()
       WHERE tool_id = $3`,
      [
        nextSpec === null ? null : JSON.stringify(nextSpec),
        nextDraft === null ? null : JSON.stringify(nextDraft),
        row.tool_id,
      ],
    );
  }
}
