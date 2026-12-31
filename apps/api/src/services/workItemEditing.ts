import {
  and, db, eq, milestones, projects, sprints, type Transaction, waterfallTasks, workItems,
} from "@hybrid-pm/db";
import { detectDependencyCycles, type WorkItemType, WorkItemTypeSchema } from "@hybrid-pm/shared";
import { z } from "zod";
import { ServiceError } from "../errors.js";
import { loadAssignableMembers } from "./excelIngestion.js";
import type { ProjectScope } from "./projectGovernance.js";
import { recalculateProjectSchedule } from "./projectSchedule.js";

/** The same prefixes the planning coach uses. */
const PREFIXES: Record<WorkItemType, string> = {
  epic: "EP", function: "FN", user_story: "US", spike: "SPK", bug: "BUG", task: "TSK", subtask: "SUB",
};

const code = z.string().trim().min(1).max(100);
const amount = z.number().nonnegative().max(999_999.99);
const title = z.string().trim().min(1).max(500);
const description = z.string().trim().max(20_000);

/** There are no dates here: the engine derives them from the sprint or the waterfall task. */
export const NewWorkItemSchema = z.strictObject({
  type: WorkItemTypeSchema.default("task"),
  title,
  description: description.optional(),
  status: code.optional().describe("Key of a board column. The first column if left out"),
  parent_code: code.optional().describe("Code of an existing work item"),
  waterfall_task_code: code.optional(),
  sprint_code: code.optional().describe("Code of an existing sprint"),
  assignee_email: z.email().optional().describe("Email of a project member"),
  business_value: amount.optional(),
  story_points: amount.optional(),
});
export type NewWorkItem = z.infer<typeof NewWorkItemSchema>;

/** Only the given fields change. Null clears one. */
export const WorkItemChangesSchema = z.strictObject({
  type: WorkItemTypeSchema.optional(),
  title: title.optional(),
  description: description.nullable().optional(),
  status: code.optional().describe("Key of a board column"),
  parent_code: code.nullable().optional(),
  waterfall_task_code: code.nullable().optional(),
  sprint_code: code.nullable().optional(),
  assignee_email: z.email().nullable().optional(),
  business_value: amount.nullable().optional(),
  story_points: amount.nullable().optional(),
});
export type WorkItemChanges = z.infer<typeof WorkItemChangesSchema>;

/** Runs `change` with the project locked, so codes and columns cannot move under it, then reschedules. */
function editing<T>(scope: ProjectScope, change: (tx: Transaction, lookup: Lookup) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    const lookup = await loadLookup(tx, scope);
    const result = await change(tx, lookup);
    await recalculateProjectSchedule(tx, scope);
    return result;
  });
}

type Lookup = Awaited<ReturnType<typeof loadLookup>>;

async function loadLookup(tx: Transaction, scope: ProjectScope) {
  const { organizationId, projectId } = scope;
  const inProject = (table: typeof milestones | typeof waterfallTasks | typeof sprints | typeof workItems) =>
    and(eq(table.organizationId, organizationId), eq(table.projectId, projectId));
  const [project] = await tx
    .select().from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId)))
    .for("update");
  if (!project) throw new ServiceError(404, "project_not_found", "Project not found");
  const milestoneRows = await tx.select().from(milestones).where(inProject(milestones));
  const taskRows = await tx.select().from(waterfallTasks).where(inProject(waterfallTasks));
  const sprintRows = await tx.select().from(sprints).where(inProject(sprints));
  const itemRows = await tx.select().from(workItems).where(inProject(workItems));
  const members = await loadAssignableMembers(tx, scope);

  const find = <T extends { externalCode: string }>(rows: T[], label: string, wanted: string): T => {
    const row = rows.find((r) => r.externalCode === wanted);
    if (!row) throw new ServiceError(400, "unknown_code", `This project has no ${label} ${wanted}`);
    return row;
  };
  return {
    columns: project.workflowConfigJson.columns.map((c) => c.key),
    items: itemRows,
    /** Milestones, waterfall tasks and work items share one set of codes. */
    usedCodes: new Set([...milestoneRows, ...taskRows, ...itemRows].map((r) => r.externalCode)),
    item: (wanted: string) => find(itemRows, "work item", wanted),
    task: (wanted: string) => find(taskRows, "waterfall task", wanted),
    sprint: (wanted: string) => find(sprintRows, "sprint", wanted),
    assignee: (email: string) => {
      const userId = members.get(email.toLowerCase());
      if (!userId) throw new ServiceError(400, "unknown_assignee", `${email} is not a member of this project`);
      return userId;
    },
  };
}

