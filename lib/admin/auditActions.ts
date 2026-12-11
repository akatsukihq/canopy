const DELETED_AUDIT_ACTION = /(?:^|[._-])(delete|deleted|trash|trashed)$/i;

/** Returns true for audit actions whose target entity was deleted or trashed. */
export function isDeletedAuditAction(action: string): boolean {
  return DELETED_AUDIT_ACTION.test(action.trim());
}
