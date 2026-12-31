import {
  and, db, eq, organizations, projectMembers, projectRoles, projects, releaseTrains, systemTemplates, users, workItems,
} from "@hybrid-pm/db";
import {
  cardChecklist,
  deriveDatesFromWaterfall,
  dodPolicyOf,
  fieldsOf,
  moveAction,
  ProjectAiConfigSchema,
  type ProjectSettings,
  visibleFieldValues,
  type Workspace,
} from "@hybrid-pm/shared";
import { ServiceError } from "../errors.js";
import { checkDod } from "./definitionOfDone.js";
import { type ProjectAccess, type ProjectScope, requireTicketActions } from "./projectGovernance.js";
import { findImpact, loadProjectPlan } from "./projectPlan.js";
import { describeCollisions } from "./projectSchedule.js";

async function loadProject({ organizationId, projectId }: ProjectScope) {
  const [row] = await db
    .select({ project: projects, organizationName: organizations.name })
    .from(projects)
    .innerJoin(organizations, eq(organizations.id, projects.organizationId))
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId)));
  if (!row) throw new ServiceError(404, "project_not_found", "Project not found");
  return row;
}

const loadMembers = ({ organizationId, projectId }: ProjectScope) =>
  db
    .select({
      id: projectMembers.id, userId: users.id, name: users.name, email: users.email, status: projectMembers.status,
      roleId: projectRoles.id, roleKey: projectRoles.key, roleName: projectRoles.name,
    })
    .from(projectMembers)
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .innerJoin(projectRoles, eq(projectRoles.id, projectMembers.projectRoleId))
    .where(and(eq(projectMembers.organizationId, organizationId), eq(projectMembers.projectId, projectId)))
    .orderBy(projectMembers.createdAt);

/** Everything the planning views show. The caller supplies access from requireProjectPermission. */
export async function getWorkspace(access: ProjectAccess): Promise<Workspace> {
  const { organizationId, projectId, memberId, roleKey, isProjectAdmin, permissions, ticketPermissions } = access;
  const { project, organizationName } = await loadProject(access);
  const plan = await loadProjectPlan(access);
  const trains = await db
    .select()
    .from(releaseTrains)
    .where(and(eq(releaseTrains.organizationId, organizationId), eq(releaseTrains.projectId, projectId)));
  const members = await loadMembers(access);

  const codes = new Map(
    [...plan.milestones, ...plan.tasks, ...plan.sprints, ...plan.items, ...trains].map((r) => [r.id, r.externalCode]),
  );
  const codeOf = (id: string) => codes.get(id) ?? id;
  const optionalCode = (id: string | null) => (id === null ? null : codeOf(id));
  const nameByUser = new Map(members.map((m) => [m.userId, m.name]));
  const dodPolicy = dodPolicyOf(project.workflowConfigJson);
  const memberByUser = new Map(members.map((m) => [m.userId, m.id]));
  const typeOf = (id: string) =>
    plan.itemById.has(id) ? "work_item" as const : plan.taskById.has(id) ? "waterfall_task" as const : "milestone" as const;
  const done = project.workflowConfigJson.columns.at(-1)?.key;
  const canSeePayments = isProjectAdmin || permissions.includes("plan:edit");
  const { collisions } = deriveDatesFromWaterfall(plan.milestones, plan.tasks, plan.sprints, plan.items);

  return {
    project: {
      id: project.id, code: project.code, name: project.name, description: project.description, organizationName,
      sprintCadenceDays: project.sprintCadenceDays, workflow: project.workflowConfigJson,
    },
    me: { memberId, roleKey, isProjectAdmin, permissions, ticketPermissions },
    members: members.map(({ id, name, roleKey: key, roleName, status }) => ({ id, name, roleKey: key, roleName, status })),
    milestones: plan.milestones
      .map((m) => ({
        code: m.externalCode, name: m.name, description: m.description, isPaidDeliverable: m.isPaidDeliverable,
        paymentAmount: canSeePayments && m.paymentAmount !== null ? Number(m.paymentAmount) : null,
        plannedDate: m.plannedDate, derivedCompletionDate: m.derivedCompletionDate,
      }))
      .sort((a, b) => a.plannedDate.localeCompare(b.plannedDate)),
    tasks: plan.tasks
      .map((t) => ({
        code: t.externalCode, name: t.name, milestoneCode: codeOf(t.milestoneId), parentCode: optionalCode(t.parentTaskId),
        plannedStart: t.plannedStart, plannedEnd: t.plannedEnd, durationDays: t.durationDays, isCriticalPath: t.isCriticalPath,
      }))
      .sort((a, b) => a.plannedStart.localeCompare(b.plannedStart) || a.code.localeCompare(b.code)),
    releaseTrains: trains
      .map((t) => ({
        code: t.externalCode, name: t.name, customerValueObjective: t.customerValueObjective,
        wsjfScore: t.wsjfScore === null ? null : Number(t.wsjfScore), milestoneCode: optionalCode(t.targetMilestoneId),
      }))
      .sort((a, b) => (b.wsjfScore ?? -1) - (a.wsjfScore ?? -1)),
    sprints: plan.sprints
      .map((s) => ({
        code: s.externalCode, name: s.name, releaseTrainCode: optionalCode(s.releaseTrainId),
        waterfallTaskCode: optionalCode(s.waterfallTaskId), startDate: s.startDate, endDate: s.endDate,
        capacityPoints: s.capacityPoints,
      }))
      .sort((a, b) => a.startDate.localeCompare(b.startDate)),
    workItems: plan.items
      .map((i) => ({
        id: i.id, code: i.externalCode, type: i.type, title: i.title, description: i.description, status: i.status,
        parentCode: optionalCode(i.parentId), waterfallTaskCode: optionalCode(plan.taskIdOf(i)),
        releaseTrainCode: optionalCode(i.releaseTrainId), sprintCode: optionalCode(i.sprintId),
        assigneeMemberId: i.assigneeId === null ? null : memberByUser.get(i.assigneeId) ?? null,
        businessValue: i.businessValue, storyPoints: i.storyPoints,
        derivedStartDate: i.derivedStartDate, derivedDueDate: i.derivedDueDate,
        milestoneImpact: i.status === done ? [] : findImpact(i.id, plan).badges,
        fields: visibleFieldValues(fieldsOf(project.workflowConfigJson, i.type), i.cardFieldsJson),
        checklist: cardChecklist(dodPolicy, i.type, i.dodChecklistJson).map(({ completedByUserId, ...item }) => ({
          ...item, completedBy: nameByUser.get(completedByUserId ?? "") ?? null,
        })),
      }))
      .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })),
    links: plan.impactEdges.map((e) => ({
      sourceCode: codeOf(e.sourceId), sourceType: typeOf(e.sourceId),
      targetCode: codeOf(e.targetId), targetType: typeOf(e.targetId), relationType: e.relationType,
    })),
    scheduleWarnings: describeCollisions(collisions, codeOf),
  };
}

