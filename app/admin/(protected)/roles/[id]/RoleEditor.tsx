"use client";

import { AdminPageHeader } from "@/app/admin/(protected)/components/AdminPageHeader";
import { useEditableScreenForm } from "@/app/admin/(protected)/components/assistant/AdminFrontendActionsContext";
import type { ScreenFieldSpec } from "@/lib/admin/frontendActions.ts";
import {
  getMissingPermissionPrerequisite,
  PERMISSION_CATALOG,
  type Access,
  type Role,
} from "@/lib/authorization/index.ts";
import {
  AlertBanner,
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Muted,
  Button,
  Checkbox,
  FieldLegend,
  FieldSet,
  InlineTextEditor,
  SectionCard,
  SectionHeading,
  toast,
  Toaster,
  TooltipProvider,
} from "@/components/ui/index.tsx";
import { startTransition, useActionState, useState } from "react";
import { unstable_rethrow } from "next/navigation";
import { startCase } from "@/utils/strings";
import { deleteRoleAction, updateRoleAction } from "../../../actions";
import type { RoleUsersPage } from "@/lib/admin/data";
import RoleMembers from "./RoleMembers";

const PERMISSION_SECTIONS = Object.entries(PERMISSION_CATALOG).filter(([resource]) => resource !== "admin");

const ROLE_FIELDS: Record<string, ScreenFieldSpec> = {
  name: { type: "string", description: "Role name (1-160 chars).", required: true },
  description: { type: "string", description: "Role description (1-2000 chars).", required: true },
  permissions: {
    type: "array",
    description:
      "Permission toggles to apply on screen. Each item is { resource, action, enabled } using keys from options.permissionCatalog.",
    items: "object ({ resource: string, action: string, enabled: boolean })",
  },
};

function roleValidationErrors(value: Role): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!value.name.trim() || value.name.length > 160) {
    errors.name = "Role name must be 1-160 characters.";
  }
  if (!value.description.trim() || value.description.length > 2000) {
    errors.description = "Role description must be 1-2000 characters.";
  }
  const missingPrereqs = PERMISSION_SECTIONS.some(([resource, definition]) =>
    Object.keys(definition.actions).some(
      (action) =>
        value.access[resource]?.[action] === true && getMissingPermissionPrerequisite(value.access, resource, action),
    ),
  );
  if (missingPrereqs) {
    errors.permissions = "Some selected permissions require their section's View permission.";
  }
  return errors;
}

const VALID_PERMISSION_ACTIONS = new Map(
  PERMISSION_SECTIONS.map(([resource, def]) => [resource, new Set(Object.keys(def.actions))]),
);

const PERMISSION_CATALOG_OPTIONS = Object.fromEntries(
  PERMISSION_SECTIONS.map(([resource, def]) => [resource, Object.keys(def.actions)]),
);

function isRoleDirty(current: Role, saved: Role): boolean {
  return (
    current.name.trim() !== saved.name.trim() ||
    current.description.trim() !== saved.description.trim() ||
    PERMISSION_SECTIONS.some(([resource, definition]) =>
      Object.keys(definition.actions).some(
        (action) => (current.access[resource]?.[action] === true) !== (saved.access[resource]?.[action] === true),
      ),
    )
  );
}

function serializePermissions(access: Access) {
  return PERMISSION_SECTIONS.flatMap(([resource, def]) =>
    Object.keys(def.actions).map((action) => ({
      resource,
      action,
      enabled: access[resource]?.[action] === true,
    })),
  );
}

function applyPermissionToggles(
  raw: unknown,
  currentAccess: Access,
  rejected: string[],
): { ok: true; patch: Partial<Role> } | { ok: false } {
  if (!Array.isArray(raw)) {
    rejected.push("permissions: must be an array of { resource, action, enabled } objects.");
    return { ok: false };
  }
  const nextAccess: Access = { ...currentAccess, admin: { enter: true } };
  let changed = false;

  for (const item of raw) {
    if (!item || typeof item !== "object") {
      rejected.push("permissions: invalid permission entry.");
      continue;
    }
    const entry = item as Record<string, unknown>;
    if (typeof entry.resource !== "string" || typeof entry.action !== "string" || typeof entry.enabled !== "boolean") {
      rejected.push("permissions: entry requires string resource, string action, and boolean enabled.");
      continue;
    }
    const { resource, action, enabled } = entry;
    const allowedForResource = VALID_PERMISSION_ACTIONS.get(resource);
    if (!allowedForResource || !allowedForResource.has(action)) {
      rejected.push(`${resource}.${action}: unknown permission resource or action.`);
      continue;
    }
    const currentSection = { ...nextAccess[resource] };
    if (enabled) {
      if (action !== "view" && allowedForResource.has("view") && currentSection.view !== true) {
        currentSection.view = true;
      }
      currentSection[action] = true;
      nextAccess[resource] = currentSection;
    } else if (action === "view") {
      nextAccess[resource] = { view: false };
    } else {
      currentSection[action] = false;
      nextAccess[resource] = currentSection;
    }
    changed = true;
  }

  return changed ? { ok: true, patch: { access: nextAccess } } : { ok: false };
}

