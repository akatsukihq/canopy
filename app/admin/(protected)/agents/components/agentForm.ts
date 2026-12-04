import { agentInputSchema, type Agent, type AgentInput } from "@/lib/agents/types.ts";

/** Editable form state: text-friendly stand-ins for aliases, model, command and the output schema. */
export type AgentForm = Omit<AgentInput, "aliases" | "model" | "command" | "outputSchema"> & {
  aliases: string;
  model: string;
  command: string;
  outputMode: "text" | "structured";
  schemaText: string;
};

export const DEFAULT_SCHEMA_TEXT = JSON.stringify({ type: "object", properties: {}, required: [] }, null, 2);

export function emptyAgentForm(): AgentForm {
  return {
    key: "",
    name: "",
    description: "",
    command: "",
    aliases: "",
    persona: "",
    model: "",
    effort: "medium",
    sections: [],
    defaultFor: [],
    outputMode: "text",
    schemaText: DEFAULT_SCHEMA_TEXT,
    proposesDocument: false,
    requiresDocument: false,
    webSearch: false,
    builtinTools: [],
    skillIds: [],
    mcpTools: [],
    subagents: { mode: "none", agentIds: [] },
    customTools: [],
    connections: [],
    enabled: true,
  };
}

export function agentToForm(agent: Agent): AgentForm {
  return {
    key: agent.key,
    name: agent.name,
    description: agent.description,
    command: agent.command ?? "",
    aliases: agent.aliases.join(", "),
    persona: agent.persona,
    model: agent.model ?? "",
    effort: agent.effort,
    sections: [...agent.sections],
    defaultFor: [...agent.defaultFor],
    outputMode: agent.outputSchema ? "structured" : "text",
    schemaText: agent.outputSchema ? JSON.stringify(agent.outputSchema, null, 2) : DEFAULT_SCHEMA_TEXT,
    proposesDocument: agent.proposesDocument,
    requiresDocument: agent.requiresDocument,
    webSearch: agent.webSearch,
    builtinTools: [...agent.builtinTools],
    skillIds: [...agent.skillIds],
    mcpTools: agent.mcpTools.map((ref) => ({ serverId: ref.serverId, tool: ref.tool })),
    subagents: { mode: agent.subagents.mode, agentIds: [...agent.subagents.agentIds] },
    // Saved secrets are null: "keep the stored value".
    customTools: agent.customTools.map(({ toolId, inputs, savedSecrets }) => ({
      toolId,
      inputs: { ...inputs, ...Object.fromEntries(savedSecrets.map((id) => [id, null])) },
    })),
    connections: agent.connections.map(({ connectionId, inputs, savedSecrets }) => ({
      connectionId,
      inputs: { ...inputs, ...Object.fromEntries(savedSecrets.map((id) => [id, null])) },
    })),
    enabled: agent.enabled,
  };
}

export function schemaTextError(text: string): string | null {
  try {
    JSON.parse(text);
    return null;
  } catch (error) {
    return `This is not valid JSON: ${error instanceof Error ? error.message : "check the syntax"}.`;
  }
}

/** Parses the form into a validated payload, or returns per-field messages. */
export function parseAgentForm(
  form: AgentForm,
): { ok: true; input: AgentInput } | { ok: false; errors: Record<string, string> } {
  let outputSchema: Record<string, unknown> | null = null;
  const errors: Record<string, string> = {};
  if (form.outputMode === "structured") {
    const jsonError = schemaTextError(form.schemaText);
    if (jsonError) errors.outputSchema = jsonError;
    else outputSchema = JSON.parse(form.schemaText);
  }
  const parsed = agentInputSchema.safeParse({
    key: form.key,
    name: form.name,
    description: form.description,
    command: form.command.trim() || null,
    aliases: form.aliases
      .split(",")
      .map((alias) => alias.trim())
      .filter(Boolean),
    persona: form.persona,
    model: form.model.trim() || null,
    effort: form.effort,
    sections: form.sections,
    // Only meaningful when an article is proposed or required.
    defaultFor: form.defaultFor.filter((section) => form.sections.includes(section)),
    outputSchema,
    proposesDocument: form.proposesDocument,
    requiresDocument: form.requiresDocument,
    webSearch: form.webSearch,
    builtinTools: form.builtinTools,
    skillIds: form.skillIds,
    mcpTools: form.mcpTools,
    subagents: form.subagents,
    customTools: form.customTools,
    connections: form.connections,
    enabled: form.enabled,
  });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0] ?? "form");
      errors[field] ??= issue.message;
    }
  }
  return Object.keys(errors).length || !parsed.success ? { ok: false, errors } : { ok: true, input: parsed.data };
}

export function toggle<T>(list: readonly T[], item: T, on: boolean): T[] {
  return on ? (list.includes(item) ? [...list] : [...list, item]) : list.filter((entry) => entry !== item);
}
