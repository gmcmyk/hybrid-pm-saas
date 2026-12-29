import { dependencies, db, and, eq, milestones, releaseTrains, sprints, waterfallTasks, workItems } from "@hybrid-pm/db";
import {
  calculateWsjf,
  type DependencyEdge,
  deriveDatesFromWaterfall,
  detectDependencyCycles,
  type ScheduleCollision,
  scheduleSprints,
} from "@hybrid-pm/shared";
import { z } from "zod";
import { ServiceError } from "../errors.js";
import type { ProjectScope } from "../services/projectGovernance.js";
import { dataBlock, doneStatus, generateStructured, loadAgentContext } from "./runtime.js";

const score = z.number().describe("Relative score from 1 to 10");

const PlannerModelSchema = z.object({
  summary: z.string().describe("Two or three sentences explaining the grouping and priorities"),
  release_trains: z.array(z.object({
    release_train_code: z.string(),
    name: z.string(),
    customer_value_objective: z.string(),
    milestone_code: z.string(),
    business_value: score,
    time_criticality: score,
    risk_reduction: score,
    job_size: score,
  })),
  sprints: z.array(z.object({
    sprint_code: z.string(),
    name: z.string(),
    release_train_code: z.string(),
    waterfall_task_code: z.string(),
  })).describe("In the order they run"),
  assignments: z.array(z.object({
    work_item_code: z.string(),
    release_train_code: z.string(),
    sprint_code: z.string().nullable(),
  })),
});
type PlannerOutput = z.infer<typeof PlannerModelSchema>;

const INSTRUCTIONS = `You are a SAFe release planner. Propose Agile Release Trains and a sprint plan for a project's open backlog.

- Group work into trains by the customer value it delivers together. Give each train a customer value objective and the milestone it serves.
- Score each train from 1 to 10 for business value, time criticality, risk reduction and job size. The system calculates WSJF (Weighted Shortest Job First) from these scores and ranks the trains.
- Give every sprint the train it belongs to and the waterfall task it supports. List a train's sprints in the order they run.
- Assign each open work item to at most one sprint. Epics may span sprints: give them a train and a null sprint. Put items after the items that block them, and keep a sprint's story points within its capacity.
- Reuse existing trains and sprints by their code where they fit. New trains continue the ART-1 numbering and new sprints the SPR-1 numbering.
- Do not state or work out calendar dates. The system calculates them and checks them against the milestones.`;

export interface ReleaseTrainProposal {
  summary: string;
  /** Highest WSJF first. */
  releaseTrains: {
    code: string;
    name: string;
    customerValueObjective: string;
    milestoneCode: string;
    wsjfScore: number;
    wsjfInputs: { businessValue: number; timeCriticality: number; riskReduction: number; jobSize: number };
    isNew: boolean;
  }[];
  sprints: {
    code: string;
    name: string;
    releaseTrainCode: string;
    waterfallTaskCode: string;
    milestoneCode: string;
    startDate: string;
    endDate: string;
    isNew: boolean;
  }[];
  assignments: {
    workItemCode: string;
    releaseTrainCode: string;
    sprintCode: string | null;
    derivedStartDate: string | null;
    derivedDueDate: string | null;
  }[];
  unassignedWorkItemCodes: string[];
  milestones: { code: string; plannedDate: string; derivedCompletionDate: string | null; isPaidDeliverable: boolean }[];
  /** Everything that would overrun its waterfall task or milestone. Ids are project codes. */
  scheduleWarnings: ScheduleCollision[];
  /** Items planned to start before something that blocks them. */
  sequenceWarnings: string[];
  /** A circular dependency among existing items, or among the proposed trains, as a path of codes. */
  dependencyCycle: string[] | null;
  releaseTrainCycle: string[] | null;
}

/**
 * Proposes release trains and sprints without saving anything. Dates, WSJF and warnings come from
 * the engine. Callers must authorize the user first.
 */
