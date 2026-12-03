# Tasks — Mini Mode Fixes, Composer Chip Fix & Pet Settings

## Completed

- [x] Fix Mini mode bugs:
  - Attach `petContainerRef` to the Mini mode container so Compose doesn't immediately close on click.
  - Scope drag handlers strictly to the Mini grip handle instead of wrapping interactive buttons/input.
  - Add one-click **Switch to pet mode** button in the Mini control pill + right-click context menu.
- [x] Fix always-attached `"Admin assistant"` composer chip by removing `initialAgentId` in `useAdminAssistantIntegration.ts` (server already defaults to the `admin-platform` default agent when `agentId` is omitted).
- [x] Add full **Pet Settings** dialog (`PetSettingsDialog.tsx` + `PetSettingsFields.tsx`), **AI agents → Pet** L3 page (`/admin/agents/pet`), shared `AdminCompanionSettingsContext`, hidden-mode header restore button in `AdminShell.tsx`, and gear icon in floating `AssistantPanel` header.
- [x] Reverted unapproved form-filling code and added behavioral tests + verification.
