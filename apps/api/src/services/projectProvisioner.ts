import {
  and,
  db,
  eq,
  organizations,
  projectMembers,
  projectRoles,
  projects,
  systemTemplates,
  type Transaction,
  users,
} from "@hybrid-pm/db";
import {
  DEFAULT_DOD_POLICY,
  KanbanTemplateSchema,
  limitSignOffsTo,
  MethodologyConfigSchema,
  ProjectAiConfigSchema,
  RolesTemplateConfigSchema,
} from "@hybrid-pm/shared";
import type { z } from "zod";
import { ServiceError } from "../errors.js";
import { requireSystemAdmin } from "./systemAdmin.js";

export interface ProvisionProjectInput {
  sysadminUserId: string;
  organizationId: string;
  name: string;
  code: string;
  description?: string | undefined;
  initialProjectAdminUserId: string;
  sprintCadenceDays?: number | undefined;
  /** Any omitted template falls back to the default of its type. */
  templateIds?:
    | {
        roles?: string | undefined;
        kanban?: string | undefined;
        methodology?: string | undefined;
        aiPreset?: string | undefined;
      }
    | undefined;
}

/**
 * Creates a project from the system templates, all or nothing. Template contents are copied
 * into project-owned rows and no reference to the templates is kept (Copy-on-Create).
 */
export async function provisionProject(input: ProvisionProjectInput) {
  const { organizationId, templateIds = {} } = input;
  return db.transaction(async (tx) => {
    await requireSystemAdmin(tx, input.sysadminUserId);

    const [organization] = await tx
      .select({ status: organizations.status })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .for("share");
    if (!organization) throw new ServiceError(404, "organization_not_found", "Organization not found");
    if (organization.status !== "active") {
      throw new ServiceError(409, "organization_inactive", "Organization is not active");
    }

    const [adminUser] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, input.initialProjectAdminUserId));
    if (!adminUser) throw new ServiceError(404, "user_not_found", "Initial Project Admin user not found");

    const { columns, dodPolicy = DEFAULT_DOD_POLICY, customFieldsByType = {} } = await loadTemplate(tx, "kanban", KanbanTemplateSchema, templateIds.kanban);
    const methodology = await loadTemplate(tx, "methodology", MethodologyConfigSchema, templateIds.methodology);
    const aiConfig = await loadTemplate(tx, "ai_preset", ProjectAiConfigSchema, templateIds.aiPreset);
    const { roles } = await loadTemplate(tx, "roles", RolesTemplateConfigSchema, templateIds.roles);

    const [project] = await tx
      .insert(projects)
      .values({
        organizationId,
        code: input.code,
        name: input.name,
        description: input.description,
        sprintCadenceDays: input.sprintCadenceDays ?? 14,
        workflowConfigJson: { columns, methodology, customFieldsByType, dodPolicy: limitSignOffsTo(dodPolicy, roles.map((r) => r.key)) },
        aiConfigJson: aiConfig,
      })
      .onConflictDoNothing({ target: [projects.organizationId, projects.code] })
      .returning();
    if (!project) {
      throw new ServiceError(409, "project_code_taken", `Project code "${input.code}" is already used in this organization`);
    }

    const scope = { organizationId, projectId: project.id };
    const clonedRoles = await tx
      .insert(projectRoles)
      .values(roles.map((role) => ({ ...role, ...scope })))
      .returning();
    const adminRole = clonedRoles.find((role) => role.isProjectAdmin);
    if (!adminRole) throw new Error("Roles template has no Project Admin role"); // Excluded by the schema.

    const [adminMember] = await tx
      .insert(projectMembers)
      .values({ ...scope, userId: adminUser.id, projectRoleId: adminRole.id, status: "active" })
      .returning();
    if (!adminMember) throw new Error("Project Admin membership was not created");

    return { project, roles: clonedRoles, adminMember };
  });
}

async function loadTemplate<S extends z.ZodType>(
  tx: Transaction,
  type: (typeof systemTemplates.$inferSelect)["type"],
  schema: S,
  templateId: string | undefined,
): Promise<z.output<S>> {
  const [template] = await tx
    .select()
    .from(systemTemplates)
    .where(
      and(
        eq(systemTemplates.type, type),
        templateId === undefined ? eq(systemTemplates.isDefault, true) : eq(systemTemplates.id, templateId),
      ),
    );
  if (!template) {
    throw templateId === undefined
      ? new ServiceError(409, "no_default_template", `No default "${type}" template exists`)
      : new ServiceError(404, "template_not_found", `No "${type}" template has id ${templateId}`);
  }
  const config = schema.safeParse(template.configJson);
  if (!config.success) {
    throw new ServiceError(409, "invalid_template", `The "${type}" template "${template.key}" has an invalid config`);
  }
  return config.data;
}