export async function proposeReleaseTrainsAndSprints({ projectId }: { projectId: string }): Promise<ReleaseTrainProposal> {
  const context = await loadAgentContext(projectId, "planning_auditor");
  const plan = await loadPlan(context.scope);
  const done = doneStatus(context.project);
  const openItems = plan.items.filter((i) => i.status !== done);
  if (plan.tasks.length === 0 || openItems.length === 0) {
    throw new ServiceError(409, "nothing_to_plan", "The project needs waterfall tasks and open work items first");
  }

  const { output, problems } = await generateStructured(context, {
    schema: PlannerModelSchema,
    schemaName: "release_train_proposal",
    instructions: INSTRUCTIONS,
    messages: [{
      role: "user",
      content: [
        dataBlock("milestones", plan.milestones.map((m) => ({
          code: m.externalCode, name: m.name, planned_date: m.plannedDate, is_paid_deliverable: m.isPaidDeliverable,
        }))),
        dataBlock("waterfall_tasks", plan.tasks.map((t) => ({
          code: t.externalCode, name: t.name, milestone: plan.codeOf(t.milestoneId), planned_start: t.plannedStart,
          planned_end: t.plannedEnd, is_critical_path: t.isCriticalPath,
        }))),
        dataBlock("existing_release_trains", plan.trains.map((t) => ({
          code: t.externalCode, name: t.name, objective: t.customerValueObjective, milestone: plan.codeOf(t.targetMilestoneId),
        }))),
        dataBlock("existing_sprints", plan.sprints.map((s) => ({
          code: s.externalCode, name: s.name, release_train: plan.codeOf(s.releaseTrainId),
          waterfall_task: plan.codeOf(s.waterfallTaskId), capacity_points: s.capacityPoints,
        }))),
        dataBlock("open_work_items", openItems.map((i) => ({
          code: i.externalCode, type: i.type, title: i.title, description: i.description, parent: plan.codeOf(i.parentId),
          waterfall_task: plan.codeOf(i.waterfallTaskId), release_train: plan.codeOf(i.releaseTrainId),
          sprint: plan.codeOf(i.sprintId), business_value: i.businessValue, story_points: i.storyPoints,
        }))),
        dataBlock("blocks", plan.edges.map((e) => ({ blocker: e.sourceId, blocked: e.targetId }))),
      ].join("\n\n"),
    }],
    check: (candidate) => findProposalProblems(candidate, plan, new Set(openItems.map((i) => i.externalCode))),
  });
  if (problems.length > 0) {
    throw new ServiceError(502, "ai_invalid_proposal", `The AI proposal was not usable: ${problems.slice(0, 5).join("; ")}`);
  }
  return evaluateProposal(output, plan, context.project.sprintCadenceDays, openItems.map((i) => i.externalCode));
}

type Plan = Awaited<ReturnType<typeof loadPlan>>;

async function loadPlan({ organizationId, projectId }: ProjectScope) {
  const inProject = (
    table: typeof milestones | typeof waterfallTasks | typeof releaseTrains | typeof sprints | typeof workItems | typeof dependencies,
  ) => and(eq(table.organizationId, organizationId), eq(table.projectId, projectId));
  const [milestoneRows, taskRows, trainRows, sprintRows, itemRows, dependencyRows] = await Promise.all([
    db.select().from(milestones).where(inProject(milestones)),
    db.select().from(waterfallTasks).where(inProject(waterfallTasks)),
    db.select().from(releaseTrains).where(inProject(releaseTrains)),
    db.select().from(sprints).where(inProject(sprints)).orderBy(sprints.startDate),
    db.select().from(workItems).where(inProject(workItems)),
    db.select().from(dependencies).where(inProject(dependencies)),
  ]);
  const codes = new Map(
    [...milestoneRows, ...taskRows, ...trainRows, ...sprintRows, ...itemRows].map((r) => [r.id, r.externalCode]),
  );
  const codeOf = (id: string | null): string | null => (id === null ? null : codes.get(id) ?? null);
  /** Blocking links between codes. */
  const edges: DependencyEdge[] = dependencyRows
    .filter((d) => d.relationType === "blocks")
    .map((d) => ({ sourceId: codeOf(d.sourceId) ?? d.sourceId, targetId: codeOf(d.targetId) ?? d.targetId, relationType: "blocks" }));
  return { milestones: milestoneRows, tasks: taskRows, trains: trainRows, sprints: sprintRows, items: itemRows, edges, codeOf };
}

