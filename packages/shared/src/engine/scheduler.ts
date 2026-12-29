/** Pure scheduling functions. No I/O and no LLM calls. */

import { daysBetween, toDayNumber } from "./dates.js";
import {
  DependencyCycleError,
  detectDependencyCycles,
  type DependencyEdge,
} from "./dependencyGraph.js";

// ---------------------------------------------------------------------------
// Critical Path Method
// ---------------------------------------------------------------------------

export interface CpmTask {
  id: string;
  durationDays: number;
  parentTaskId?: string | null;
}

/**
 * Times are day offsets from project start (day 0). Finishes are exclusive: a 3-day task
 * starting on day 0 has earlyFinish 3, and its successor can start on day 3.
 */
export interface CpmResult {
  id: string;
  earlyStart: number;
  earlyFinish: number;
  lateStart: number;
  lateFinish: number;
  totalFloat: number;
  isCriticalPath: boolean;
}

export interface CriticalPathResult {
  projectDurationDays: number;
  /** One entry per input task, in input order. */
  tasks: CpmResult[];
  /** Critical leaf tasks in execution order. Parallel critical paths are merged. */
  criticalPath: string[];
}

function assertNoCycle(edges: readonly DependencyEdge[]): void {
  const { hasCycle, cyclePath } = detectDependencyCycles(edges);
  if (hasCycle) throw new DependencyCycleError(cyclePath);
}

function indexById<T extends { id: string }>(items: readonly T[], label: string): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of items) {
    if (map.has(item.id)) throw new Error(`Duplicate ${label} id "${item.id}"`);
    map.set(item.id, item);
  }
  return map;
}

/**
 * Forward and backward CPM pass over finish-to-start `blocks` dependencies.
 *
 * - Edges of other types, or touching ids that are not in `waterfallTasks`, are ignored.
 * - Summary tasks (those with children) are not scheduled themselves: their own duration is
 *   ignored, their values roll up from their leaf tasks, and their dependencies apply to
 *   every leaf below them.
 *
 * Throws DependencyCycleError if the dependencies or the task hierarchy are circular.
 */
