import {
  and,
  type Database,
  db,
  eq,
  ne,
  projectMembers,
  projectRoles,
  projects,
  sql,
  type Transaction,
  users,
  workItems,
} from "@hybrid-pm/db";
import {
  type KanbanConfig,
  KanbanConfigSchema,
  type ProjectAiConfig,
  type ProjectAiConfigPatch,
  ProjectAiConfigPatchSchema,
  type ProjectPermission,
  ProjectPermissionSchema,
  type WorkflowConfig,
} from "@hybrid-pm/shared";
import { z } from "zod";
import { ServiceError, parseInput } from "../errors.js";

export interface ProjectScope {
  organizationId: string;
  projectId: string;
}

interface AdminAction {
  actingUserId: string;
  projectId: string;
}

type Member = typeof projectMembers.$inferSelect;

/** The user's active membership, or a 403. Does not reveal whether the project exists. */
async function requireActiveMember(executor: Database | Transaction, { actingUserId, projectId }: AdminAction) {
  const [member] = await executor
    .select({
      memberId: projectMembers.id,
      organizationId: projectMembers.organizationId,
      projectId: projectMembers.projectId,
      isProjectAdmin: projectRoles.isProjectAdmin,
      permissions: projectRoles.permissions,
    })
    .from(projectMembers)
    .innerJoin(
      projectRoles,
      and(eq(projectRoles.id, projectMembers.projectRoleId), eq(projectRoles.projectId, projectMembers.projectId)),
    )
    .where(
      and(
        eq(projectMembers.projectId, projectId),
        eq(projectMembers.userId, actingUserId),
        eq(projectMembers.status, "active"),
      ),
    );
  if (!member) throw new ServiceError(403, "forbidden", "You are not an active member of this project");
  return member;
}

/** Allows active Project Admins, and active members whose role grants any of `anyOf`. */
export async function requireProjectPermission(
  action: AdminAction,
  ...anyOf: [ProjectPermission, ...ProjectPermission[]]
): Promise<ProjectScope & { memberId: string; isProjectAdmin: boolean; permissions: ProjectPermission[] }> {
  const { memberId, organizationId, projectId, isProjectAdmin, permissions } = await requireActiveMember(db, action);
  if (!isProjectAdmin && !anyOf.some((permission) => permissions.includes(permission))) {
    throw new ServiceError(403, "forbidden", `This requires the ${anyOf.map((p) => `"${p}"`).join(" or ")} permission`);
  }
  return { memberId, organizationId, projectId, isProjectAdmin, permissions };
}

/**
 * Runs `change` in a transaction as an active Project Admin. The project row is locked first, so
 * governance changes to one project run one at a time and the checks below cannot race.
 */
function asProjectAdmin<T>(
  action: AdminAction,
  change: (tx: Transaction, scope: ProjectScope, project: typeof projects.$inferSelect) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    const [project] = await tx.select().from(projects).where(eq(projects.id, action.projectId)).for("update");
    const { organizationId, projectId, isProjectAdmin } = await requireActiveMember(tx, action);
    if (!project || !isProjectAdmin) {
      throw new ServiceError(403, "forbidden", "Only an active Project Admin can do this");
    }
    return change(tx, { organizationId, projectId }, project);
  });
}

async function assertAnotherActiveAdmin(tx: Transaction, scope: ProjectScope, exceptMemberId: string) {
  const [other] = await tx
    .select({ id: projectMembers.id })
    .from(projectMembers)
    .innerJoin(projectRoles, eq(projectRoles.id, projectMembers.projectRoleId))
    .where(
      and(
        eq(projectMembers.organizationId, scope.organizationId),
        eq(projectMembers.projectId, scope.projectId),
        eq(projectMembers.status, "active"),
        eq(projectRoles.isProjectAdmin, true),
        ne(projectMembers.id, exceptMemberId),
      ),
    )
    .limit(1);
  if (!other) throw new ServiceError(409, "last_project_admin", "A project must keep at least one active Project Admin");
}

const memberInput = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  name: z.string().trim().min(1).optional(),
  status: z.enum(["invited", "active"]).optional(),
});

/**
 * Adds a person by email, creating their user record if needed, or updates an existing member's
 * role. New members start as `invited`. An existing member's status, including `blocked`, only
 * changes when `status` is given.
 */