function findProposalProblems(output: PlannerOutput, plan: Plan, openCodes: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  const codeSet = (rows: { externalCode: string }[]) => new Set(rows.map((r) => r.externalCode));
  const unique = (label: string, codes: string[]) => {
    const seen = new Set<string>();
    for (const code of codes) {
      if (!code.trim()) problems.push(`A ${label} has no code`);
      if (seen.has(code)) problems.push(`${label} ${code} is listed more than once`);
      seen.add(code);
    }
    return seen;
  };
  const milestoneCodes = codeSet(plan.milestones);
  const taskCodes = codeSet(plan.tasks);
  const trainCodes = unique("release train", output.release_trains.map((t) => t.release_train_code));
  unique("sprint", output.sprints.map((s) => s.sprint_code));
  unique("work item", output.assignments.map((a) => a.work_item_code));
  const trainBySprint = new Map(output.sprints.map((s) => [s.sprint_code, s.release_train_code]));

  if (output.release_trains.length === 0) problems.push("Propose at least one release train");
  for (const t of output.release_trains) {
    if (!milestoneCodes.has(t.milestone_code)) problems.push(`Unknown milestone ${t.milestone_code}`);
    const scores = [t.business_value, t.time_criticality, t.risk_reduction, t.job_size];
    if (scores.some((s) => s < 1 || s > 10)) problems.push(`Scores of ${t.release_train_code} must be from 1 to 10`);
  }
  for (const s of output.sprints) {
    if (!trainCodes.has(s.release_train_code)) problems.push(`Sprint ${s.sprint_code} names unknown train ${s.release_train_code}`);
    if (!taskCodes.has(s.waterfall_task_code)) problems.push(`Sprint ${s.sprint_code} names unknown waterfall task ${s.waterfall_task_code}`);
  }
  for (const a of output.assignments) {
    if (!openCodes.has(a.work_item_code)) problems.push(`${a.work_item_code} is not an open work item`);
    if (!trainCodes.has(a.release_train_code)) problems.push(`${a.work_item_code} names unknown train ${a.release_train_code}`);
    if (a.sprint_code === null) continue;
    if (!trainBySprint.has(a.sprint_code)) problems.push(`${a.work_item_code} names sprint ${a.sprint_code}, which is not listed`);
    else if (trainBySprint.get(a.sprint_code) !== a.release_train_code) {
      problems.push(`${a.work_item_code} and its sprint ${a.sprint_code} are in different trains`);
    }
  }
  return problems;
}

