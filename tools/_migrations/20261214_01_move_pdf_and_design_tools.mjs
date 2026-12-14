export const scope = "global";
export const summary = "Move PDF tools from media to pdf and color/diagram tools from devtools to design.";

const MOVED_TOOLS = [
  // PDF tools: media.* -> pdf.*
  { fromId: "media.image-to-pdf", toId: "pdf.image-to-pdf", toApp: "pdf" },
  { fromId: "media.pdf-to-jpg", toId: "pdf.pdf-to-jpg", toApp: "pdf" },
  { fromId: "media.pdf-to-png", toId: "pdf.pdf-to-png", toApp: "pdf" },
  { fromId: "media.merge-pdf", toId: "pdf.merge-pdf", toApp: "pdf" },
  { fromId: "media.split-pdf", toId: "pdf.split-pdf", toApp: "pdf" },
  { fromId: "media.extract-pdf-pages", toId: "pdf.extract-pdf-pages", toApp: "pdf" },
  { fromId: "media.reorder-pdf-pages", toId: "pdf.reorder-pdf-pages", toApp: "pdf" },
  { fromId: "media.rotate-pdf-pages", toId: "pdf.rotate-pdf-pages", toApp: "pdf" },
  { fromId: "media.delete-pdf-pages", toId: "pdf.delete-pdf-pages", toApp: "pdf" },
  { fromId: "media.crop-pdf", toId: "pdf.crop-pdf", toApp: "pdf" },
  { fromId: "media.resize-pdf-pages", toId: "pdf.resize-pdf-pages", toApp: "pdf" },
  { fromId: "media.compress-pdf", toId: "pdf.compress-pdf", toApp: "pdf" },
  { fromId: "media.watermark-pdf", toId: "pdf.watermark-pdf", toApp: "pdf" },
  { fromId: "media.add-page-numbers", toId: "pdf.add-page-numbers", toApp: "pdf" },
  { fromId: "media.redact-pdf", toId: "pdf.redact-pdf", toApp: "pdf" },
  { fromId: "media.protect-pdf", toId: "pdf.protect-pdf", toApp: "pdf" },
  { fromId: "media.unlock-pdf", toId: "pdf.unlock-pdf", toApp: "pdf" },
  // Design tools: devtools.* -> design.*
  { fromId: "devtools.border-radius-generator", toId: "design.border-radius-generator", toApp: "design" },
  { fromId: "devtools.color-converter", toId: "design.color-converter", toApp: "design" },
  { fromId: "devtools.color-picker", toId: "design.color-picker", toApp: "design" },
  { fromId: "devtools.contrast-checker", toId: "design.contrast-checker", toApp: "design" },
  { fromId: "devtools.css-box-shadow", toId: "design.css-box-shadow", toApp: "design" },
  { fromId: "devtools.css-unit-converter", toId: "design.css-unit-converter", toApp: "design" },
  { fromId: "devtools.diagram-generator", toId: "design.diagram-generator", toApp: "design" },
  { fromId: "devtools.gradient-generator", toId: "design.gradient-generator", toApp: "design" },
  { fromId: "devtools.hex-to-hsl", toId: "design.hex-to-hsl", toApp: "design" },
  { fromId: "devtools.hex-to-rgb", toId: "design.hex-to-rgb", toApp: "design" },
  { fromId: "devtools.image-color-picker", toId: "design.image-color-picker", toApp: "design" },
  { fromId: "devtools.palette-generator", toId: "design.palette-generator", toApp: "design" },
  { fromId: "devtools.rgb-to-hex", toId: "design.rgb-to-hex", toApp: "design" },
];

const ID_MAP = new Map(MOVED_TOOLS.map((m) => [m.fromId, m.toId]));

function rewriteSpecIds(spec, overrides) {
  if (!spec || typeof spec !== "object") return spec;
  const next = { ...spec };
  if (overrides) {
    next.toolId = overrides.toId;
    next.app = overrides.toApp;
  }
  if (next.content && typeof next.content === "object" && Array.isArray(next.content.relatedToolIds)) {
    const mapped = next.content.relatedToolIds.map((id) => ID_MAP.get(id) ?? id);
    next.content = { ...next.content, relatedToolIds: mapped };
  }
  return next;
}

export async function up({ tx }) {
  const { rows: maxRows } = await tx.query(
    "SELECT app, COALESCE(MAX(sort_order), -1)::integer AS max_order FROM managed_tools GROUP BY app",
  );
  const nextOrder = new Map(maxRows.map((row) => [row.app, Number(row.max_order) + 1]));

  for (const move of MOVED_TOOLS) {
    const { rows } = await tx.query(
      "SELECT tool_id, app, spec, spec_draft FROM managed_tools WHERE tool_id = $1 FOR UPDATE",
      [move.fromId],
    );
    const row = rows[0];
    if (!row) continue;

    const order = nextOrder.get(move.toApp) ?? 0;
    nextOrder.set(move.toApp, order + 1);

    const nextSpec = rewriteSpecIds(row.spec, move);
    const nextDraft = rewriteSpecIds(row.spec_draft, move);

    await tx.query(
      `UPDATE managed_tools
       SET tool_id = $1,
           app = $2,
           sort_order = $3,
           spec = $4::json,
           spec_draft = $5::json,
           updated_at = now()
       WHERE tool_id = $6`,
      [
        move.toId,
        move.toApp,
        order,
        nextSpec === null ? null : JSON.stringify(nextSpec),
        nextDraft === null ? null : JSON.stringify(nextDraft),
        move.fromId,
      ],
    );
  }

  // Rewrite relatedToolIds across all remaining managed_tools rows.
  const { rows: allRows } = await tx.query(
    "SELECT tool_id, spec, spec_draft FROM managed_tools WHERE spec IS NOT NULL OR spec_draft IS NOT NULL",
  );
  for (const row of allRows) {
    const origSpecJson = row.spec === null ? null : JSON.stringify(row.spec);
    const origDraftJson = row.spec_draft === null ? null : JSON.stringify(row.spec_draft);
    const nextSpec = rewriteSpecIds(row.spec, null);
    const nextDraft = rewriteSpecIds(row.spec_draft, null);
    const nextSpecJson = nextSpec === null ? null : JSON.stringify(nextSpec);
    const nextDraftJson = nextDraft === null ? null : JSON.stringify(nextDraft);

    if (nextSpecJson !== origSpecJson || nextDraftJson !== origDraftJson) {
      await tx.query(
        "UPDATE managed_tools SET spec = $1::json, spec_draft = $2::json, updated_at = now() WHERE tool_id = $3",
        [nextSpecJson, nextDraftJson, row.tool_id],
      );
    }
  }

  // Rewrite saved_tools bookmarks in user_preferences if table exists.
  const { rows: prefCheck } = await tx.query("SELECT to_regclass('user_preferences') AS tbl");
  if (prefCheck[0]?.tbl) {
    const { rows: prefs } = await tx.query("SELECT user_id, value FROM user_preferences WHERE key = 'saved_tools'");
    for (const pref of prefs) {
      if (!Array.isArray(pref.value)) continue;
      let changed = false;
      const nextValue = pref.value.map((id) => {
        const mapped = typeof id === "string" ? ID_MAP.get(id) : undefined;
        if (mapped) {
          changed = true;
          return mapped;
        }
        return id;
      });
      if (changed) {
        const deduped = [...new Set(nextValue)];
        await tx.query(
          "UPDATE user_preferences SET value = $1::jsonb, updated_at = now() WHERE user_id = $2 AND key = 'saved_tools'",
          [JSON.stringify(deduped), pref.user_id],
        );
      }
    }
  }
}
