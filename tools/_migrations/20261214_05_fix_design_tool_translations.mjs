export const scope = "global";
export const summary =
  "Clean up spurious settings.fields.* translation keys and sync settings.<field>.choices.<value>.label for design tools.";

const TARGET_TOOL_IDS = [
  "design.code-screenshot",
  "design.svg-optimizer",
  "design.latex-editor",
  "devtools.tailwind-playground",
];

function repairTranslations(translations, spec) {
  if (!translations || typeof translations !== "object" || !spec || typeof spec !== "object") {
    return translations;
  }
  const en = translations.en;
  if (!en || typeof en !== "object" || !en.messages || typeof en.messages !== "object") {
    return translations;
  }

  const nextMessages = { ...en.messages };

  // Remove accidental settings.fields.* keys added by migration 20261214_04.
  for (const key of Object.keys(nextMessages)) {
    if (key.startsWith("settings.fields.")) {
      delete nextMessages[key];
    }
  }

  // Sync settings.<fieldKey>.choices.<value>.label from spec.
  const fields = spec.settings?.fields;
  if (fields && typeof fields === "object") {
    for (const [fieldKey, field] of Object.entries(fields)) {
      if (field && typeof field === "object" && Array.isArray(field.choices)) {
        const prefix = `settings.${fieldKey}.choices.`;
        for (const key of Object.keys(nextMessages)) {
          if (key.startsWith(prefix)) delete nextMessages[key];
        }
        for (const choice of field.choices) {
          if (choice && typeof choice.value === "string" && typeof choice.label === "string") {
            nextMessages[`${prefix}${choice.value}.label`] = choice.label;
          }
        }
      }
    }
  }

  // Sync content.examples.<index>.label from spec.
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
    const nextTranslations = repairTranslations(row.translations, row.spec);
    await tx.query(
      `UPDATE managed_tools
       SET translations = $1::jsonb,
           updated_at = now()
       WHERE tool_id = $2`,
      [JSON.stringify(nextTranslations), row.tool_id],
    );
  }
}
