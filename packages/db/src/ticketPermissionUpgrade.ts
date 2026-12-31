import {
  DEFAULT_TICKET_PERMISSIONS, fromLegacyPermissions, type ProjectPermission, type RolesTemplateConfig, type RoleTicketPermissions,
} from "@hybrid-pm/shared";
import { eq, projectRoles, systemTemplates, type Transaction } from "./index.js";

type Role = RolesTemplateConfig["roles"][number];
const MOVE = "work_items:edit";
const EDIT = "cards:edit";
/** Of the roles shipped before the grid, only Developers could not edit cards. */
const SHIPPED = ["project_admin", "project_manager", "product_owner", "developer"];

/**
 * Replaces the permissions "move cards" and "add and edit cards" with the ticket grid. Existing
 * projects keep exactly the rights they had, and get the roles they lack. Runs once: afterwards
 * nothing holds the old permissions.
 */
export async function moveToTicketPermissions(tx: Transaction, roles: readonly Role[]): Promise<void> {
  const templates = (await tx.select().from(systemTemplates).where(eq(systemTemplates.type, "roles")))
    .flatMap((t) => (Array.isArray(t.configJson.roles) ? [{ ...t, roles: t.configJson.roles as Role[] }] : []));
  const stored = await tx.select().from(projectRoles);
  const held = new Set<string>([...templates.flatMap((t) => t.roles), ...stored].flatMap((r) => r.permissions));
  if (!held.has(MOVE) && !held.has(EDIT)) return;

  // Before "add and edit cards" existed, planning rights included it.
  const editRights = held.has(EDIT) ? [EDIT] : ["backlog:edit", "plan:edit"];
  const convert = (old: readonly string[]): { permissions: ProjectPermission[]; canMove: boolean; canEdit: boolean } => ({
    permissions: old.filter((p) => p !== MOVE && p !== EDIT) as ProjectPermission[],
    canMove: old.includes(MOVE), canEdit: editRights.some((p) => old.includes(p)),
  });

  for (const role of stored) {
    const { permissions, ...rights } = convert(role.permissions);
    const ticketPermissions = role.isProjectAdmin ? DEFAULT_TICKET_PERMISSIONS.project_admin! : fromLegacyPermissions(rights);
    await tx.update(projectRoles).set({ permissions, ticketPermissions }).where(eq(projectRoles.id, role.id));
  }
  const projects = new Map(stored.map((r) => [r.projectId, r.organizationId]));
  const added = roles.filter((r) => !SHIPPED.includes(r.key));
  for (const [projectId, organizationId] of projects) {
    await tx.insert(projectRoles).values(added.map((r) => ({ ...r, projectId, organizationId }))).onConflictDoNothing();
  }

  for (const template of templates) {
    const upgraded = template.roles.map((role) => {
      const { permissions, canMove, canEdit } = convert(role.permissions);
      const untouched = SHIPPED.includes(role.key) && canMove && canEdit === (role.key !== "developer");
      const ticketPermissions: RoleTicketPermissions = untouched ? DEFAULT_TICKET_PERMISSIONS[role.key]! : fromLegacyPermissions({ canMove, canEdit });
      return { ...role, permissions, ticketPermissions };
    });
    const missing = template.key === "default" ? added.filter((r) => !upgraded.some((u) => u.key === r.key)) : [];
    await tx.update(systemTemplates)
      .set({ configJson: { ...template.configJson, roles: [...upgraded, ...missing] } })
      .where(eq(systemTemplates.id, template.id));
  }
}