/** Runs a valid proposal through the engine, in memory, using project codes as ids. */
function evaluateProposal(output: PlannerOutput, plan: Plan, cadenceDays: number, openCodes: string[]): ReleaseTrainProposal {
  const taskByCode = new Map(plan.tasks.map((t) => [t.externalCode, t]));
  const existingSprints = new Map(plan.sprints.map((s) => [s.externalCode, s]));
  const existingTrains = new Set(plan.trains.map((t) => t.externalCode));
  const proposedSprints = new Map(output.sprints.map((s) => [s.sprint_code, s]));

  // Existing sprints keep their dates. New ones follow the last existing sprint of their train.
  const lastEnd = new Map<string | null, string>();
  for (const s of plan.sprints) {
    const train = proposedSprints.get(s.externalCode)?.release_train_code ?? plan.codeOf(s.releaseTrainId);
    const latest = lastEnd.get(train);
    if (!latest || s.endDate > latest) lastEnd.set(train, s.endDate);
  }
  const newRanges = scheduleSprints(
    output.sprints
      .filter((s) => !existingSprints.has(s.sprint_code))
      .map((s) => ({
        id: s.sprint_code,
        releaseTrainId: s.release_train_code,
        earliestStart: taskByCode.get(s.waterfall_task_code)?.plannedStart ?? null,
      })),
    cadenceDays,
    lastEnd,
  );
  const sprintPlan = output.sprints.map((s) => {
    const existing = existingSprints.get(s.sprint_code);
    const range = existing ? { start: existing.startDate, end: existing.endDate } : newRanges.get(s.sprint_code);
    if (!range) throw new Error(`Sprint ${s.sprint_code} has no dates`); // Its waterfall task always has a start.
    return {
      code: s.sprint_code,
      name: s.name,
      releaseTrainCode: s.release_train_code,
      waterfallTaskCode: s.waterfall_task_code,
      milestoneCode: plan.codeOf(taskByCode.get(s.waterfall_task_code)?.milestoneId ?? null) ?? "",
      startDate: range.start,
      endDate: range.end,
      isNew: !existing,
    };
  });

  // The whole project is checked, with the proposal laid over what exists.
  const assignmentByItem = new Map(output.assignments.map((a) => [a.work_item_code, a]));
  const sprintOf = (item: Plan["items"][number]) => {
    const assignment = assignmentByItem.get(item.externalCode);
    return assignment ? assignment.sprint_code : plan.codeOf(item.sprintId);
  };
  const derived = deriveDatesFromWaterfall(
    plan.milestones.map((m) => ({ id: m.externalCode, plannedDate: m.plannedDate, isPaidDeliverable: m.isPaidDeliverable })),
    plan.tasks.map((t) => ({
      id: t.externalCode, milestoneId: plan.codeOf(t.milestoneId), plannedStart: t.plannedStart, plannedEnd: t.plannedEnd,
    })),
    [
      ...sprintPlan.map((s) => ({ id: s.code, waterfallTaskId: s.waterfallTaskCode, startDate: s.startDate, endDate: s.endDate })),
      ...plan.sprints
        .filter((s) => !proposedSprints.has(s.externalCode))
        .map((s) => ({
          id: s.externalCode, waterfallTaskId: plan.codeOf(s.waterfallTaskId), startDate: s.startDate, endDate: s.endDate,
        })),
    ],
    plan.items.map((i) => ({ id: i.externalCode, sprintId: sprintOf(i), waterfallTaskId: plan.codeOf(i.waterfallTaskId) })),
  );
  const datesByItem = new Map(derived.workItems.map((w) => [w.id, w]));

  const cyclePath = (edges: DependencyEdge[]) => {
    const { hasCycle, cyclePath: path } = detectDependencyCycles(edges);
    return hasCycle ? path : null;
  };
  const trainOf = (code: string) => assignmentByItem.get(code)?.release_train_code;
  const trainEdges = plan.edges.flatMap(({ sourceId, targetId }) => {
    const [source, target] = [trainOf(sourceId), trainOf(targetId)];
    return source && target && source !== target
      ? [{ sourceId: source, targetId: target, relationType: "blocks" as const }]
      : [];
  });
  const sequenceWarnings = plan.edges.flatMap(({ sourceId, targetId }) => {
    const [blocker, blocked] = [datesByItem.get(sourceId), datesByItem.get(targetId)];
    if (!blocker?.derivedStartDate || !blocked?.derivedStartDate || !assignmentByItem.has(targetId)) return [];
    return blocked.derivedStartDate < blocker.derivedStartDate
      ? [`${targetId} starts ${blocked.derivedStartDate}, before ${sourceId}, which blocks it (${blocker.derivedStartDate})`]
      : [];
  });

  return {
    summary: output.summary,
    releaseTrains: output.release_trains
      .map((t) => {
        const wsjfInputs = {
          businessValue: t.business_value, timeCriticality: t.time_criticality, riskReduction: t.risk_reduction, jobSize: t.job_size,
        };
        return {
          code: t.release_train_code,
          name: t.name,
          customerValueObjective: t.customer_value_objective,
          milestoneCode: t.milestone_code,
          wsjfScore: calculateWsjf(wsjfInputs),
          wsjfInputs,
          isNew: !existingTrains.has(t.release_train_code),
        };
      })
      .sort((a, b) => b.wsjfScore - a.wsjfScore),
    sprints: sprintPlan,
    assignments: output.assignments.map((a) => ({
      workItemCode: a.work_item_code,
      releaseTrainCode: a.release_train_code,
      sprintCode: a.sprint_code,
      derivedStartDate: datesByItem.get(a.work_item_code)?.derivedStartDate ?? null,
      derivedDueDate: datesByItem.get(a.work_item_code)?.derivedDueDate ?? null,
    })),
    unassignedWorkItemCodes: openCodes.filter((code) => !assignmentByItem.has(code)),
    milestones: derived.milestones.map(({ id, ...m }) => ({ code: id, ...m })),
    scheduleWarnings: derived.collisions,
    sequenceWarnings,
    dependencyCycle: cyclePath(plan.edges),
    releaseTrainCycle: cyclePath(trainEdges),
  };
}