export function calculateCriticalPath(
  waterfallTasks: readonly CpmTask[],
  dependencies: readonly DependencyEdge[],
): CriticalPathResult {
  const taskById = indexById(waterfallTasks, "waterfall task");
  const children = new Map<string, string[]>();
  const hierarchy: DependencyEdge[] = [];
  for (const { id, durationDays, parentTaskId } of waterfallTasks) {
    if (!Number.isInteger(durationDays) || durationDays < 0) {
      throw new Error(`Task "${id}" needs a whole, non-negative durationDays, got ${durationDays}`);
    }
    if (parentTaskId == null || !taskById.has(parentTaskId)) continue;
    children.set(parentTaskId, [...(children.get(parentTaskId) ?? []), id]);
    hierarchy.push({ sourceId: parentTaskId, targetId: id, relationType: "blocks" });
  }
  assertNoCycle(hierarchy);

  const leavesOf = (id: string): string[] => children.get(id)?.flatMap(leavesOf) ?? [id];

  const leafEdges: DependencyEdge[] = [];
  const successors = new Map<string, string[]>();
  const predecessors = new Map<string, string[]>();
  const leaves = waterfallTasks.filter((t) => !children.has(t.id));
  for (const { id } of leaves) {
    successors.set(id, []);
    predecessors.set(id, []);
  }
  for (const { sourceId, targetId, relationType } of dependencies) {
    if (relationType !== "blocks" || !taskById.has(sourceId) || !taskById.has(targetId)) continue;
    for (const source of leavesOf(sourceId)) {
      for (const target of leavesOf(targetId)) {
        leafEdges.push({ sourceId: source, targetId: target, relationType });
        successors.get(source)?.push(target);
        predecessors.get(target)?.push(source);
      }
    }
  }
  assertNoCycle(leafEdges);

  // Kahn's topological order; the graph is known to be acyclic here.
  const remaining = new Map(leaves.map((t) => [t.id, predecessors.get(t.id)?.length ?? 0]));
  const order = leaves.filter((t) => remaining.get(t.id) === 0);
  for (const task of order) {
    for (const next of successors.get(task.id) ?? []) {
      const count = (remaining.get(next) ?? 0) - 1;
      remaining.set(next, count);
      const nextTask = taskById.get(next);
      if (count === 0 && nextTask) order.push(nextTask);
    }
  }

  const earlyFinish = new Map<string, number>();
  let projectDurationDays = 0;
  for (const { id, durationDays } of order) {
    let start = 0;
    for (const p of predecessors.get(id) ?? []) start = Math.max(start, earlyFinish.get(p) ?? 0);
    earlyFinish.set(id, start + durationDays);
    projectDurationDays = Math.max(projectDurationDays, start + durationDays);
  }

  const results = new Map<string, CpmResult>();
  for (const { id, durationDays } of [...order].reverse()) {
    let lateFinish = projectDurationDays;
    for (const s of successors.get(id) ?? []) {
      lateFinish = Math.min(lateFinish, results.get(s)?.lateStart ?? lateFinish);
    }
    const finish = earlyFinish.get(id) ?? 0;
    const totalFloat = lateFinish - finish;
    results.set(id, {
      id,
      earlyStart: finish - durationDays,
      earlyFinish: finish,
      lateStart: lateFinish - durationDays,
      lateFinish,
      totalFloat,
      isCriticalPath: totalFloat === 0,
    });
  }

  const resultFor = (id: string): CpmResult => {
    const rolled = leavesOf(id).map((leaf) => {
      const result = results.get(leaf);
      if (!result) throw new Error(`Task "${leaf}" was not scheduled`);
      return result;
    });
    const min = (pick: (r: CpmResult) => number) => rolled.reduce((m, r) => Math.min(m, pick(r)), Infinity);
    const max = (pick: (r: CpmResult) => number) => rolled.reduce((m, r) => Math.max(m, pick(r)), -Infinity);
    const totalFloat = min((r) => r.totalFloat);
    return {
      id,
      earlyStart: min((r) => r.earlyStart),
      earlyFinish: max((r) => r.earlyFinish),
      lateStart: min((r) => r.lateStart),
      lateFinish: max((r) => r.lateFinish),
      totalFloat,
      isCriticalPath: totalFloat === 0,
    };
  };

  return {
    projectDurationDays,
    tasks: waterfallTasks.map((t) => resultFor(t.id)),
    criticalPath: order.filter((t) => results.get(t.id)?.isCriticalPath).map((t) => t.id),
  };
}

// ---------------------------------------------------------------------------
// Waterfall-to-sprint date derivation
// ---------------------------------------------------------------------------

export interface SchedulerMilestone {
  id: string;
  plannedDate: string;
}

export interface SchedulerWaterfallTask {
  id: string;
  milestoneId: string | null;
  plannedStart: string;
  plannedEnd: string;
}

export interface SchedulerSprint {
  id: string;
  waterfallTaskId?: string | null;
  startDate: string;
  endDate: string;
}

export interface SchedulerWorkItem {
  id: string;
  sprintId?: string | null;
  waterfallTaskId?: string | null;
}

export interface ScheduleCollision {
  entityType: "waterfall_task" | "sprint" | "work_item";
  entityId: string;
  /** What the entity overruns. */
  limitType: "waterfall_task" | "milestone";
  limitId: string;
  entityDate: string;
  limitDate: string;
  overrunDays: number;
  message: string;
}

export type WithDerivedDates<W> = W & {
  derivedStartDate: string | null;
  derivedDueDate: string | null;
};
export type WithDerivedCompletion<M> = M & { derivedCompletionDate: string | null };

export interface DerivedSchedule<M, W> {
  milestones: WithDerivedCompletion<M>[];
  workItems: WithDerivedDates<W>[];
  collisions: ScheduleCollision[];
}

/**
 * Derives work item dates, rolls completion dates up to milestones and reports overruns.
 *
 * - A work item takes its sprint's dates, else its waterfall task's dates, else null.
 * - Its waterfall task is the one it links to, else the one its sprint links to.
 * - A milestone's derivedCompletionDate is the latest of its tasks' planned ends and the
 *   sprints and work items under those tasks. Planned ends always count, so a partly planned
 *   backlog never makes a milestone look early. It is null when the milestone has no tasks.
 *
 * Throws on invalid dates and on references to ids that were not supplied.
 */
