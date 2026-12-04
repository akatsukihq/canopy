# Admin Assistant Pet — Input-Only Typing Gaze & Configurable Mascots

## Plan
- [x] **Settings Contract (`AdminCompanionSettingsContext.tsx`)**
  - Added `COMPANION_MASCOTS = ["spark", "mochi", "sprout", "nova"]` and `mascot: CompanionMascot` (default `"spark"`) to `CompanionSettings` and `parseCompanionSettings`.
- [x] **Four Configurable Mascots & Typing Gaze (`CanopyPetAvatar.tsx`)**
  - Added pure `computeTypingGazeX` / `measureInputCaretGazeX` helpers and `typingGazeX` prop (`-1..1`).
  - Removed mouse-cursor eye tracking during idle; eyes & head now follow the typing caret horizontally along the chat input bar in `composing` mode.
  - Added 4 distinct vector mascots (`spark`, `mochi`, `sprout`, `nova`) with unique silhouettes and themes across standing, running, thinking desk, compact header, and mini modes.
- [x] **New Chat & Follow-Up Caret Tracking (`AdminCompanionQuickBar.tsx`, `AdminAssistantCompanion.tsx`)**
  - Removed global `pointermove` cursor eye tracking in `AdminAssistantCompanion.tsx`.
  - Wired live caret gaze streaming from both `"Start new chat"` and `"Follow up…"` inputs to `AdminAssistantCompanion`.
  - Passed `mascot={settings.mascot}` to both floating and expanded header avatars.
- [x] **Compact Mascot Picker & Live Typing Preview (`PetSettingsFields.tsx`, `PetPageClient.tsx`)**
  - Added compact 4-tile mascot selector (`Spark`, `Mochi`, `Sprout`, `Nova`) to `PetSettingsFields.tsx` and updated motion hint copy.
  - Removed cursor eye tracking in `PetPageClient.tsx` and added a `Type` preview mood with an interactive test input bar.
- [x] **Tests & Verification**
  - Expanded `tests/admin-assistant.test.mjs` for `mascot` settings parsing and `computeTypingGazeX`.
  - Verified with Prettier, `tsc --noEmit`, `vitest run tests/admin-assistant.test.mjs`, and `git diff --check`.


# Admin Assistant — Universal On-Demand Agent, Skill, Tool & MCP Execution

- [x] **Compiled Agent Runner (`lib/agents/compile.ts`)**
  - Extracted `prepareCompiledAgent`, added `allowApprovalPause` to `runStages`, and exported `runCompiledAgent` with guaranteed MCP cleanup in `finally`.
- [x] **Universal Execution Tools (`lib/admin/assistantAgentTools.ts`, `lib/admin/assistantTools.ts`)**
  - Added `loadSkill` (`agents.view`, no approval), `runAgent` (`agents.view`, no approval, self-recursion guard, 8-call cap, approval-pause handoff), and approval-gated execution tools (`ADMIN_ASSISTANT_EXECUTION_TOOLS`: `runCustomTool`, `runMcpTool`, `generate_image`, all `agents.edit` + `needsApproval: true`, strict secret-key rejection and audit logging).
- [x] **Runtime Context, Prompt Rules & Activity Labels (`lib/admin/adminAssistant.ts`, `lib/assistant/activity.ts`)**
  - Wired `runtime` context into `buildAdminAssistantTools`, added universal execution prompt rules, and added secret-safe activity summaries.
- [x] **Verification (`tests/admin-assistant.test.mjs`, `tests/assistant-activity.test.mjs`)**
  - Verified with `tsc --noEmit` (0 errors), 11 Vitest suites (210 passed, 0 failed, 1 pre-existing skip), and `git diff --check`.


# Public Pages SEO, GEO & Agentic Improvements (`claude-seo` v2.7.1)

## Plan
- [x] **Install `claude-seo` globally & verify runtime**
  - Installed all 29 `claude-seo` skills globally via `npx -y skills add https://github.com/AgriciDaniel/claude-seo -g -y` and verified `~/.claude/skills/seo/scripts/claude-seo doctor --json` (`ready: true`, `browser_ready: true`).