export async function inviteOrUpdateProjectMember(
  input: AdminAction & {
    email: string;
    name?: string | undefined;
    projectRoleId: string;
    status?: "invited" | "active" | undefined;
  },
): Promise<Member> {
  const { email, name, status } = parseInput(memberInput, input);
  return asProjectAdmin(input, async (tx, scope) => {
    const [role] = await tx
      .select()
      .from(projectRoles)
      .where(
        and(
          eq(projectRoles.id, input.projectRoleId),
          eq(projectRoles.organizationId, scope.organizationId),
          eq(projectRoles.projectId, scope.projectId),
        ),
      );
    if (!role) throw new ServiceError(404, "role_not_found", "Role not found in this project");

    const findUser = () => tx.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${email}`).limit(1);
    let [user] = await findUser();
    if (!user) {
      await tx.insert(users).values({ email, name: name ?? email }).onConflictDoNothing();
      [user] = await findUser();
    }
    if (!user) throw new Error("User was not created");

    const [existing] = await tx
      .select()
      .from(projectMembers)
      .where(
        and(
          eq(projectMembers.organizationId, scope.organizationId),
          eq(projectMembers.projectId, scope.projectId),
          eq(projectMembers.userId, user.id),
        ),
      );
    if (!existing) {
      const [created] = await tx
        .insert(projectMembers)
        .values({ ...scope, userId: user.id, projectRoleId: role.id, status: status ?? "invited" })
        .returning();
      if (!created) throw new Error("Member was not created");
      return created;
    }

    const newStatus = status ?? existing.status;
    if (!role.isProjectAdmin || newStatus !== "active") await assertAnotherActiveAdmin(tx, scope, existing.id);
    return updateMember(tx, scope, existing.id, { projectRoleId: role.id, status: newStatus });
  });
}

export async function blockProjectMember(input: AdminAction & { memberId: string }): Promise<Member> {
  return asProjectAdmin(input, async (tx, scope) => {
    await assertAnotherActiveAdmin(tx, scope, input.memberId);
    return updateMember(tx, scope, input.memberId, { status: "blocked" });
  });
}

async function updateMember(
  tx: Transaction,
  scope: ProjectScope,
  memberId: string,
  change: Partial<Pick<Member, "projectRoleId" | "status">>,
): Promise<Member> {
  const [member] = await tx
    .update(projectMembers)
    .set(change)
    .where(
      and(
        eq(projectMembers.id, memberId),
        eq(projectMembers.organizationId, scope.organizationId),
        eq(projectMembers.projectId, scope.projectId),
      ),
    )
    .returning();
  if (!member) throw new ServiceError(404, "member_not_found", "Member not found in this project");
  return member;
}

/** Replaces a role's permissions. Whether a role is a Project Admin role cannot be changed here. */
export async function updateProjectRolePermissions(
  input: AdminAction & { projectRoleId: string; permissions: ProjectPermission[] },
) {
  const permissions = [...new Set(parseInput(z.array(ProjectPermissionSchema), input.permissions))];
  return asProjectAdmin(input, async (tx, scope) => {
    const [role] = await tx
      .update(projectRoles)
      .set({ permissions })
      .where(
        and(
          eq(projectRoles.id, input.projectRoleId),
          eq(projectRoles.organizationId, scope.organizationId),
          eq(projectRoles.projectId, scope.projectId),
        ),
      )
      .returning();
    if (!role) throw new ServiceError(404, "role_not_found", "Role not found in this project");
    return role;
  });
}

/** Replaces the board's columns. A column that still holds work items cannot be removed. */
export async function updateProjectKanbanConfig(
  input: AdminAction & { kanbanConfig: KanbanConfig },
): Promise<WorkflowConfig> {
  const { columns } = parseInput(KanbanConfigSchema, input.kanbanConfig);
  return asProjectAdmin(input, async (tx, scope, project) => {
    const used = await tx
      .selectDistinct({ status: workItems.status })
      .from(workItems)
      .where(and(eq(workItems.organizationId, scope.organizationId), eq(workItems.projectId, scope.projectId)));
    const keys = new Set(columns.map((c) => c.key));
    const orphaned = used.map((u) => u.status).filter((status) => !keys.has(status));
    if (orphaned.length > 0) {
      throw new ServiceError(409, "column_in_use", `Columns still contain work items: ${orphaned.join(", ")}`);
    }
    const workflowConfigJson = { ...project.workflowConfigJson, columns };
    await updateProject(tx, scope, { workflowConfigJson });
    return workflowConfigJson;
  });
}

/** Sets the length of sprints planned from now on. Existing sprints keep their dates. */
export async function updateProjectSprintCadence(input: AdminAction & { sprintCadenceDays: number }): Promise<number> {
  const sprintCadenceDays = parseInput(z.int().min(1).max(365), input.sprintCadenceDays);
  return asProjectAdmin(input, async (tx, scope) => {
    await updateProject(tx, scope, { sprintCadenceDays });
    return sprintCadenceDays;
  });
}

/** Sets the project's vision, shown on its overview. Blank clears it. */
export async function updateProjectDescription(input: AdminAction & { description: string }): Promise<string | null> {
  const description = parseInput(z.string().trim().max(5000), input.description) || null;
  return asProjectAdmin(input, async (tx, scope) => {
    await updateProject(tx, scope, { description });
    return description;
  });
}

/**
 * Merges a partial change into the project's AI config. Changing the routing without naming a
 * preset marks the config as `custom`.
 */
export async function updateProjectAiConfig(
  input: AdminAction & { aiConfig: ProjectAiConfigPatch },
): Promise<ProjectAiConfig> {
  const patch = parseInput(ProjectAiConfigPatchSchema, input.aiConfig);
  return asProjectAdmin(input, async (tx, scope, project) => {
    const current = project.aiConfigJson;
    const aiConfigJson: ProjectAiConfig = {
      preset: patch.preset ?? (patch.routing ? "custom" : current.preset),
      routing: { ...current.routing, ...patch.routing },
      guardrails: { ...current.guardrails, ...patch.guardrails },
    };
    await updateProject(tx, scope, { aiConfigJson });
    return aiConfigJson;
  });
}

async function updateProject(
  tx: Transaction,
  { organizationId, projectId }: ProjectScope,
  change: Partial<Pick<typeof projects.$inferSelect, "workflowConfigJson" | "aiConfigJson" | "sprintCadenceDays" | "description">>,
): Promise<void> {
  await tx
    .update(projects)
    .set(change)
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId)));
}
