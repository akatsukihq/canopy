"use client";

import { useEditableScreenForm } from "@/app/admin/(protected)/components/assistant/AdminFrontendActionsContext";
import { toast, Toaster } from "@/components/ui/index.tsx";
import type { ScreenFieldSpec } from "@/lib/admin/frontendActions.ts";
import type { ToolConnection } from "@/lib/agents/toolConnections.ts";
import type { CustomTool } from "@/lib/agents/toolTypes.ts";
import {
  AGENT_SECTIONS,
  BUILTIN_TOOLS,
  type Agent,
  type AgentSection,
  type BuiltinTool,
  type McpServer,
  type Skill,
} from "@/lib/agents/types.ts";
import { AI_EFFORTS } from "@/lib/ai/types.ts";
import { appHref } from "@/lib/routing/subdomains.ts";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { deleteAgent, saveAgent } from "../actions";
import { agentToForm, emptyAgentForm, parseAgentForm, type AgentForm } from "./agentForm";
import { OutputSection } from "./AgentOutputSection";
import { AvailabilitySection, IdentitySection, ModelSection, PersonaSection } from "./AgentBasicSections";
import { SkillsSection, ToolsSection } from "./AgentCapabilitySections";
import { CustomToolsSection, customToolErrors } from "./AgentCustomToolsSection";
import { SubagentsSection } from "./AgentSubagentsSection";
import { DeleteButton } from "./DeleteButton";
import { EditorHeader } from "./EditorHeader";
import { SaveActions } from "./SaveActions";

const AGENT_FIELDS: Record<string, ScreenFieldSpec> = {
  key: { type: "string", description: "Unique lowercase slug key (letters, numbers, hyphens).", required: true },
  name: { type: "string", description: "Display name of the agent.", required: true },
  description: { type: "string", description: "Short summary shown in pickers (max 300 chars).", required: true },
  command: { type: "string", description: "Optional slash command without leading slash (empty string clears it)." },
  aliases: { type: "string", description: "Comma-separated slash command aliases." },
  persona: { type: "string", description: "Agent role and instructions in Markdown.", required: true },
  model: { type: "string", description: "Provider model ID, or empty string for platform default." },
  effort: { type: "string", enum: AI_EFFORTS, description: "Reasoning effort level." },
  sections: {
    type: "array",
    items: `string (${AGENT_SECTIONS.join(" | ")})`,
    description: "Assistant sections where this agent is available.",
  },
  defaultFor: {
    type: "array",
    items: `string (${AGENT_SECTIONS.join(" | ")})`,
    description: "Sections where this agent is the default (must also be in sections).",
  },
  outputMode: {
    type: "string",
    enum: ["text", "structured"],
    description: "Whether the agent returns free text or JSON matching schemaText.",
  },
  schemaText: { type: "string", description: "JSON Schema string used when outputMode is 'structured'." },
  proposesDocument: { type: "boolean", description: "Whether the agent can propose full document edits." },
  requiresDocument: { type: "boolean", description: "Whether the agent requires an open document to run." },
  webSearch: { type: "boolean", description: "Whether web search is enabled." },
  builtinTools: {
    type: "array",
    items: `string (${BUILTIN_TOOLS.join(" | ")})`,
    description: "Built-in server tools granted to this agent.",
  },
  skillIds: {
    type: "array",
    items: "string (skill id from options.skills)",
    description: "IDs of skills attached to this agent.",
  },
  enabled: { type: "boolean", description: "Whether this agent is active." },
};

const VALID_SECTIONS = new Set<string>(AGENT_SECTIONS);
const VALID_BUILTIN_TOOLS = new Set<string>(BUILTIN_TOOLS);

