"use client";

import { SidebarNavItem } from "@/components/ui/index.tsx";
import { cn } from "@/components/ui/lib/utils.ts";
import { appHref, subdomainHref } from "@/lib/routing/subdomains.ts";
import {
  BookmarkCheck,
  Bot,
  ChevronDown,
  FileText,
  Newspaper,
  Flag,
  History,
  LayoutDashboard,
  Palette,
  Settings,
  ShieldCheck,
  Users,
  Wrench,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useSelectedLayoutSegments } from "next/navigation";
import { SETTINGS_SECTIONS } from "@/lib/admin/settingsSections.ts";

type NavSection = { slug: string; label: string; children?: readonly NavSection[] };

const AGENT_NAV: readonly NavSection[] = [
  { slug: "", label: "Agents" },
  { slug: "skills", label: "Skills" },
  { slug: "mcp", label: "MCP servers" },
  {
    slug: "tools",
    label: "Custom tools",
    children: [
      { slug: "tools", label: "Tools" },
      { slug: "connections", label: "Connections" },
    ],
  },
  { slug: "pet", label: "Pet" },
];

const NAV_GROUP_SECTIONS: Partial<Record<string, readonly NavSection[]>> = {
  "/admin/agents": AGENT_NAV,
  "/admin/settings": SETTINGS_SECTIONS,
};

/** Agent pages such as /admin/agents/[id] match no section and fall back to "Agents". */
const agentSectionFor = (child: string | undefined) =>
  AGENT_NAV.find((section) => section.slug === child || section.children?.some((item) => item.slug === child)) ??
  AGENT_NAV[0];

const GROUP_TRIGGER_CLASS =
  "w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-[11px] text-left font-sans text-sm font-medium text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 data-[active]:bg-accent data-[active]:font-semibold data-[active]:text-primary [&_svg]:size-[18px] [&_svg]:shrink-0 [&_svg]:text-muted-foreground data-[active]:[&_svg]:text-primary";

const links = [
  { href: "/admin/tools", label: "Tools catalog", icon: Wrench },
  { href: "/admin/saves", label: "Tool saves", icon: BookmarkCheck },
  { href: "/admin/templates", label: "Templates", icon: FileText },
  { href: "/admin/features", label: "Feature flags", icon: Flag },
  { href: "/admin/users", label: "Users", icon: Users },
  { href: "/admin/roles", label: "Roles", icon: ShieldCheck },
  { href: "/admin/audit", label: "Audit history", icon: History },
  { href: "/admin/design-system", label: "Design system", icon: Palette },
  { href: "/admin/blog", label: "Blog posts", icon: Newspaper },
  { href: "/admin/agents", label: "AI agents", icon: Bot },
  { href: "/admin/settings", label: "Settings", icon: Settings },
] as const;