export function deriveDatesFromWaterfall<M extends SchedulerMilestone, W extends SchedulerWorkItem>(
  milestones: readonly M[],
  waterfallTasks: readonly SchedulerWaterfallTask[],
  sprints: readonly SchedulerSprint[],
  workItems: readonly W[],
): DerivedSchedule<M, W> {
  const milestoneById = indexById(milestones, "milestone");
  const taskById = indexById(waterfallTasks, "waterfall task");
  const sprintById = indexById(sprints, "sprint");
  indexById(workItems, "work item");

  for (const m of milestones) toDayNumber(m.plannedDate);
  for (const t of waterfallTasks) assertRange("Waterfall task", t.id, t.plannedStart, t.plannedEnd);
  for (const s of sprints) assertRange("Sprint", s.id, s.startDate, s.endDate);

  const collisions: ScheduleCollision[] = [];
  const completion = new Map<string, string>();

  const checkLimit = (
    entityType: ScheduleCollision["entityType"],
    entityId: string,
    entityDate: string,
    limitType: ScheduleCollision["limitType"],
    limitId: string,
    limitDate: string,
  ) => {
    const overrunDays = daysBetween(limitDate, entityDate);
    if (overrunDays <= 0) return;
    collisions.push({
      entityType,
      entityId,
      limitType,
      limitId,
      entityDate,
      limitDate,
      overrunDays,
      message:
        `${entityType} "${entityId}" ends ${entityDate}, ${overrunDays} day(s) after ` +
        `${limitType} "${limitId}" (${limitDate})`,
    });
  };

  /** Checks an end date against its task and milestone, and rolls it up to the milestone. */
  const applyEndDate = (
    entityType: ScheduleCollision["entityType"],
    entityId: string,
    endDate: string,
    task: SchedulerWaterfallTask,
  ) => {
    if (entityType !== "waterfall_task") {
      checkLimit(entityType, entityId, endDate, "waterfall_task", task.id, task.plannedEnd);
    }
    const milestone = lookup(milestoneById, task.milestoneId, "milestone", task.id);
    if (!milestone) return;
    checkLimit(entityType, entityId, endDate, "milestone", milestone.id, milestone.plannedDate);
    const latest = completion.get(milestone.id);
    // Validated YYYY-MM-DD strings sort chronologically.
    if (latest === undefined || endDate > latest) completion.set(milestone.id, endDate);
  };

  for (const task of waterfallTasks) applyEndDate("waterfall_task", task.id, task.plannedEnd, task);

  for (const sprint of sprints) {
    const task = lookup(taskById, sprint.waterfallTaskId, "waterfall task", sprint.id);
    if (task) applyEndDate("sprint", sprint.id, sprint.endDate, task);
  }

  const derivedWorkItems = workItems.map((item) => {
    const sprint = lookup(sprintById, item.sprintId, "sprint", item.id);
    const task = lookup(
      taskById,
      item.waterfallTaskId ?? sprint?.waterfallTaskId,
      "waterfall task",
      item.id,
    );
    const derivedStartDate = sprint?.startDate ?? task?.plannedStart ?? null;
    const derivedDueDate = sprint?.endDate ?? task?.plannedEnd ?? null;
    // Without a sprint the item inherits its task's dates, and the task is already checked.
    if (sprint && task) applyEndDate("work_item", item.id, sprint.endDate, task);
    return { ...item, derivedStartDate, derivedDueDate };
  });

  return {
    milestones: milestones.map((m) => ({
      ...m,
      derivedCompletionDate: completion.get(m.id) ?? null,
    })),
    workItems: derivedWorkItems,
    collisions,
  };
}

function assertRange(label: string, id: string, start: string, end: string): void {
  if (daysBetween(start, end) < 0) {
    throw new Error(`${label} "${id}" ends (${end}) before it starts (${start})`);
  }
}

function lookup<T>(
  map: ReadonlyMap<string, T>,
  id: string | null | undefined,
  label: string,
  referrer: string,
): T | undefined {
  if (id == null) return undefined;
  const found = map.get(id);
  if (!found) throw new Error(`"${referrer}" references unknown ${label} "${id}"`);
  return found;
}