export default function RoleEditor({
  role,
  members,
  canEdit = false,
  canAssign = false,
}: {
  role: Role;
  members?: RoleUsersPage;
  canEdit?: boolean;
  canAssign?: boolean;
}) {
  const [draft, setDraft] = useState<Role>(() => ({
    ...role,
    access: { ...role.access, admin: { enter: true } },
  }));
  const [saved, setSaved] = useState(draft);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [saveState, saveAction, saving] = useActionState(
    async (_previous: { error: string | null } | null, formData: FormData) => {
      try {
        const result = await updateRoleAction(formData);
        if (result.role) {
          setDraft(result.role);
          setSaved(result.role);
          toast.success("Role saved.");
        }
        return result;
      } catch (error) {
        unstable_rethrow(error);
        return { error: "Unable to save the role. Please try again." };
      }
    },
    null,
  );
  const [deleteError, deleteAction, deleting] = useActionState(async (_previous: string | null, formData: FormData) => {
    try {
      const result = await deleteRoleAction(formData);
      return result.error;
    } catch (error) {
      unstable_rethrow(error);
      return "Unable to delete the role. Please try again.";
    }
  }, null);
  const editable = canEdit && !role.isSystem;
  const busy = saving || deleting;
  const disabled = !editable || busy;
  const hasInvalidDetails =
    !draft.name.trim() || draft.name.length > 160 || !draft.description.trim() || draft.description.length > 2000;
  const isDirty = isRoleDirty(draft, saved);
  const hasMissingPrerequisites = PERMISSION_SECTIONS.some(([resource, definition]) =>
    Object.keys(definition.actions).some(
      (action) =>
        draft.access[resource]?.[action] === true && getMissingPermissionPrerequisite(draft.access, resource, action),
    ),
  );

  function changePermission(resource: string, action: string, checked: boolean) {
    if (!editable) return;
    setDraft((current) => {
      if (checked && getMissingPermissionPrerequisite(current.access, resource, action)) {
        return current;
      }
      const access = {
        ...current.access,
        [resource]: { ...current.access[resource], [action]: checked },
      };
      if (!checked && action === "view") access[resource] = { view: false };
      return { ...current, access };
    });
  }

  useEditableScreenForm({
    screenId: "admin.roleEditor",
    title: "Role",
    description:
      "Custom role editor for name, description, and permission grants. System roles are read-only; enabling a non-view action automatically enables that section's view prerequisite.",
    fields: ROLE_FIELDS,
    canEdit: editable,
    busy,
    form: draft,
    saved,
    setForm: setDraft,
    getDirty: (current) => isRoleDirty(current, saved),
    getErrors: (current) => {
      const next = roleValidationErrors(current);
      if (saveState?.error) next.form = saveState.error;
      return next;
    },
    serializeForm: (current) => ({
      name: current.name,
      description: current.description,
      permissions: serializePermissions(current.access),
    }),
    getOptions: () => ({ permissionCatalog: PERMISSION_CATALOG_OPTIONS }),
    getMeta: () => ({ roleId: role.id, isSystem: role.isSystem }),
    fieldParsers: {
      permissions: (raw, { form: current, rejected }) => applyPermissionToggles(raw, current.access, rejected),
    },
    unsetField: (_current, savedRole, key) => (key === "permissions" ? { access: savedRole.access } : undefined),
    validate: (nextDraft) => roleValidationErrors(nextDraft),
    note: () => "Role draft updated on screen. Admin can review and click Save.",
  });

  return (
    <>
      <Toaster position="top-right" />
      <AdminPageHeader
        className="sm:items-center [&>div:first-child]:min-w-0 [&>div:first-child]:flex-1"
        actions={
          <>
            <Button
              disabled={disabled || !isDirty || hasMissingPrerequisites || hasInvalidDetails}
              form="role-details"
              loading={saving}
              type="submit"
            >
              {saving ? "Saving…" : "Save role"}
            </Button>
            <AlertDialog
              open={deleteOpen}
              onOpenChange={(open) => {
                if (!deleting) setDeleteOpen(open);
              }}
            >
              <AlertDialogTrigger asChild>
                <Button disabled={busy} type="button" variant="destructive">
                  Delete role
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete “{saved.name}”?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This permanently deletes the role and cannot be undone. Assigned custom roles cannot be deleted.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                {deleteError ? <AlertBanner variant="error">{deleteError}</AlertBanner> : null}
                <form action={deleteAction}>
                  <input name="roleId" type="hidden" value={role.id} />
                  <AlertDialogFooter>
                    <AlertDialogCancel disabled={deleting} type="button">
                      Cancel
                    </AlertDialogCancel>
                    <Button disabled={deleting} loading={deleting} type="submit" variant="destructive">
                      {deleting ? "Deleting…" : "Delete role"}
                    </Button>
                  </AlertDialogFooter>
                </form>
              </AlertDialogContent>
            </AlertDialog>
          </>
        }
        description={
          <InlineTextEditor
            label="Role description"
            value={draft.description}
            onChange={(description) => setDraft((current) => ({ ...current, description }))}
            multiline
            required
            maxLength={2000}
            disabled={disabled}
          />
        }
        title={
          <InlineTextEditor
            label="Role name"
            value={draft.name}
            onChange={(name) => setDraft((current) => ({ ...current, name }))}
            required
            maxLength={160}
            disabled={disabled}
          />
        }
      />
      <SectionCard>
        <SectionHeading title="Permissions" />
        {hasMissingPrerequisites ? (
          <AlertBanner variant="error">
            Some selected permissions require their section’s View permission. Select View or clear those permissions
            before saving.
          </AlertBanner>
        ) : null}
        {saveState?.error ? <AlertBanner variant="error">{saveState.error}</AlertBanner> : null}
        <form
          className="grid gap-6"
          id="role-details"
          onSubmit={(event) => {
            event.preventDefault();
            if (disabled || !isDirty || hasMissingPrerequisites || hasInvalidDetails) return;
            // Form actions auto-reset Radix checkboxes to their initial values.
            const formData = new FormData(event.currentTarget);
            startTransition(() => saveAction(formData));
          }}
        >
          <fieldset disabled={disabled} className="grid min-w-0 gap-6">
            <input name="roleId" type="hidden" value={role.id} />
            <input name="permission:admin:enter" type="hidden" value="on" />
            <input name="name" type="hidden" value={draft.name} />
            <input name="description" type="hidden" value={draft.description} />
            <TooltipProvider>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {PERMISSION_SECTIONS.map(([resource, definition]) => (
                  <FieldSet className="gap-0 rounded-lg border border-border bg-muted/40 p-4" key={resource}>
                    <FieldLegend className="mb-0 px-1 text-foreground">{startCase(resource)}</FieldLegend>
                    <Muted className="mb-4 text-muted-foreground">{definition.description}</Muted>
                    <div className="grid gap-3">
                      {Object.entries(definition.actions).map(([action, help]) => {
                        const missing = getMissingPermissionPrerequisite(draft.access, resource, action);
                        const checked = draft.access[resource]?.[action] === true;
                        return (
                          <Checkbox
                            checked={checked}
                            disabled={disabled || (Boolean(missing) && !checked)}
                            onCheckedChange={(value) => changePermission(resource, action, value === true)}
                            description={help.description}
                            key={action}
                            label={startCase(action)}
                            name={`permission:${resource}:${action}`}
                            tooltip={
                              missing
                                ? `Select ${startCase(missing.resource)} → ${startCase(missing.action)} first.`
                                : help.description
                            }
                          />
                        );
                      })}
                    </div>
                  </FieldSet>
                ))}
              </div>
            </TooltipProvider>
          </fieldset>
        </form>
      </SectionCard>
      {members ? (
        <RoleMembers
          roleId={role.id}
          roleName={saved.name}
          initial={members}
          canAssign={canAssign}
          disabled={isDirty || busy}
        />
      ) : null}
    </>
  );
}
