import { requirePagePermission } from "../../../lib/admin/access";
import config from "@/lib/config/config.ts";
import { listSectionAgents } from "@/lib/agents/store";
import { AdminShell } from "./components/AdminShell";
import { AdminAssistantCompanion } from "./components/assistant/AdminAssistantCompanion";
import { AdminCompanionSettingsProvider } from "./components/assistant/AdminCompanionSettingsContext";
import { AdminFrontendActionsProvider } from "./components/assistant/AdminFrontendActionsContext";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await requirePagePermission("admin", "enter");
  const adminAgents = await listSectionAgents("admin-platform").catch(() => []);

  return (
    <AdminCompanionSettingsProvider>
      <AdminFrontendActionsProvider>
        <AdminShell user={session.user} publicSiteUrl={config.appUrl}>
          {children}
        </AdminShell>
        <AdminAssistantCompanion ownerId={session.user.id} agents={adminAgents} />
      </AdminFrontendActionsProvider>
    </AdminCompanionSettingsProvider>
  );
}
