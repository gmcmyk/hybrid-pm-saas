/** Pure functions that turn a plan without dates into dates. No I/O and no LLM calls. */
import { addDays, daysBetween } from "./dates.js";
import type { DependencyEdge } from "./dependencyGraph.js";
import { calculateCriticalPath, type CpmTask } from "./scheduler.js";

export interface PlannedRange {
  start: string;
  end: string;
}

export interface UndatedTask extends CpmTask {
  /** The task cannot start before this date. */
  earliestStart?: string | null;
}

/**
 * Schedules each task as early as its dependencies, parent and `earliestStart` allow. Durations
 * are inclusive calendar days; a zero-day task starts and ends on the same day. Returns an empty
 * map when no date is known at all. Throws DependencyCycleError on circular input.
 */
export function scheduleTasks(
  tasks: readonly UndatedTask[],
  dependencies: readonly DependencyEdge[],
  projectStart?: string | null,
): Map<string, PlannedRange> {
  const known = tasks.flatMap((t) => (t.earliestStart ? [t.earliestStart] : []));
  if (projectStart) known.push(projectStart);
  const origin = known.sort()[0];

  // A start constraint is a blocker that lasts from the origin until the earliest start.
  const constraints: CpmTask[] = [];
  const constraintEdges: DependencyEdge[] = [];
  for (const { id, earliestStart } of tasks) {
    if (!origin || !earliestStart) continue;
    const constraintId = `earliest-start:${id}`;
    constraints.push({ id: constraintId, durationDays: daysBetween(origin, earliestStart) });
    constraintEdges.push({ sourceId: constraintId, targetId: id, relationType: "blocks" });
  }
  // Tasks without a constraint of their own cannot start before the project does. Parents are
  // skipped, because an edge to a parent would also hold back children that have a constraint.
  const parents = new Set(tasks.map((t) => t.parentTaskId));
  const projectOffset = origin && projectStart ? daysBetween(origin, projectStart) : 0;
  if (projectOffset > 0) {
    constraints.push({ id: "project-start", durationDays: projectOffset });
    for (const t of tasks) {
      if (!t.earliestStart && !parents.has(t.id)) constraintEdges.push({ sourceId: "project-start", targetId: t.id, relationType: "blocks" });
    }
  }

  const cpm = calculateCriticalPath([...tasks, ...constraints], [...dependencies, ...constraintEdges]);
  if (!origin) return new Map();
  return new Map(
    cpm.tasks.slice(0, tasks.length).map((t) => [
      t.id,
      { start: addDays(origin, t.earlyStart), end: addDays(origin, Math.max(t.earlyStart, t.earlyFinish - 1)) },
    ]),
  );
}

export interface UndatedSprint {
  id: string;
  /** Sprints of one train run one after another, in input order. */
  releaseTrainId?: string | null;
  /** The sprint cannot start before this date. */
  earliestStart?: string | null;
}

/**
 * Gives each sprint `cadenceDays` calendar days, starting the day after the train's previous
 * sprint or on `earliestStart`, whichever is later. A sprint with neither gets no dates.
 */
export function scheduleSprints(
  sprints: readonly UndatedSprint[],
  cadenceDays: number,
  /** Latest end date already taken, by release train id (null for sprints without a train). */
  lastEndByTrain: ReadonlyMap<string | null, string> = new Map(),
): Map<string, PlannedRange> {
  const lastEnd = new Map(lastEndByTrain);
  const ranges = new Map<string, PlannedRange>();
  for (const { id, releaseTrainId = null, earliestStart } of sprints) {
    const previousEnd = lastEnd.get(releaseTrainId);
    const start = [previousEnd && addDays(previousEnd, 1), earliestStart].filter((d) => !!d).sort().at(-1);
    if (!start) continue;
    const end = addDays(start, cadenceDays - 1);
    ranges.set(id, { start, end });
    lastEnd.set(releaseTrainId, end);
  }
  return ranges;
}

export interface WsjfInputs {
  businessValue: number;
  timeCriticality: number;
  riskReduction: number;
  jobSize: number;
}

/** Weighted Shortest Job First: cost of delay divided by job size, to two decimals. */
export function calculateWsjf({ businessValue, timeCriticality, riskReduction, jobSize }: WsjfInputs): number {
  if (!(jobSize > 0)) throw new Error(`jobSize must be positive, got ${jobSize}`);
  return Math.round(((businessValue + timeCriticality + riskReduction) / jobSize) * 100) / 100;
}
