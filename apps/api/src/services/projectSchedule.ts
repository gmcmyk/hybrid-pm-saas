import {
  and,
  dependencies,
  eq,
  milestones,
  sprints,
  sql,
  type Transaction,
  waterfallTasks,
  workItems,
} from "@hybrid-pm/db";
import { calculateCriticalPath, deriveDatesFromWaterfall, type ScheduleCollision, type ScheduleWarning } from "@hybrid-pm/shared";
import type { ProjectScope } from "./projectGovernance.js";

/** Swaps the database ids in collisions for project codes. */
export function describeCollisions(collisions: ScheduleCollision[], codeOf: (id: string) => string): ScheduleWarning[] {
  return collisions.map(({ entityId, limitId, message, ...rest }) => ({
    ...rest,
    entityCode: codeOf(entityId),
    limitCode: codeOf(limitId),
    message: message.replace(entityId, () => codeOf(entityId)).replace(limitId, () => codeOf(limitId)),
  }));
}

/**
 * Recalculates every engine-owned column for the whole project, because new rows can change the
 * critical path and completion dates of existing ones. All date math happens in the engine.
 */
export async function recalculateProjectSchedule(tx: Transaction, scope: ProjectScope) {
  const { organizationId, projectId } = scope;
  const inProject = (table: typeof milestones | typeof waterfallTasks | typeof sprints | typeof workItems | typeof dependencies) =>
    and(eq(table.organizationId, organizationId), eq(table.projectId, projectId));

  const milestoneRows = await tx.select().from(milestones).where(inProject(milestones));
  const taskRows = await tx.select().from(waterfallTasks).where(inProject(waterfallTasks));
  const sprintRows = await tx.select().from(sprints).where(inProject(sprints));
  const itemRows = await tx.select().from(workItems).where(inProject(workItems));
  const edges = await tx.select().from(dependencies).where(inProject(dependencies));

  const cpm = calculateCriticalPath(taskRows, edges);
  const derived = deriveDatesFromWaterfall(milestoneRows, taskRows, sprintRows, itemRows);

  // One statement per table, with the rows sent as a single JSON parameter. Unchanged rows are
  // skipped, so updated_at keeps meaning that something changed.
  const taskValues = cpm.tasks.map((t) => ({ id: t.id, critical: t.isCriticalPath }));
  await tx.execute(sql`
    update waterfall_tasks t set is_critical_path = v.critical, updated_at = now()
    from jsonb_to_recordset(${JSON.stringify(taskValues)}::jsonb) as v(id uuid, critical boolean)
    where t.id = v.id and t.is_critical_path is distinct from v.critical and t.organization_id = ${organizationId} and t.project_id = ${projectId}`);

  const itemValues = derived.workItems.map((w) => ({ id: w.id, start: w.derivedStartDate, due: w.derivedDueDate }));
  await tx.execute(sql`
    update work_items t set derived_start_date = v.start, derived_due_date = v.due, updated_at = now()
    from jsonb_to_recordset(${JSON.stringify(itemValues)}::jsonb) as v(id uuid, start date, due date)
    where t.id = v.id and (t.derived_start_date, t.derived_due_date) is distinct from (v.start, v.due) and t.organization_id = ${organizationId} and t.project_id = ${projectId}`);

  const milestoneValues = derived.milestones.map((m) => ({ id: m.id, completion: m.derivedCompletionDate }));
  await tx.execute(sql`
    update milestones t set derived_completion_date = v.completion, updated_at = now()
    from jsonb_to_recordset(${JSON.stringify(milestoneValues)}::jsonb) as v(id uuid, completion date)
    where t.id = v.id and t.derived_completion_date is distinct from v.completion and t.organization_id = ${organizationId} and t.project_id = ${projectId}`);

  const codeById = new Map(
    [...milestoneRows, ...taskRows, ...sprintRows, ...itemRows].map((row) => [row.id, row.externalCode]),
  );
  const codeOf = (id: string) => codeById.get(id) ?? id;
  const warnings = describeCollisions(derived.collisions, codeOf);

  return { projectDurationDays: cpm.projectDurationDays, criticalPath: cpm.criticalPath.map(codeOf), warnings };
}
