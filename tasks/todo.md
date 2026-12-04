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
