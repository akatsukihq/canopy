"use client";

import { useMemo, useRef } from "react";
import {
  Bot,
  FileText,
  Flag,
  History,
  ListChecks,
  Newspaper,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Users,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { AgentSummary } from "@/lib/agents/types";
import type { AssistantIntegrationUI } from "@/components/assistant/types";
import { SETTINGS_SECTIONS } from "@/lib/admin/settingsSections";
import { internalSubdomainPath } from "@/lib/routing/subdomains";

export type AdminScreenDescriptor = {
  label: string;
  section: string;
  entityId?: string;
};

const AGENT_ICONS: Record<string, LucideIcon> = {
  "admin-copilot": Sparkles,
};

const SETTINGS_SECTION_LABEL = new Map<string, string>(SETTINGS_SECTIONS.map((entry) => [entry.slug, entry.label]));

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function titleCaseSlug(slug: string): string {
  const words = slug.replace(/[-_]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Admin workspace";
}

/**
 * Produces a concise, human-readable label and section key for any `/admin/*`
 * (or admin-subdomain) pathname.
 */
export function describeCurrentAdminScreen(pathname: string): AdminScreenDescriptor {
  const stripped = (pathname || "/").split(/[?#]/, 1)[0] || "/";
  const normalized = internalSubdomainPath("admin", stripped).replace(/\/+$/, "") || "/admin";
  const rest = normalized.startsWith("/admin/")
    ? normalized.slice("/admin/".length)
    : normalized === "/admin"
      ? ""
      : normalized.replace(/^\/+/, "");

  const segments = rest ? rest.split("/").filter(Boolean).map(decodeSegment) : [];
  const [section, second, third] = segments;

  if (!section) {
    return { label: "Overview", section: "overview" };
  }

  switch (section) {
    case "tools": {
      if (!second) return { label: "Tools catalog", section: "tools" };
      if (third === "preview") return { label: `Tool preview · ${second}`, section: "tools", entityId: second };
      return { label: `Tool · ${second}`, section: "tools", entityId: second };
    }
    case "blog": {
      if (!second) return { label: "Blog posts", section: "blog" };
      if (second === "taxonomy") return { label: "Blog taxonomy", section: "blog" };
      if (second === "new") return { label: "New blog post", section: "blog" };
      if (third === "history") return { label: "Blog history", section: "blog", entityId: second };
      if (third === "preview") return { label: "Blog preview", section: "blog", entityId: second };
      return { label: "Blog editor", section: "blog", entityId: second };
    }
    case "templates": {
      if (!second) return { label: "Templates", section: "templates" };
      if (second === "new") return { label: "New template", section: "templates" };
      if (second === "import") return { label: "Import template", section: "templates" };
      if (third === "manage") return { label: "Template settings", section: "templates", entityId: second };
      if (third === "preview") return { label: "Template preview", section: "templates", entityId: second };
      return { label: "Template editor", section: "templates", entityId: second };
    }
    case "users":
      return { label: "Users", section: "users" };
    case "roles": {
      if (!second) return { label: "Roles", section: "roles" };
      return { label: "Role editor", section: "roles", entityId: second };
    }
    case "features":
      return { label: "Feature flags", section: "features" };
    case "audit":
      return { label: "Audit history", section: "audit" };
    case "design-system":
      return { label: "Design system", section: "design-system" };
    case "agents": {
      if (!second) return { label: "AI agents", section: "agents" };
      if (second === "pet") return { label: "Pet settings", section: "agents" };
      if (second === "new") return { label: "New AI agent", section: "agents" };
      if (second === "skills") {
        return third
          ? { label: "Agent skill", section: "agents", entityId: third }
          : { label: "Agent skills", section: "agents" };
      }
      if (second === "mcp") {
        return third
          ? { label: "MCP server", section: "agents", entityId: third }
          : { label: "MCP servers", section: "agents" };
      }
      if (second === "tools") {
        return third
          ? { label: "Custom tool", section: "agents", entityId: third }
          : { label: "Custom tools", section: "agents" };
      }
      if (second === "connections") {
        if (!third) return { label: "Tool connections", section: "agents" };
        if (third === "import") return { label: "Import connection", section: "agents" };
        return { label: "Tool connection", section: "agents", entityId: third };
      }
      return { label: "AI agent", section: "agents", entityId: second };
    }
    case "settings": {
      if (!second) return { label: "Settings", section: "settings" };
      const sectionLabel = SETTINGS_SECTION_LABEL.get(second) ?? titleCaseSlug(second);
      return { label: `Settings · ${sectionLabel}`, section: "settings", entityId: second };
    }
    default:
      return { label: titleCaseSlug(section), section, ...(second ? { entityId: second } : {}) };
  }
}

function launchActionsFor(screen: AdminScreenDescriptor): AssistantIntegrationUI["launchActions"] {
  switch (screen.section) {
    case "tools":
      return [
        ...(screen.entityId
          ? [
              {
                label: "Inspect this tool",
                description: "Status, metadata, and recent audit activity",
                instruction: `Inspect the current tool (${screen.entityId}): summarize its status, key metadata, and recent audit changes.`,
                icon: Wrench,
              },
            ]
          : []),
        {
          label: "Inspect disabled or draft tools",
          description: "Find tools needing review or activation",
          instruction: "List disabled, archived, or draft tools in the catalog and highlight what needs attention.",
          icon: ListChecks,
        },
        {
          label: "Check system limits & feature flags",
          description: "Current platform caps and rollouts",
          instruction: "Summarize active feature flags and current system limits.",
          icon: SlidersHorizontal,
        },
        {
          label: "Recent audit activity",
          description: "Latest changes across tools and settings",
          instruction: "Show recent admin audit events related to tools and platform settings.",
          icon: History,
        },
      ];

    case "blog":
      return [
        ...(screen.entityId
          ? [
              {
                label: "Inspect this blog post",
                description: "Status, metadata, and recent edits",
                instruction:
                  "Inspect the current blog post and summarize its publication state, metadata, and recent audit history.",
                icon: Newspaper,
              },
            ]
          : []),
        {
          label: "List drafts & recent changes",
          description: "Posts awaiting review or publication",
          instruction: "List current blog drafts and summarize recent blog changes from the audit log.",
          icon: ListChecks,
        },
        {
          label: "Recent audit activity",
          description: "Latest changes across admin",
          instruction: "Show the most recent admin audit events and summarize what changed.",
          icon: History,
        },
        {
          label: "Check feature flags & limits",
          description: "Current platform rollouts and caps",
          instruction: "Summarize active feature flags and current system limits.",
          icon: Flag,
        },
      ];

    case "templates":
      return [
        ...(screen.entityId
          ? [
              {
                label: "Inspect this template",
                description: "Publication state and recent updates",
                instruction: "Inspect the current template and summarize its status, version, and recent audit events.",
                icon: FileText,
              },
            ]
          : []),
        {
          label: "Review templates by status",
          description: "Draft, published, and archived templates",
          instruction: "List templates grouped by status and highlight any drafts or recently updated ones.",
          icon: ListChecks,
        },
        {
          label: "Recent audit activity",
          description: "Latest template and admin changes",
          instruction: "Show recent admin audit events related to templates.",
          icon: History,
        },
      ];

    case "users":
    case "roles":
      return [
        {
          label: "Review users & account status",
          description: "Active, suspended, and recent accounts",
          instruction: "Summarize admin users, their statuses, and assigned roles.",
          icon: Users,
        },
        {
          label: "Audit roles & permissions",
          description: "Compare role capabilities and members",
          instruction: "List all admin roles and summarize their permissions.",
          icon: ShieldCheck,
        },
        {
          label: "Recent access & role changes",
          description: "Latest user and role audit events",
          instruction: "Show recent audit events involving users, roles, or permissions.",
          icon: History,
        },
      ];

    case "features":
      return [
        {
          label: "Summarize feature flags",
          description: "Enabled rollouts and flag states",
          instruction: "List all feature flags with their current state and highlight recently changed ones.",
          icon: Flag,
        },
        {
          label: "Check system limits & settings",
          description: "Current platform caps and config status",
          instruction: "Summarize current system limits and the platform settings overview.",
          icon: SlidersHorizontal,
        },
        {
          label: "Recent flag changes",
          description: "Audit trail for feature flags",
          instruction: "Show recent audit events involving feature flags.",
          icon: History,
        },
      ];

    case "agents":
      return [
        {
          label: "List agents & attached resources",
          description: "Agents, skills, MCP servers, and tools",
          instruction:
            "List configured AI agents, skills, MCP servers, and custom tools with their enabled status and sections.",
          icon: Bot,
        },
        {
          label: "Check AI settings overview",
          description: "Active provider and assistant status",
          instruction: "Summarize the platform settings overview, focusing on AI configuration and system limits.",
          icon: SlidersHorizontal,
        },
        {
          label: "Recent agent changes",
          description: "Latest AI configuration audit events",
          instruction: "Show recent audit events involving AI agents or settings.",
          icon: History,
        },
      ];

    case "settings":
      return [
        {
          label: "Check system limits & settings",
          description: "Current caps and integration status",
          instruction: "Summarize current system limits and the platform settings overview.",
          icon: SlidersHorizontal,
        },
        {
          label: "Check feature flags",
          description: "Active rollouts across the platform",
          instruction: "List feature flags and summarize which ones are currently enabled.",
          icon: Flag,
        },
        {
          label: "Recent settings changes",
          description: "Latest configuration audit events",
          instruction: "Show recent audit events involving platform settings or system limits.",
          icon: History,
        },
      ];

    default:
      return [
        {
          label: "Recent audit activity",
          description: "Latest admin changes and who made them",
          instruction: "Show the most recent admin audit events and summarize what changed.",
          icon: History,
        },
        {
          label: "Search across admin",
          description: "Overview of tools, drafts, users, and flags",
          instruction:
            "Give me a quick overview of the admin workspace: tools catalog status, blog drafts, users, and active feature flags.",
          icon: Search,
        },
        {
          label: "Check system limits & feature flags",
          description: "Current platform caps and rollouts",
          instruction: "Summarize active feature flags and current system limits.",
          icon: SlidersHorizontal,
        },
        {
          label: "Review AI agents & resources",
          description: "Enabled agents, skills, and tools",
          instruction: "List configured AI agents, skills, MCP servers, and custom tools with their enabled status.",
          icon: Bot,
        },
      ];
  }
}

export function useAdminAssistantIntegration({
  agents,
  pathname,
  search,
  onMutated,
}: {
  agents: readonly AgentSummary[];
  pathname: string;
  search: string;
  onMutated: () => void;
}): AssistantIntegrationUI {
  const handledMutatedRuns = useRef(new Set<string>());
  const latestPathname = useRef(pathname);
  const latestSearch = useRef(search);
  const latestOnMutated = useRef(onMutated);

  latestPathname.current = pathname;
  latestSearch.current = search;
  latestOnMutated.current = onMutated;

  return useMemo<AssistantIntegrationUI>(() => {
    const screen = describeCurrentAdminScreen(pathname);

    return {
      key: "admin",
      conversationOperation: "chat",
      agentOperation: "chat",
      attachments: false,
      agents: agents.map((agent) => ({
        id: agent.id,
        name: agent.name,
        command: agent.command ? `/${agent.command}` : "",
        aliases: agent.aliases,
        description: agent.description,
        effort: agent.effort,
        icon: AGENT_ICONS[agent.key] ?? Bot,
      })),
      resourceLabel: "Admin workspace",
      resourceTitle: screen.label,
      contextLabel: "Include current page",
      contextDescription: "Share which admin screen you are viewing so the assistant can inspect it.",
      launchTitle: "Admin assistant",
      placeholder: "Ask about tools, users, flags, blog posts, or audit logs...",
      enabled: agents.length > 0,
      launchActions: launchActionsFor(screen),
      contextProblem: () =>
        agents.length === 0 ? "No admin assistant agent is enabled. Enable one in AI agents to start chatting." : "",
      prepareRequest: ({ agentId, message, retry, includeContext }) => ({
        input: {
          schemaVersion: 1,
          operation: "chat",
          ...(agentId ? { agentId } : {}),
          message,
          context: includeContext
            ? {
                pathname: internalSubdomainPath("admin", latestPathname.current || "/admin"),
                ...(latestSearch.current ? { search: latestSearch.current } : {}),
              }
            : undefined,
          ...(retry?.inputMessageId ? { inputMessageId: retry.inputMessageId } : {}),
          settings: {},
        },
      }),
      observeRuns: (runs, freshRunIds) => {
        if (freshRunIds.length === 0) return;
        const fresh = new Set(freshRunIds);
        let mutated = false;
        for (const run of runs) {
          if (!fresh.has(run.id) || run.status !== "completed" || handledMutatedRuns.current.has(run.id)) continue;
          const data = run.response?.data as { mutated?: boolean } | undefined;
          if (data?.mutated === true) {
            handledMutatedRuns.current.add(run.id);
            mutated = true;
          }
        }
        if (mutated) latestOnMutated.current();
      },
      response: () => ({ changes: [] }),
      artifact: (attachment) => ({
        supported: false,
        text: JSON.stringify(attachment.data),
        report: { sections: [] },
      }),
      executionStale: () => false,
    };
  }, [agents, pathname]);
}
