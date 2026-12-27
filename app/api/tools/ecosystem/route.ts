import {
  categoriesForGroup,
  groupsForApp,
  isFrameworkToolApp,
  ORDERED_TOOL_FAMILIES,
  TOOL_CATEGORIES,
  TOOL_CATEGORY_GROUPS,
} from "@/lib/tool-framework/categories";
import { getPublicToolListings } from "@/lib/tool-framework/catalog";
import { errorMessage } from "@/utils/errorMessage";
import { captureException } from "@sentry/core";
import { logError } from "@/lib/observability/logger.ts";
import { defaultLocale, isLocale, localizeHref } from "@/lib/i18n/config";
import { getCommonMessages } from "@/lib/i18n/messages";

export async function GET(request?: Request) {
  const locale = request ? (new URL(request.url).searchParams.get("locale") ?? defaultLocale) : defaultLocale;
  if (!isLocale(locale)) return Response.json({ error: "Unsupported locale" }, { status: 400 });
  try {
    const tools = await getPublicToolListings(locale);
    const messages = getCommonMessages(locale);
    const groups = ORDERED_TOOL_FAMILIES.map((ecosystem) => {
      const matchingTools = tools.filter((tool) => tool.app === ecosystem.app);
      const previews =
        ecosystem.app === "downloaders" && matchingTools.length === 0
          ? [
              {
                href: localizeHref("/downloaders/terabox", locale),
                icon: {
                  kind: "svg" as const,
                  svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polygon points="10 8 16 12 10 16 10 8"/></svg>',
                },
                name: "TeraBox Downloader & Viewer",
                toolId: "downloaders.terabox",
              },
            ]
          : matchingTools.map(({ href, icon, name, toolId }) => ({ href, icon, name, toolId }));
      const categories = ecosystem.isFrameworkApp
        ? Object.entries(TOOL_CATEGORIES)
            .filter(([, category]) => category.app === ecosystem.app)
            .map(([key]) => ({
              count: matchingTools.filter((tool) => tool.categoryKey === key).length,
              href: localizeHref(`${ecosystem.href}?category=${encodeURIComponent(key)}`, locale),
              key,
              label: messages.Categories[key as keyof typeof messages.Categories],
            }))
            .filter((item) => item.count > 0)
        : [];
      const categoryGroups = isFrameworkToolApp(ecosystem.app)
        ? groupsForApp(ecosystem.app)
            .map((groupKey) => {
              const subKeys = categoriesForGroup(groupKey);
              const subcategories = subKeys
                .map((subKey) => ({
                  count: matchingTools.filter((tool) => tool.categoryKey === subKey).length,
                  href: localizeHref(`${ecosystem.href}?category=${encodeURIComponent(subKey)}`, locale),
                  key: subKey,
                  label: messages.Categories[subKey as keyof typeof messages.Categories],
                }))
                .filter((sub) => sub.count > 0);
              return {
                count: subcategories.reduce((sum, sub) => sum + sub.count, 0),
                href: localizeHref(`${ecosystem.href}?group=${encodeURIComponent(groupKey)}`, locale),
                key: groupKey,
                label:
                  messages.Categories[groupKey as keyof typeof messages.Categories] ??
                  TOOL_CATEGORY_GROUPS[groupKey].label,
                subcategories,
              };
            })
            .filter((group) => group.count > 0)
        : [];

      return {
        app: ecosystem.app,
        href: localizeHref(ecosystem.href, locale),
        id: ecosystem.id,
        label: messages.Common[ecosystem.id as keyof typeof messages.Common] ?? ecosystem.label,
        navTier: ecosystem.navTier,
        categories,
        categoryGroups,
        count: previews.length,
        tools: !ecosystem.isFrameworkApp ? previews : previews.slice(0, 4),
      };
    });
    return Response.json({ groups });
  } catch (error) {
    captureException(error);
    logError("api.tools.ecosystem.failed", error);
    return Response.json({ error: errorMessage(error, "Unable to load tool categories") }, { status: 500 });
  }
}