export async function getProjectSettings(access: ProjectAccess): Promise<ProjectSettings> {
  if (!access.isProjectAdmin) throw new ServiceError(403, "forbidden", "Only an active Project Admin can do this");
  const { project } = await loadProject(access);
  const roles = await db
    .select({
      id: projectRoles.id, key: projectRoles.key, name: projectRoles.name, isProjectAdmin: projectRoles.isProjectAdmin,
      permissions: projectRoles.permissions, ticketPermissions: projectRoles.ticketPermissions,
    })
    .from(projectRoles)
    .where(and(eq(projectRoles.organizationId, access.organizationId), eq(projectRoles.projectId, access.projectId)));
  const presets = await db.select().from(systemTemplates).where(eq(systemTemplates.type, "ai_preset")).orderBy(systemTemplates.createdAt);
  return {
    roles: roles.sort((a, b) => Number(b.isProjectAdmin) - Number(a.isProjectAdmin) || a.name.localeCompare(b.name)),
    members: (await loadMembers(access)).map(({ id, name, email, roleId, status }) => ({ id, name, email, roleId, status })),
    workflow: project.workflowConfigJson,
    sprintCadenceDays: project.sprintCadenceDays,
    aiConfig: project.aiConfigJson,
    aiPresets: presets.flatMap((t) => {
      const config = ProjectAiConfigSchema.safeParse(t.configJson);
      return config.success ? [{ key: t.key, name: t.name, config: config.data }] : [];
    }),
  };
}

/** Moves a work item to another column of the project's board. Returns warnings from the Definition of Done. */
export async function updateWorkItemStatus(access: ProjectAccess, workItemId: string, status: string): Promise<string[]> {
  return db.transaction(async (tx) => {
    // Shares the lock that column changes take, so a column cannot vanish while an item moves to it.
    const [project] = await tx
      .select()
      .from(projects)
      .where(and(eq(projects.id, access.projectId), eq(projects.organizationId, access.organizationId)))
      .for("share");
    if (!project?.workflowConfigJson.columns.some((c) => c.key === status)) {
      throw new ServiceError(400, "unknown_status", `This project has no "${status}" column`);
    }
    const thisItem = and(
      eq(workItems.id, workItemId), eq(workItems.organizationId, access.organizationId), eq(workItems.projectId, access.projectId),
    );
    const [item] = await tx.select().from(workItems).where(thisItem).for("update");
    if (!item) throw new ServiceError(404, "work_item_not_found", "Work item not found in this project");
    requireTicketActions(access, item.type, moveAction(status, project.workflowConfigJson.columns));
    const warnings = checkDod(access, project.workflowConfigJson, {
      code: item.externalCode, type: item.type, checklist: item.dodChecklistJson, fields: item.cardFieldsJson, from: item.status, to: status,
    });
    await tx.update(workItems).set({ status }).where(thisItem);
    return warnings;
  });
}