export function AdminNavigation() {
  const [segment = null, child] = useSelectedLayoutSegments();
  const activeHref = segment ? `/admin/${segment}` : null;
  const activeAgentSection = activeHref === "/admin/agents" ? agentSectionFor(child) : null;

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() =>
    activeHref && NAV_GROUP_SECTIONS[activeHref] ? { [activeHref]: true } : {},
  );
  const [openSubgroups, setOpenSubgroups] = useState<Record<string, boolean>>(() =>
    activeAgentSection?.children ? { [`/admin/agents:${activeAgentSection.slug}`]: true } : {},
  );

  useEffect(() => {
    if (activeHref && NAV_GROUP_SECTIONS[activeHref]) {
      setOpenGroups((prev) => (prev[activeHref] ? prev : { ...prev, [activeHref]: true }));
    }
  }, [activeHref]);

  useEffect(() => {
    if (activeAgentSection?.children) {
      const key = `/admin/agents:${activeAgentSection.slug}`;
      setOpenSubgroups((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
    }
  }, [activeHref, child, activeAgentSection?.slug, activeAgentSection?.children]);

  const toggleGroup = (href: string) => {
    setOpenGroups((prev) => ({ ...prev, [href]: !prev[href] }));
  };

  const toggleSubgroup = (key: string) => {
    setOpenSubgroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <nav aria-label="Admin sections" className="flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
      <SidebarNavItem
        active={segment === null}
        className="shrink-0"
        href={subdomainHref("admin")}
        icon={<LayoutDashboard aria-hidden="true" />}
      >
        Overview
      </SidebarNavItem>
      {links.map(({ href, icon: Icon, label }) => {
        const active = href === activeHref;
        const isAgents = href === "/admin/agents";
        const sections = NAV_GROUP_SECTIONS[href] ?? [];
        const hasSections = sections.length > 0;
        const isOpen = hasSections && Boolean(openGroups[href]);
        const firstSlug = sections[0]?.slug;
        const activeChild = active ? (isAgents ? agentSectionFor(child).slug : child) : undefined;

        if (!hasSections) {
          return (
            <SidebarNavItem
              active={active}
              className="shrink-0"
              href={appHref(href)}
              icon={<Icon aria-hidden="true" />}
              key={href}
            >
              {label}
            </SidebarNavItem>
          );
        }

        return (
          <div className="contents" key={href}>
            <SidebarNavItem
              active={active}
              className="shrink-0 lg:hidden"
              href={appHref(firstSlug ? `${href}/${firstSlug}` : href)}
              icon={<Icon aria-hidden="true" />}
            >
              {label}
            </SidebarNavItem>
            <button
              aria-expanded={isOpen}
              className={cn(
                GROUP_TRIGGER_CLASS,
                "hidden min-h-10 shrink-0 lg:flex",
                active && isOpen && "text-primary [&_svg]:text-primary",
              )}
              data-active={active && !isOpen ? true : undefined}
              data-slot="sidebar-nav-item"
              onClick={() => toggleGroup(href)}
              type="button"
            >
              <Icon aria-hidden="true" />
              <span className="truncate">{label}</span>
              <ChevronDown
                aria-hidden="true"
                className={cn("ml-auto !size-4 transition-transform duration-150", !isOpen && "-rotate-90")}
              />
            </button>
            <div
              className={cn(
                "hidden transition-[grid-template-rows,opacity] duration-150 ease-out lg:grid",
                isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
              )}
              inert={!isOpen || undefined}
            >
              <div className="overflow-hidden">
                <ul
                  aria-label={`${label} sections`}
                  className="ml-[21px] mt-0.5 flex flex-col gap-0.5 border-l border-border pl-2"
                >
                  {sections.map((section) => {
                    const hasChildren = Boolean(section.children?.length);
                    const subKey = `${href}:${section.slug}`;
                    const subOpen = hasChildren && Boolean(openSubgroups[subKey]);
                    const isSectionActive = active && activeChild === section.slug;

                    if (!hasChildren) {
                      return (
                        <li key={section.slug}>
                          <SidebarNavItem
                            active={isSectionActive}
                            className="min-h-8 py-1.5 font-normal"
                            href={appHref(section.slug ? `${href}/${section.slug}` : href)}
                          >
                            {section.label}
                          </SidebarNavItem>
                        </li>
                      );
                    }

                    return (
                      <li key={section.slug}>
                        <button
                          aria-expanded={subOpen}
                          className={cn(
                            GROUP_TRIGGER_CLASS,
                            "flex min-h-8 py-1.5 font-normal",
                            isSectionActive && subOpen && "text-primary [&_svg]:text-primary",
                          )}
                          data-active={isSectionActive && !subOpen ? true : undefined}
                          data-slot="sidebar-nav-item"
                          onClick={() => toggleSubgroup(subKey)}
                          type="button"
                        >
                          <span className="truncate">{section.label}</span>
                          <ChevronDown
                            aria-hidden="true"
                            className={cn(
                              "ml-auto !size-3.5 transition-transform duration-150",
                              !subOpen && "-rotate-90",
                            )}
                          />
                        </button>
                        <div
                          className={cn(
                            "grid transition-[grid-template-rows,opacity] duration-150 ease-out",
                            subOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
                          )}
                          inert={!subOpen || undefined}
                        >
                          <div className="overflow-hidden">
                            <ul
                              aria-label={`${section.label} sections`}
                              className="ml-3 mt-0.5 flex flex-col gap-0.5 border-l border-border pl-2"
                            >
                              {section.children?.map((item) => (
                                <li key={item.slug}>
                                  <SidebarNavItem
                                    active={active && child === item.slug}
                                    className="min-h-8 py-1.5 font-normal"
                                    href={appHref(`${href}/${item.slug}`)}
                                  >
                                    {item.label}
                                  </SidebarNavItem>
                                </li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          </div>
        );
      })}
    </nav>
  );
}
