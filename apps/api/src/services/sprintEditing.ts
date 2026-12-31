import { and, db, eq, projects, releaseTrains, sprints, type Transaction } from "@hybrid-pm/db";
import { isIsoDate, scheduleSprints, type ScheduleWarning } from "@hybrid-pm/shared";
import { z } from "zod";
import { ServiceError } from "../errors.js";
import type { ProjectScope } from "./projectGovernance.js";
import { recalculateProjectSchedule } from "./projectSchedule.js";

export const SprintChangesSchema = z.strictObject({
  name: z.string().trim().min(1).max(200).optional(),
  capacity_points: z.number().nonnegative().max(999_999.99).nullable().optional(),
  release_train_code: z.string().trim().min(1).nullable().optional().describe("The train most of the sprint works for"),
});
export const FirstStartSchema = z.string().refine(isIsoDate, "Expected a real date in YYYY-MM-DD format");

const inProject = (table: typeof sprints | typeof releaseTrains, scope: ProjectScope) =>
  and(eq(table.organizationId, scope.organizationId), eq(table.projectId, scope.projectId));

/** Locks the project and reads its sprints in running order, which is the order of their codes. */
async function lockSprints(tx: Transaction, scope: ProjectScope) {
  const [project] = await tx
    .select().from(projects)
    .where(and(eq(projects.id, scope.projectId), eq(projects.organizationId, scope.organizationId)))
    .for("update");
  if (!project) throw new ServiceError(404, "project_not_found", "Project not found");
  const rows = await tx.select().from(sprints).where(inProject(sprints, scope));
  rows.sort((a, b) => a.externalCode.localeCompare(b.externalCode, undefined, { numeric: true }));
  return { cadenceDays: project.sprintCadenceDays, rows };
}

/** Changes a sprint or, without a code, adds one after the last. Callers must authorize the user first. */
export function saveSprint(
  scope: ProjectScope, code: string | undefined, changes: z.infer<typeof SprintChangesSchema>, today: string,
): Promise<string> {
  return db.transaction(async (tx) => {
    const { cadenceDays, rows } = await lockSprints(tx, scope);
    const wanted = changes.release_train_code;
    let releaseTrainId: string | null = null;
    if (wanted) {
      const train = (await tx.select().from(releaseTrains).where(inProject(releaseTrains, scope))).find((t) => t.externalCode === wanted);
      if (!train) throw new ServiceError(400, "unknown_code", `This project has no release train ${wanted}`);
      releaseTrainId = train.id;
    }
    const values = {
      ...(changes.name !== undefined && { name: changes.name }),
      ...(changes.capacity_points !== undefined && { capacityPoints: changes.capacity_points }),
      ...(wanted !== undefined && { releaseTrainId }),
    };
    if (code !== undefined) {
      const sprint = rows.find((s) => s.externalCode === code);
      if (!sprint) throw new ServiceError(400, "unknown_code", `This project has no sprint ${code}`);
      if (Object.keys(values).length === 0) throw new ServiceError(400, "nothing_to_change", "Give at least one field to change");
      await tx.update(sprints).set(values).where(and(eq(sprints.id, sprint.id), inProject(sprints, scope)));
      return code;
    }
    const number = Math.max(0, ...rows.map((s) => Number(/^SPR-(\d+)$/.exec(s.externalCode)?.[1] ?? 0))) + 1;
    const externalCode = `SPR-${number}`;
    const lastEnd = rows.map((s) => s.endDate).sort().at(-1);
    const range = scheduleSprints([{ id: externalCode, earliestStart: lastEnd ? null : today }], cadenceDays, new Map(lastEnd ? [[null, lastEnd]] : [])).get(externalCode)!;
    await tx.insert(sprints).values({ name: `Sprint ${number}`, ...values, organizationId: scope.organizationId, projectId: scope.projectId, externalCode, startDate: range.start, endDate: range.end });
    return externalCode;
  });
}

/**
 * Runs every sprint one after another, as one team would, from `firstStart` or the earliest start
 * they have now. Work item dates follow. Callers must authorize the user first.
 */
export function runSprintsInSequence(scope: ProjectScope, firstStart?: string): Promise<{
  sprints: { code: string; startDate: string; endDate: string }[]; scheduleWarnings: ScheduleWarning[];
}> {
  return db.transaction(async (tx) => {
    const { cadenceDays, rows } = await lockSprints(tx, scope);
    const start = firstStart ?? rows.map((s) => s.startDate).sort()[0];
    if (!start) throw new ServiceError(409, "no_sprints", "This project has no sprints yet");
    const ranges = scheduleSprints(rows.map((s) => ({ id: s.id, earliestStart: start })), cadenceDays);
    const planned = rows.map((s) => ({ id: s.id, code: s.externalCode, ...ranges.get(s.id)! }));
    for (const s of planned) {
      await tx.update(sprints).set({ startDate: s.start, endDate: s.end }).where(and(eq(sprints.id, s.id), inProject(sprints, scope)));
    }
    const { warnings } = await recalculateProjectSchedule(tx, scope);
    return { sprints: planned.map(({ code, start: startDate, end: endDate }) => ({ code, startDate, endDate })), scheduleWarnings: warnings };
  });
}
