import { DEFAULT_DOD_POLICY, limitSignOffsTo, type RolesTemplateConfig, type RoleTicketPermissions, type TicketAction, type WorkItemType } from "@hybrid-pm/shared";
import { and, eq, projectRoles, projects, systemTemplates, type Transaction } from "./index.js";

/** Whoever may finish a type of card may also tick its checklist, or nobody could do both. */
const withVerify = (grid: RoleTicketPermissions): RoleTicketPermissions =>
  Object.fromEntries((Object.entries(grid) as [WorkItemType, TicketAction[]][]).map(([type, actions]) => [
    type, actions.includes("close") && !actions.includes("verify_dod") ? [...actions, "verify_dod" as const] : actions,
  ]));

/**
 * Gives projects and templates from before the Definition of Done the default policy, which only
 * warns. Runs once for each: a project that holds a policy is left alone.
 */
export async function addDodPolicies(tx: Transaction): Promise<void> {
  for (const project of await tx.select().from(projects).for("update")) {
    if (project.workflowConfigJson.dodPolicy) continue;
    const inProject = and(eq(projectRoles.projectId, project.id), eq(projectRoles.organizationId, project.organizationId));
    const roles = await tx.select().from(projectRoles).where(inProject);
    for (const role of roles) {
      await tx.update(projectRoles).set({ ticketPermissions: withVerify(role.ticketPermissions) }).where(and(inProject, eq(projectRoles.id, role.id)));
    }
    const dodPolicy = limitSignOffsTo(DEFAULT_DOD_POLICY, roles.map((r) => r.key));
    await tx.update(projects).set({ workflowConfigJson: { ...project.workflowConfigJson, dodPolicy } }).where(eq(projects.id, project.id));
  }

  const templates = await tx.select().from(systemTemplates);
  const kanban = templates.find((t) => t.type === "kanban" && t.key === "default");
  if (!kanban || kanban.configJson.dodPolicy) return;
  const save = (id: string, configJson: Record<string, unknown>) => tx.update(systemTemplates).set({ configJson }).where(eq(systemTemplates.id, id));
  await save(kanban.id, { ...kanban.configJson, dodPolicy: DEFAULT_DOD_POLICY });
  for (const template of templates.filter((t) => t.type === "roles" && Array.isArray(t.configJson.roles))) {
    const roles = (template.configJson.roles as RolesTemplateConfig["roles"]).map((r) => ({ ...r, ticketPermissions: withVerify(r.ticketPermissions ?? {}) }));
    await save(template.id, { ...template.configJson, roles });
  }
}
