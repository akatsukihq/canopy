import { isDeletedAuditAction } from "@/lib/admin/auditActions";
import {
  Activity,
  Archive,
  BadgePlus,
  Bot,
  CalendarClock,
  Copy,
  FilePenLine,
  FilePlus2,
  ImagePlus,
  Import,
  KeyRound,
  Link2,
  ListOrdered,
  Newspaper,
  RotateCcw,
  Send,
  Server,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  Tag,
  ToggleRight,
  Trash2,
  UserCheck,
  UserRoundCog,
  UserX,
  Wrench,
  type LucideIcon,
} from "lucide-react";

type AuditEventPresentation = {
  icon: LucideIcon;
  label: string;
};

const AUDIT_EVENT_PRESENTATIONS: Record<string, AuditEventPresentation> = {
  "agent.create": { icon: Bot, label: "Created AI agent" },
  "agent.delete": { icon: Trash2, label: "Deleted AI agent" },
  "agent.update": { icon: Bot, label: "Updated AI agent" },
  "ai_connection.create": { icon: Link2, label: "Created tool connection" },
  "ai_connection.delete": { icon: Trash2, label: "Deleted tool connection" },
  "ai_connection.import": { icon: Import, label: "Imported tool connection" },
  "ai_connection.update": { icon: Link2, label: "Updated tool connection" },
  "ai_tool.create": { icon: Wrench, label: "Created custom AI tool" },
  "ai_tool.delete": { icon: Trash2, label: "Deleted custom AI tool" },
  "ai_tool.update": { icon: Wrench, label: "Updated custom AI tool" },
  "blog.category.create": { icon: Tag, label: "Created blog category" },
  "blog.category.edit": { icon: Tag, label: "Updated blog category" },
  "blog.create": { icon: FilePlus2, label: "Created blog post" },
  "blog.duplicate": { icon: Copy, label: "Duplicated blog post" },
  "blog.image.generate": { icon: ImagePlus, label: "Generated blog image" },
  "blog.image.upload": { icon: ImagePlus, label: "Uploaded blog image" },
  "blog.publish": { icon: Send, label: "Published blog post" },
  "blog.restore": { icon: RotateCcw, label: "Restored blog post" },
  "blog.restore_revision": { icon: RotateCcw, label: "Restored blog revision" },
  "blog.save": { icon: Newspaper, label: "Saved blog draft" },
  "blog.schedule": { icon: CalendarClock, label: "Scheduled blog post" },
  "blog.schedule.cancel": { icon: CalendarClock, label: "Canceled blog schedule" },
  "blog.tag.create": { icon: Tag, label: "Created blog tag" },
  "blog.tag.edit": { icon: Tag, label: "Updated blog tag" },
  "blog.trash": { icon: Trash2, label: "Trashed blog post" },
  "blog.unpublish": { icon: Archive, label: "Unpublished blog post" },
  "feature.edit": { icon: SlidersHorizontal, label: "Updated feature" },
  "feature.toggle": { icon: ToggleRight, label: "Toggled feature" },
  "mcp_server.create": { icon: Server, label: "Created MCP server" },
  "mcp_server.delete": { icon: Trash2, label: "Deleted MCP server" },
  "mcp_server.update": { icon: Server, label: "Updated MCP server" },
  "platform-setting.edit": { icon: Settings, label: "Updated platform setting" },
  "role.create": { icon: BadgePlus, label: "Created role" },
  "role.delete": { icon: Trash2, label: "Deleted role" },
  "role.edit": { icon: KeyRound, label: "Updated role" },
  "skill.create": { icon: Sparkles, label: "Created AI skill" },
  "skill.delete": { icon: Trash2, label: "Deleted AI skill" },
  "skill.update": { icon: Sparkles, label: "Updated AI skill" },
  "system-limit.edit": { icon: SlidersHorizontal, label: "Updated tool limit" },
  "template.archive": { icon: Archive, label: "Archived template" },
  "template.create": { icon: FilePlus2, label: "Created template" },
  "template.duplicate": { icon: Copy, label: "Duplicated template" },
  "template.edit": { icon: FilePenLine, label: "Updated template" },
  "template.import": { icon: Import, label: "Imported template" },
  "template.publish": { icon: Send, label: "Published template" },
  "template.set-default": { icon: Star, label: "Set default template" },
  "tool.archive": { icon: Archive, label: "Archived tool" },
  "tool.content-edit": { icon: FilePenLine, label: "Updated tool content" },
  "tool.create": { icon: FilePlus2, label: "Created tool" },
  "tool.edit": { icon: Wrench, label: "Updated tool" },
  "tool.icon-remove": { icon: Trash2, label: "Removed tool icon" },
  "tool.icon-upload": { icon: ImagePlus, label: "Uploaded tool icon" },
  "tool.reorder": { icon: ListOrdered, label: "Reordered tools" },
  "tool.spec-draft-discard": { icon: Trash2, label: "Discarded tool spec draft" },
  "tool.spec-draft-save": { icon: FilePenLine, label: "Saved tool spec draft" },
  "tool.spec-publish": { icon: Send, label: "Published tool spec" },
  "tool.toggle": { icon: ToggleRight, label: "Toggled tool" },
  "tool.translation-edit": { icon: FilePenLine, label: "Updated tool translation" },
  "tool_save.delete": { icon: Trash2, label: "Deleted tool save" },
  "user.assign-roles": { icon: UserRoundCog, label: "Assigned roles" },
  "user.promote_admin": { icon: ShieldCheck, label: "Promoted user to admin" },
  "user.reactivate": { icon: UserCheck, label: "Reactivated user" },
  "user.suspend": { icon: UserX, label: "Suspended user" },
};

export function auditEventPresentation(action: string): AuditEventPresentation {
  const known = AUDIT_EVENT_PRESENTATIONS[action];
  if (known) return known;

  const readable = action
    .trim()
    .replace(/[._-]+/g, " ")
    .toLowerCase();
  return {
    icon: Activity,
    label: readable ? readable[0].toUpperCase() + readable.slice(1) : "Unknown event",
  };
}

export { isDeletedAuditAction };