- [x] **Track A — Technical SEO, Crawl Hygiene, Discovery & CWV**
  - Replaced `app/robots.ts` with `app/robots.txt/route.ts` declaring RFC 9309 per-purpose AI crawler groups (`*`, AI Search & Citability, User-Triggered Agents, Model Training) with repeated `Disallow` (`/admin`, `/api`, `/auth`, `/account`), `Content-Signal: search=yes, ai-input=yes, ai-train=yes`, and `Sitemap`.
  - Added `robots: { index: false, follow: false }` to `app/auth/layout.tsx` and `app/admin/layout.tsx`; added `rel="nofollow"` to logged-out sign-in link in `AccountNavigation.tsx`; disabled `publicTracking` on `app/new*/layout.tsx`.
  - Enabled `images: { formats: ["image/avif", "image/webp"] }`, preload-ready HSTS, `/sitemap.xml` `Cache-Control`, and leaner Serwist `globPublicPatterns` in `next.config.ts`.
  - Added baseline RSS autodiscovery + OG/Twitter defaults and `preload: false` on `Funnel_Sans` in `DocumentRoot.tsx`; added `priority` + `fetchPriority="high"` to `CatalogHero.tsx`; added `loading="lazy" decoding="async"` to `ToolIcon.tsx`.
  - Upgraded `/llms.txt` (dynamic hostname, lightweight `getPublicToolListings`, about/terms/recent blog guides) and `/blog/feed.xml` (`Cache-Control: public, max-age=900, stale-while-revalidate=3600`).
- [x] **Track B — Schema.org JSON-LD Graph Integrity & Shared Metadata**
  - Added `localizedAlternatesFor(path, locale, availableLocales)` with `x-default` in `lib/i18n/config.ts` and wired into `lib/tool-framework/metadata.ts` (plus `twitter` & `openGraph.siteName`).
  - Eliminated dangling `#organization` / `#website` `@id` references in `lib/seo/structuredData.ts`, upgraded `Organization.logo` to `ImageObject` + optional `contactPoint`, added `dateModified`/`@id`/`isPartOf` to `WebApplication`, and added `infoPageStructuredData` + `breadcrumbStructuredData`.
  - Fixed coverless blog OG image wipeout, added `inLanguage`/`articleSection`/`keywords`/fallback `image` in `lib/blog/publication.ts`, and added `<lastBuildDate>` to RSS.
- [x] **Track C — Public Route Metadata, JSON-LD Wiring, Copy & SXO**
  - Completed `openGraph` (`url`, `siteName`, inherited `images`) + `twitter` across `/`, `/devtools`, `/media`, `/paperwork`, `/paperwork/[slug]`, `/contact`, `/privacy`, `/paperwork/about`, `/paperwork/terms`, `/blog`, `/blog/[slug]`.
  - Fixed filtered/parameterized metadata on `/devtools` and `/media` (`noindex` on `?q=`, no `hreflang` on non-canonical filtered URLs).
  - Wired JSON-LD on `/contact` (`ContactPage`), `/privacy` (`WebPage` + `<time dateTime>`), `/paperwork/about` (`AboutPage`), `/paperwork/terms` (`WebPage`), `/blog` (`Blog`), and `BreadcrumbList` on `/blog/[slug]`.
  - Fixed `/contact` broken `/#tools` link -> `/blog`, localized unlocalized header `href`s, rendered `/devtools` category index + privacy trust block when `!hasFilter`, eliminated verbatim duplicated copy on `/` across all 10 locales, added `title.template` in `blog/layout.tsx`, fixed `H1 -> H3` skip in `BlogTeaser.tsx`, and normalized English title/description lengths across info/catalog/blog/paperwork pages.
- [x] **Track D — Agentic Accessibility, Breadcrumbs & Paperwork YMYL Content**
  - Fixed `EcosystemTabFilters.tsx` Lighthouse P0 `aria-required-children` violation (`role="region"` disclosure instead of invalid `role="menu"` + `Escape` + blur handling + explicit `img` dimensions); added `width`/`height`/`loading="lazy"` in `GlobalToolSearch.tsx`.
  - Fixed `ToolOptionsPanel` `H1 -> H3` skip in `patterns.tsx` (`H2`), added `rel?: string` to `ProductFooter`, and linked `/paperwork/about` + `/paperwork/terms` + `rel="nofollow"` `/auth` in `CanopyFooter.tsx`.
  - Aligned `ToolPageShell` breadcrumbs with `BreadcrumbList` JSON-LD (root `/`, removed `?view=all`, avoided duplicate `/paperwork` crumbs).
  - Replaced duplicate document-preview `<h1>` tags across Paperwork preview components with `<p>`, wired SSR always-expanded guides/disclaimers/FAQs into `app/paperwork/components/App.tsx`, and added descriptive English fallback `seoTitle` / `seoDescription` for all 7 Paperwork tools in `app/(public)/[locale]/paperwork/[slug]/page.tsx`.
- [x] **Verification**
  - Verified with `pnpm lint` (`tsc --noEmit`, 0 errors), 19 Vitest suites (`124 passed, 0 failed`), and `git diff --check` (clean).
