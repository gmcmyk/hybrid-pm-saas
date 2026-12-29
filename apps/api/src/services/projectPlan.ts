import { and, db, dependencies, eq, milestones, sprints, waterfallTasks, workItems } from "@hybrid-pm/db";
import { type DependencyEdge, traceUpstreamImpact } from "@hybrid-pm/shared";
import type { ProjectScope } from "./projectGovernance.js";

export type ProjectPlan = Awaited<ReturnType<typeof loadProjectPlan>>;

/** Everything scheduled in a project, with the links that carry impact between its parts. */
export async function loadProjectPlan({ organizationId, projectId }: ProjectScope) {
  const inProject = (
    table: typeof milestones | typeof waterfallTasks | typeof sprints | typeof workItems | typeof dependencies,
  ) => and(eq(table.organizationId, organizationId), eq(table.projectId, projectId));
  const [milestoneRows, taskRows, sprintRows, items, dependencyRows] = await Promise.all([
    db.select().from(milestones).where(inProject(milestones)),
    db.select().from(waterfallTasks).where(inProject(waterfallTasks)),
    db.select().from(sprints).where(inProject(sprints)),
    db.select().from(workItems).where(inProject(workItems)),
    db.select().from(dependencies).where(inProject(dependencies)),
  ]);
  const sprintById = new Map(sprintRows.map((s) => [s.id, s]));
  const taskIdOf = (item: (typeof items)[number]) =>
    item.waterfallTaskId ?? sprintById.get(item.sprintId ?? "")?.waterfallTaskId ?? null;

  // Links stored as foreign keys also carry impact: work delivers its parent, task and milestone.
  const delivers = (sourceId: string, targetId: string | null): DependencyEdge[] =>
    targetId === null ? [] : [{ sourceId, targetId, relationType: "delivers_for" }];
  const impactEdges: DependencyEdge[] = [
    ...dependencyRows,
    ...items.flatMap((i) => [...delivers(i.id, taskIdOf(i)), ...delivers(i.id, i.parentId)]),
    ...taskRows.flatMap((t) => [...delivers(t.id, t.milestoneId), ...delivers(t.id, t.parentTaskId)]),
  ];
  return {
    milestones: milestoneRows,
    tasks: taskRows,
    sprints: sprintRows,
    items,
    dependencies: dependencyRows,
    sprintById,
    impactEdges,
    /** Reversed, so that tracing from an item finds what it is waiting for. */
    blockerEdges: dependencyRows
      .filter((d) => d.relationType === "blocks")
      .map((d): DependencyEdge => ({ sourceId: d.targetId, targetId: d.sourceId, relationType: "blocks" })),
    milestoneById: new Map(milestoneRows.map((m) => [m.id, m])),
    taskById: new Map(taskRows.map((t) => [t.id, t])),
    itemById: new Map(items.map((i) => [i.id, i])),
    taskIdOf,
  };
}

/** What slips if this item slips, as badges with paid milestones first. */
export function findImpact(itemId: string, plan: ProjectPlan) {
  const impact = traceUpstreamImpact(
    itemId,
    plan.impactEdges,
    plan.milestones.map((m) => ({ id: m.id, isPaidDeliverable: m.isPaidDeliverable })),
  );
  const paid = impact.threatenedPaidMilestones.flatMap((m) => plan.milestoneById.get(m.milestoneId)?.externalCode ?? []);
  // Nearest first. One critical task is enough to show that the path is affected.
  const critical = impact.impactedNodeIds.map((id) => plan.taskById.get(id)).find((t) => t?.isCriticalPath);
  return {
    blocksPaidMilestone: paid.length > 0,
    blocksCriticalPath: critical !== undefined,
    badges: [
      ...paid.map((code) => `Blocks Paid Deliverable ${code}`),
      ...(critical ? [`Blocks Critical Path ${critical.externalCode}`] : []),
    ],
  };
}
