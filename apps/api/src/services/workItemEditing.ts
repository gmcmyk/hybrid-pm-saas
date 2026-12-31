import {
  and, db, eq, milestones, projectMembers, projects, releaseTrains, sprints, type Transaction, waterfallTasks, workItems,
} from "@hybrid-pm/db";
import { detectDependencyCycles, moveAction, type NewWorkItem, type WorkItemChanges, type WorkItemType } from "@hybrid-pm/shared";
import { ServiceError } from "../errors.js";
import { withFieldChanges } from "./cardFields.js";
import { checkDod } from "./definitionOfDone.js";
import { loadAssignableMembers } from "./excelIngestion.js";
import { type ProjectAccess, type ProjectScope, requireTicketActions } from "./projectGovernance.js";
import { recalculateProjectSchedule } from "./projectSchedule.js";

/** The same prefixes the planning coach uses. */
const PREFIXES: Record<WorkItemType, string> = {
  epic: "EP", function: "FN", user_story: "US", spike: "SPK", bug: "BUG", task: "TSK", subtask: "SUB",
};

/** People are named by email in Claude Code, and by member id in the app. */
type Assignee = { assignee_member_id?: string | null | undefined };

/** The database, or a transaction that the change should be part of. */
export type Runner = Pick<Transaction, "transaction">;

/** Runs `change` with the project locked, so codes and columns cannot move under it, then reschedules. */
function editing<T>(on: Runner, scope: ProjectScope, change: (tx: Transaction, lookup: Lookup) => Promise<T>): Promise<T> {
  return on.transaction(async (tx) => {
    const lookup = await loadLookup(tx, scope);
    const result = await change(tx, lookup);
    await recalculateProjectSchedule(tx, scope);
    return result;
  });
}

type Lookup = Awaited<ReturnType<typeof loadLookup>>;

async function loadLookup(tx: Transaction, scope: ProjectScope) {
  const { organizationId, projectId } = scope;
  const inProject = (table: typeof milestones | typeof waterfallTasks | typeof sprints | typeof releaseTrains | typeof projectMembers | typeof workItems) =>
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
  const trainRows = await tx.select().from(releaseTrains).where(inProject(releaseTrains));
  const memberRows = await tx.select().from(projectMembers).where(inProject(projectMembers));
  const members = await loadAssignableMembers(tx, scope);

  const find = <T extends { externalCode: string }>(rows: T[], label: string, wanted: string): T => {
    const row = rows.find((r) => r.externalCode === wanted);
    if (!row) throw new ServiceError(400, "unknown_code", `This project has no ${label} ${wanted}`);
    return row;
  };
  return {
    columns: project.workflowConfigJson.columns.map((c) => c.key),
    workflow: project.workflowConfigJson,
    move: (status: string) => moveAction(status, project.workflowConfigJson.columns),
    items: itemRows,
    /** Milestones, waterfall tasks and work items share one set of codes. */
    usedCodes: new Set([...milestoneRows, ...taskRows, ...itemRows].map((r) => r.externalCode)),
    item: (wanted: string) => find(itemRows, "work item", wanted),
    task: (wanted: string) => find(taskRows, "waterfall task", wanted),
    sprint: (wanted: string) => find(sprintRows, "sprint", wanted),
    train: (wanted: string) => find(trainRows, "release train", wanted),
    member: (id: string) => {
      const member = memberRows.find((m) => m.id === id && m.status !== "blocked");
      if (!member) throw new ServiceError(400, "unknown_assignee", "That person is not a member of this project");
      return member.userId;
    },
    assignee: (email: string) => {
      const userId = members.get(email.toLowerCase());
      if (!userId) throw new ServiceError(400, "unknown_assignee", `${email} is not a member of this project`);
      return userId;
    },
  };
}

