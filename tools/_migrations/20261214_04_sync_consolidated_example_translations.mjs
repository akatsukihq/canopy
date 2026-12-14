export const scope = "global";
export const summary =
  "Sync English translation message keys for consolidated toolbar examples and Code Screenshot padding choices.";

const TARGET_TOOL_IDS = [
  "design.code-screenshot",
  "design.svg-optimizer",
  "design.latex-editor",
  "devtools.tailwind-playground",
];

function syncSpecMessagesIntoTranslations(translations, spec) {
  if (!translations || typeof translations !== "object" || !spec || typeof spec !== "object") {
    return translations;
  }
  const en = translations.en;
  if (!en || typeof en !== "object" || !en.messages || typeof en.messages !== "object") {
    return translations;
  }

  const nextMessages = { ...en.messages };

  // Sync content.examples.<index>.label
  const examples = spec.content?.examples;
  if (Array.isArray(examples)) {
    for (const key of Object.keys(nextMessages)) {
      if (/^content\.examples\.\d+\.label$/.test(key)) {
        delete nextMessages[key];
      }
    }
    examples.forEach((example, index) => {
      if (example && typeof example.label === "string") {
        nextMessages[`content.examples.${index}.label`] = example.label;
      }
    });
  }

  // Sync settings.fields.<field>.choices.<value>.label when present
  const fields = spec.settings?.fields;
  if (fields && typeof fields === "object") {
    for (const [fieldKey, field] of Object.entries(fields)) {
      if (field && typeof field === "object" && Array.isArray(field.choices)) {
        for (const choice of field.choices) {
          if (choice && typeof choice.value === "string" && typeof choice.label === "string") {
            nextMessages[`settings.fields.${fieldKey}.choices.${choice.value}.label`] = choice.label;
          }
        }
      }
    }
  }

  return {
    ...translations,
    en: {
      ...en,
      messages: nextMessages,
    },
  };
}

export async function up({ tx }) {
  const { rows } = await tx.query(
    `SELECT tool_id, spec, translations
     FROM managed_tools
     WHERE tool_id = ANY($1)
       AND spec IS NOT NULL
     FOR UPDATE`,
    [TARGET_TOOL_IDS],
  );

  for (const row of rows) {
    const nextTranslations = syncSpecMessagesIntoTranslations(row.translations, row.spec);
    await tx.query(
      `UPDATE managed_tools
       SET translations = $1::jsonb,
           updated_at = now()
       WHERE tool_id = $2`,
      [JSON.stringify(nextTranslations), row.tool_id],
    );
  }
}