function parseStringListField<T extends string>(
  raw: unknown,
  fieldName: string,
  allowed: ReadonlySet<string>,
  rejected: string[],
  invalidDetail = "unknown or invalid values",
): { ok: true; value: T[] } | { ok: false } {
  if (!Array.isArray(raw)) {
    rejected.push(`${fieldName}: expected an array of strings.`);
    return { ok: false };
  }
  const invalid: string[] = [];
  const valid: T[] = [];
  for (const item of raw) {
    if (typeof item === "string" && allowed.has(item)) {
      valid.push(item as T);
    } else {
      invalid.push(String(item));
    }
  }
  if (invalid.length > 0) {
    rejected.push(`${fieldName}: ${invalidDetail} (${invalid.join(", ")}).`);
    return { ok: false };
  }
  return { ok: true, value: [...new Set(valid)] };
}

export function AgentEditor({
  agent,
  others,
  skills,
  mcpServers,
  tools,
  connections,
  modelChoices,
  canEdit,
}: {
  agent: Agent | null;
  others: readonly { id: string; name: string; description: string }[];
  skills: readonly Skill[];
  mcpServers: readonly McpServer[];
  tools: readonly CustomTool[];
  connections: readonly ToolConnection[];
  modelChoices: { models: readonly string[]; defaultModel: string };
  canEdit: boolean;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(() => (agent ? agentToForm(agent) : emptyAgentForm()));
  const [form, setForm] = useState(saved);
  const [version, setVersion] = useState(agent?.version);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const set = (patch: Partial<AgentForm>) => {
    setForm((current) => ({ ...current, ...patch }));
    setErrors({});
  };

  const validSkillIds = new Set(skills.map((s) => s.id));

  useEditableScreenForm({
    screenId: "admin.agentEditor",
    title: "Agent",
    description: "Current AI agent editor form values, available options, and validation state (secrets omitted).",
    fields: AGENT_FIELDS,
    canEdit,
    busy: saving,
    form,
    saved,
    setForm,
    errors,
    onMutate: () => setErrors({}),
    serializeForm: (current) => ({
      key: current.key,
      name: current.name,
      description: current.description,
      command: current.command,
      aliases: current.aliases,
      persona: current.persona,
      model: current.model,
      effort: current.effort,
      sections: current.sections,
      defaultFor: current.defaultFor,
      outputMode: current.outputMode,
      schemaText: current.schemaText,
      proposesDocument: current.proposesDocument,
      requiresDocument: current.requiresDocument,
      webSearch: current.webSearch,
      builtinTools: current.builtinTools,
      skillIds: current.skillIds,
      mcpTools: current.mcpTools,
      subagents: current.subagents,
      enabled: current.enabled,
      attachedCustomToolIds: current.customTools.map((tool) => tool.toolId),
      attachedConnectionIds: current.connections.map((conn) => conn.connectionId),
    }),
    getMeta: () => ({
      mode: agent ? "edit" : "create",
      agentId: agent?.id ?? null,
    }),
    getOptions: () => ({
      models: modelChoices.models,
      defaultModel: modelChoices.defaultModel,
      sections: AGENT_SECTIONS,
      efforts: AI_EFFORTS,
      builtinTools: BUILTIN_TOOLS,
      skills: skills.map((s) => ({ id: s.id, key: s.key, name: s.name })),
    }),
    fieldParsers: {
      sections: (raw, { rejected }) => parseStringListField<AgentSection>(raw, "sections", VALID_SECTIONS, rejected),
      defaultFor: (raw, { form: current, patch, rejected }) => {
        const parsed = parseStringListField<AgentSection>(raw, "defaultFor", VALID_SECTIONS, rejected);
        if (!parsed.ok) return parsed;
        const allowedSections = new Set<string>(patch.sections ?? current.sections);
        const disallowed = parsed.value.filter((section) => !allowedSections.has(section));
        if (disallowed.length > 0) {
          rejected.push(`defaultFor: sections must also be enabled in sections (${disallowed.join(", ")}).`);
          return { ok: false };
        }
        return parsed;
      },
      builtinTools: (raw, { rejected }) =>
        parseStringListField<BuiltinTool>(raw, "builtinTools", VALID_BUILTIN_TOOLS, rejected),
      skillIds: (raw, { rejected }) =>
        parseStringListField<string>(raw, "skillIds", validSkillIds, rejected, "unknown skill IDs"),
    },
    applyPatch: (current, patch, changedKeys, mode) => {
      const next: AgentForm = { ...current, ...patch };
      if ((patch.sections && patch.defaultFor === undefined) || (mode === "unset" && patch.defaultFor !== undefined)) {
        const allowedSections = new Set<string>(next.sections);
        const pruned = next.defaultFor.filter((section) => allowedSections.has(section));
        if (pruned.length !== next.defaultFor.length) {
          next.defaultFor = pruned;
          if (mode === "set" && !changedKeys.includes("defaultFor")) changedKeys.push("defaultFor");
        }
      }
      return next;
    },
    preserveOnDiscard: (current, savedForm) => ({
      ...savedForm,
      customTools: current.customTools,
      connections: current.connections,
      mcpTools: current.mcpTools,
      subagents: current.subagents,
    }),
    validate: (nextForm) => {
      const parsed = parseAgentForm(nextForm);
      return parsed.ok ? undefined : parsed.errors;
    },
  });

  async function save() {
    const parsed = parseAgentForm(form);
    const inputErrors = customToolErrors(form, tools, connections);
    if (!parsed.ok || Object.keys(inputErrors).length) {
      const nextErrors = { ...(parsed.ok ? {} : parsed.errors), ...inputErrors };
      setErrors(nextErrors);
      toast.error(nextErrors.form ?? "Some fields need attention. See the messages beside each field.");
      return;
    }
    setSaving(true);
    try {
      const result = await saveAgent(agent?.id ?? null, parsed.input, version);
      if (!result.ok) {
        setErrors(result.fieldErrors ?? {});
        toast.error(result.error);
        return;
      }
      const next = result.data as Agent;
      toast.success("Agent saved.");
      if (!agent) {
        router.replace(appHref(`/admin/agents/${next.id}`));
        return;
      }
      setSaved(form);
      setVersion(next.version);
      router.refresh();
    } catch {
      toast.error("Unable to save the agent. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  async function remove(): Promise<string | null> {
    if (!agent) return null;
    const result = await deleteAgent(agent.id);
    if (!result.ok) return result.error;
    router.replace(appHref("/admin/agents"));
    return null;
  }

  const section = { form, set, errors, disabled: !canEdit || saving };
  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      <Toaster position="top-right" />
      <EditorHeader
        actions={
          canEdit ? (
            <SaveActions
              dirty={dirty}
              onDiscard={() => {
                setForm(saved);
                setErrors({});
              }}
              onSave={save}
              saving={saving}
            >
              {agent ? (
                <DeleteButton
                  description="This permanently deletes the agent. Agents that use it as a subagent must be updated first."
                  label="Delete agent"
                  name={agent.name}
                  onConfirm={remove}
                />
              ) : null}
            </SaveActions>
          ) : null
        }
        backHref={appHref("/admin/agents")}
        backLabel="Back to agents"
        description={canEdit ? undefined : "You can view this agent but not change it."}
        title={agent ? agent.name : "New agent"}
      />
      {/* One scroll below xl; from xl up each column scrolls on its own. */}
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain pb-2 xl:grid xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] xl:overflow-hidden xl:pb-0">
        <div className="grid min-w-0 shrink-0 grid-cols-[minmax(0,1fr)] auto-rows-max content-start gap-5 xl:min-h-0 xl:overflow-y-auto xl:overscroll-contain xl:pb-2">
          <IdentitySection {...section} />
          <PersonaSection {...section} />
          <OutputSection {...section} />
        </div>
        <div className="grid min-w-0 shrink-0 grid-cols-[minmax(0,1fr)] auto-rows-max content-start gap-5 xl:min-h-0 xl:overflow-y-auto xl:overscroll-contain xl:pb-2">
          <AvailabilitySection {...section} />
          <ModelSection {...section} {...modelChoices} />
          <ToolsSection {...section} mcpServers={mcpServers} />
          <CustomToolsSection
            {...section}
            connections={connections}
            saved={agent?.customTools ?? []}
            savedConnections={agent?.connections ?? []}
            tools={tools}
          />
          <SkillsSection {...section} skills={skills} />
          <SubagentsSection {...section} others={others} />
        </div>
      </div>
    </div>
  );
}
