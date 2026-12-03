import { AdminPageHeader } from "@/app/admin/(protected)/components/AdminPageHeader";
import { listSectionAgents } from "@/lib/agents/store";
import { requireAgentsView } from "../lib/access";
import { PetPageClient } from "./PetPageClient";

export default async function AdminAgentsPetPage() {
  await requireAgentsView();
  const adminAgents = await listSectionAgents("admin-platform").catch(() => []);
  const primary = adminAgents.find((agent) => agent.isDefault) ?? adminAgents[0] ?? null;

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      <AdminPageHeader
        className="mb-0 shrink-0"
        description="Configure the floating admin assistant pet, animations, shortcuts, and docking behavior."
        title="Pet"
      />
      <PetPageClient adminAgent={primary ? { id: primary.id, name: primary.name, key: primary.key } : null} />
    </div>
  );
}