/** Turns codes into the columns to write. Fields that were not given are left out. */
function toColumns(input: WorkItemChanges, lookup: Lookup) {
  if (input.status !== undefined && !lookup.columns.includes(input.status)) {
    throw new ServiceError(400, "unknown_status", `Unknown status "${input.status}". Use one of: ${lookup.columns.join(", ")}`);
  }
  const given = <T, R>(value: T | null | undefined, find: (value: T) => R) => (value === null || value === undefined ? null : find(value));
  const sprint = given(input.sprint_code, lookup.sprint);
  return {
    ...(input.type !== undefined && { type: input.type }),
    ...(input.title !== undefined && { title: input.title }),
    ...(input.description !== undefined && { description: input.description }),
    ...(input.status !== undefined && { status: input.status }),
    ...(input.parent_code !== undefined && { parentId: given(input.parent_code, (c) => lookup.item(c).id) }),
    ...(input.waterfall_task_code !== undefined && { waterfallTaskId: given(input.waterfall_task_code, (c) => lookup.task(c).id) }),
    ...(input.sprint_code !== undefined && { sprintId: sprint?.id ?? null }),
    // An item without a train joins the one of its sprint.
    ...(sprint?.releaseTrainId && { releaseTrainId: sprint.releaseTrainId }),
    ...(input.assignee_email !== undefined && { assigneeId: given(input.assignee_email, lookup.assignee) }),
    ...(input.business_value !== undefined && { businessValue: input.business_value }),
    ...(input.story_points !== undefined && { storyPoints: input.story_points }),
  };
}

function nextCode(type: WorkItemType, used: ReadonlySet<string>): string {
  const pattern = new RegExp(`^${PREFIXES[type]}-(\\d+)$`);
  const highest = Math.max(0, ...[...used].map((c) => Number(pattern.exec(c)?.[1] ?? 0)));
  return `${PREFIXES[type]}-${highest + 1}`;
}

/** Adds all the items or none, and returns their new codes in order. Callers must authorize the user first. */
export function createWorkItems(scope: ProjectScope, items: NewWorkItem[]): Promise<string[]> {
  return editing(scope, async (tx, lookup) => {
    const { organizationId, projectId } = scope;
    const rows = items.map((item) => {
      const externalCode = nextCode(item.type, lookup.usedCodes);
      lookup.usedCodes.add(externalCode);
      return { status: lookup.columns[0], ...toColumns(item, lookup), organizationId, projectId, externalCode, type: item.type, title: item.title };
    });
    await tx.insert(workItems).values(rows);
    return rows.map((r) => r.externalCode);
  });
}

/** Changes one item. Callers must authorize the user first. */
export function updateWorkItem(scope: ProjectScope, itemCode: string, changes: WorkItemChanges): Promise<void> {
  return editing(scope, async (tx, lookup) => {
    const item = lookup.item(itemCode);
    const { releaseTrainId, ...rest } = toColumns(changes, lookup);
    const columns = { ...rest, ...(releaseTrainId && !item.releaseTrainId && { releaseTrainId }) };
    if (Object.keys(columns).length === 0) throw new ServiceError(400, "nothing_to_change", "Give at least one field to change");
    if (columns.parentId) {
      const parents = lookup.items.map((i) => (i.id === item.id ? { ...i, parentId: columns.parentId } : i));
      const { hasCycle } = detectDependencyCycles(
        parents.flatMap((i) => (i.parentId ? [{ sourceId: i.parentId, targetId: i.id, relationType: "blocks" as const }] : [])),
      );
      if (hasCycle || columns.parentId === item.id) {
        throw new ServiceError(400, "circular_parent", `${changes.parent_code} cannot be the parent of ${itemCode}: it would contain itself`);
      }
    }
    await tx
      .update(workItems)
      .set(columns)
      .where(and(eq(workItems.id, item.id), eq(workItems.organizationId, scope.organizationId), eq(workItems.projectId, scope.projectId)));
  });
}
