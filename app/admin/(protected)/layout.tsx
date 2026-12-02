import { requirePagePermission } from "../../../lib/admin/access";
import config from "@/lib/config/config.ts";
import { listSectionAgents } from "@/lib/agents/store";
import { AdminShell } from "./components/AdminShell";
import { AdminAssistantCompanion } from "./components/assistant/AdminAssistantCompanion";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await requirePagePermission("admin", "enter");
  const adminAgents = await listSectionAgents("admin-platform").catch(() => []);

  return (
    <>
      <AdminShell user={session.user} publicSiteUrl={config.appUrl}>
        {children}
      </AdminShell>
      <AdminAssistantCompanion ownerId={session.user.id} agents={adminAgents} />
    </>
  );
}