/** Turns codes into the columns to write. Fields that were not given are left out. */
function toColumns(input: WorkItemChanges & Assignee, lookup: Lookup) {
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
    ...(input.release_train_code !== undefined
      ? { releaseTrainId: given(input.release_train_code, (c) => lookup.train(c).id) }
      : sprint?.releaseTrainId && { releaseTrainId: sprint.releaseTrainId }),
    ...(input.assignee_email !== undefined && { assigneeId: given(input.assignee_email, lookup.assignee) }),
    ...(input.assignee_member_id !== undefined && { assigneeId: given(input.assignee_member_id, lookup.member) }),
    ...(input.business_value !== undefined && { businessValue: input.business_value }),
    ...(input.story_points !== undefined && { storyPoints: input.story_points }),
  };
}

function nextCode(type: WorkItemType, used: ReadonlySet<string>): string {
  const pattern = new RegExp(`^${PREFIXES[type]}-(\\d+)$`);
  const highest = Math.max(0, ...[...used].map((c) => Number(pattern.exec(c)?.[1] ?? 0)));
  return `${PREFIXES[type]}-${highest + 1}`;
}

/** Adds all the items or none, and returns their new codes in order, with warnings from the Definition of Done. The role must be allowed to create each type. */
export function createWorkItems(scope: ProjectAccess, items: (NewWorkItem & Assignee)[], on: Runner = db): Promise<{ codes: string[]; warnings: string[] }> {
  return editing(on, scope, async (tx, lookup) => {
    const { organizationId, projectId } = scope;
    const warnings: string[] = [];
    const rows = items.map((item) => {
      const closes = item.status !== undefined && lookup.move(item.status) === "close";
      requireTicketActions(scope, item.type, "create", ...(closes ? (["close"] as const) : []));
      const externalCode = nextCode(item.type, lookup.usedCodes);
      lookup.usedCodes.add(externalCode);
      const columns = toColumns(item, lookup);
      const cardFieldsJson = withFieldChanges(lookup.workflow, item.type, {}, item.fields ?? {});
      if (item.status !== undefined) {
        warnings.push(...checkDod(scope, lookup.workflow, { code: externalCode, type: item.type, checklist: [], fields: cardFieldsJson, from: null, to: item.status }));
      }
      return { status: lookup.columns[0], ...columns, cardFieldsJson, organizationId, projectId, externalCode, type: item.type, title: item.title };
    });
    await tx.insert(workItems).values(rows);
    return { codes: rows.map((r) => r.externalCode), warnings };
  });
}

/** Changes one item, if the role may do so for its type. Returns warnings from the Definition of Done. */
export function updateWorkItem(scope: ProjectAccess, itemCode: string, changes: WorkItemChanges & Assignee, on: Runner = db): Promise<string[]> {
  return editing(on, scope, async (tx, lookup) => {
    const item = lookup.item(itemCode);
    const { status, ...content } = changes;
    if (status !== undefined) requireTicketActions(scope, item.type, lookup.move(status));
    if (status === undefined || Object.keys(content).length > 0) requireTicketActions(scope, item.type, "edit");
    // Otherwise a role could make an epic out of a task.
    if (changes.type !== undefined && changes.type !== item.type) requireTicketActions(scope, changes.type, "create");
    const type = changes.type ?? item.type;
    const cardFieldsJson = withFieldChanges(lookup.workflow, type, item.cardFieldsJson, changes.fields ?? {});
    const { releaseTrainId, ...rest } = toColumns(changes, lookup);
    const setsTrain = changes.release_train_code !== undefined || (releaseTrainId && !item.releaseTrainId);
    const setsFields = Object.keys(changes.fields ?? {}).length > 0;
    const columns = { ...rest, ...(setsFields && { cardFieldsJson }), ...(setsTrain && { releaseTrainId: releaseTrainId ?? null }) };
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
    const warnings = status === undefined ? [] : checkDod(scope, lookup.workflow, {
      code: itemCode, type, checklist: item.dodChecklistJson, fields: cardFieldsJson, from: item.status, to: status,
    });
    await tx
      .update(workItems)
      .set(columns)
      .where(and(eq(workItems.id, item.id), eq(workItems.organizationId, scope.organizationId), eq(workItems.projectId, scope.projectId)));
    return warnings;
  });
}
