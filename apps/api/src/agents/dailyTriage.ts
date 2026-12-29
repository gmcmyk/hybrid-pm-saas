import { and, db, dependencies, eq, milestones, projectMembers, sprints, users, waterfallTasks, workItems } from "@hybrid-pm/db";
import { addDays, type DependencyEdge, toIsoDate, traceUpstreamImpact } from "@hybrid-pm/shared";
import { z } from "zod";
import { ServiceError } from "../errors.js";
import type { ProjectScope } from "../services/projectGovernance.js";
import { dataBlock, doneStatus, generateStructured, loadAgentContext } from "./runtime.js";

const MAX_PRIORITIES = 5;

const BriefingModelSchema = z.object({
  next_actions: z.array(z.object({
    work_item_code: z.string(),
    next_action: z.string().describe("One concrete sentence"),
  })),
  standup: z.object({ yesterday: z.string(), today: z.string(), blockers: z.string() }),
});

const INSTRUCTIONS = `You write a short daily briefing for one member of a software project. The system has already chosen and ordered today's priorities and found the blockers.

- For each priority, give one concrete next action, based on its title, description and status.
- Draft a standup update in the first person, one short sentence each for yesterday, today and blockers. Base "yesterday" only on recently_changed_items; if it is empty, say that no updates were recorded.
- Use only the facts given. Do not work out dates or add urgency that the data does not show.`;

export interface DailyBriefing {
  date: string;
  currentSprint: { code: string; name: string; endDate: string } | null;
  /** Most urgent first. */
  topPriorities: {
    workItemCode: string;
    type: string;
    title: string;
    status: string;
    dueDate: string | null;
    isOverdue: boolean;
    nextAction: string;
    /** For example "Blocks Paid Deliverable MS-2". */
    milestoneImpact: string[];
  }[];
  blockerAlerts: {
    workItemCode: string;
    blockedByCode: string;
    /** `stalled`: past its due date. `waiting`: not finished, but not late. */
    severity: "stalled" | "waiting";
    message: string;
  }[];
  standupSummary: { yesterday: string; today: string; blockers: string };
}

/**
 * Builds a member's briefing. Order, impact badges and blocker alerts come from the engine and
 * the database; the model only words the next actions and the standup draft. Callers must check
 * that the user may see this member's briefing.
 */
export async function generateMemberDailyBriefing(input: {
  projectId: string;
  projectMemberId: string;
  /** YYYY-MM-DD. Defaults to the current UTC date. */
  today?: string | undefined;
}): Promise<DailyBriefing> {
  const today = input.today ?? toIsoDate(new Date());
  const context = await loadAgentContext(input.projectId, "daily_assistant");
  const { scope } = context;

  const [member] = await db
    .select({ userId: users.id, status: projectMembers.status })
    .from(projectMembers)
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .where(
      and(
        eq(projectMembers.id, input.projectMemberId),
        eq(projectMembers.organizationId, scope.organizationId),
        eq(projectMembers.projectId, scope.projectId),
      ),
    );
  if (!member || member.status !== "active") {
    throw new ServiceError(404, "member_not_found", "No active member with this id in the project");
  }

  const plan = await loadPlan(scope);
  const done = doneStatus(context.project);
  const mine = plan.items.filter((i) => i.assigneeId === member.userId && i.type !== "epic" && i.type !== "function");
  const open = mine.filter((i) => i.status !== done);
  const sprint = open
    .flatMap((i) => plan.sprintById.get(i.sprintId ?? "") ?? [])
    .find((s) => s.startDate <= today && today <= s.endDate);

  const ranked = open
    .map((item) => {
      const impact = findImpact(item.id, plan);
      const isOverdue = item.derivedDueDate !== null && item.derivedDueDate < today;
      return { item, isOverdue, ...impact };
    })
    .sort(
      (a, b) =>
        Number(b.isOverdue) - Number(a.isOverdue) ||
        Number(b.blocksPaidMilestone) - Number(a.blocksPaidMilestone) ||
        Number(b.blocksCriticalPath) - Number(a.blocksCriticalPath) ||
        (a.item.derivedDueDate ?? "9999").localeCompare(b.item.derivedDueDate ?? "9999") ||
        (b.item.businessValue ?? 0) - (a.item.businessValue ?? 0) ||
        a.item.externalCode.localeCompare(b.item.externalCode),
    )
    .slice(0, MAX_PRIORITIES);
  const blockerAlerts = open.flatMap((item) => findBlockers(item, plan, done, today));

  const briefing = {
    date: today,
    currentSprint: sprint ? { code: sprint.externalCode, name: sprint.name, endDate: sprint.endDate } : null,
    blockerAlerts,
  };
  if (ranked.length === 0) {
    return {
      ...briefing,
      topPriorities: [],
      standupSummary: { yesterday: "No open work items.", today: "No work items are assigned to me.", blockers: "None." },
    };
  }

  const yesterday = addDays(today, -1);
  const { output } = await generateStructured(context, {
    schema: BriefingModelSchema,
    schemaName: "daily_briefing",
    instructions: INSTRUCTIONS,
    messages: [{
      role: "user",
      content: [
        dataBlock("today", { date: today, sprint: briefing.currentSprint }),
        dataBlock("priorities", ranked.map(({ item, isOverdue, badges }) => ({
          code: item.externalCode, type: item.type, title: item.title, description: item.description, status: item.status,
          due_date: item.derivedDueDate, is_overdue: isOverdue, milestone_impact: badges,
        }))),
        dataBlock("blockers", blockerAlerts.map((a) => a.message)),
        dataBlock("recently_changed_items", mine
          .filter((i) => toIsoDate(i.updatedAt) >= yesterday)
          .map((i) => ({ code: i.externalCode, title: i.title, status: i.status }))),
      ].join("\n\n"),
    }],
    check: ({ next_actions }) => {
      const answered = new Set(next_actions.map((a) => a.work_item_code));
      return ranked.flatMap(({ item }) => (answered.has(item.externalCode) ? [] : [`${item.externalCode} has no next action`]));
    },
  });

  const actions = new Map(output.next_actions.map((a) => [a.work_item_code, a.next_action]));
  return {
    ...briefing,
    topPriorities: ranked.map(({ item, isOverdue, badges }) => ({
      workItemCode: item.externalCode,
      type: item.type,
      title: item.title,
      status: item.status,
      dueDate: item.derivedDueDate,
      isOverdue,
      nextAction: actions.get(item.externalCode) ?? `Continue with "${item.title}".`,
      milestoneImpact: badges,
    })),
    standupSummary: output.standup,
  };
}

type Plan = Awaited<ReturnType<typeof loadPlan>>;

async function loadPlan({ organizationId, projectId }: ProjectScope) {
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
    items,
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
function findImpact(itemId: string, plan: Plan) {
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

/** Direct blockers that are unfinished, and indirect ones that are late. */
function findBlockers(
  item: Plan["items"][number],
  plan: Plan,
  done: string | undefined,
  today: string,
): DailyBriefing["blockerAlerts"] {
  const upstream = traceUpstreamImpact(item.id, plan.blockerEdges, []).impactedNodeIds;
  const direct = new Set(plan.blockerEdges.filter((e) => e.sourceId === item.id).map((e) => e.targetId));

  return upstream.flatMap((id) => {
    const blocker = describeBlocker(id, plan, done, today);
    if (!blocker) return [];
    const { code, dueDate } = blocker;
    const stalled = dueDate !== null && dueDate < today;
    if (!stalled && !direct.has(id)) return [];
    const relation = direct.has(id) ? "is blocked by" : "depends indirectly on";
    const state = stalled ? `which was due ${dueDate} and is not finished` : dueDate ? `due ${dueDate}` : "which has no due date";
    return [{
      workItemCode: item.externalCode,
      blockedByCode: code,
      severity: stalled ? ("stalled" as const) : ("waiting" as const),
      message: `${item.externalCode} ${relation} ${code}, ${state}`,
    }];
  });
}

/**
 * An unfinished blocker, or undefined. Tasks and milestones have no status of their own: they
 * count as unfinished until their end date, and after it while work items under them are open.
 */
function describeBlocker(id: string, plan: Plan, done: string | undefined, today: string) {
  const item = plan.itemById.get(id);
  if (item) return item.status === done ? undefined : { code: item.externalCode, dueDate: item.derivedDueDate };

  const task = plan.taskById.get(id);
  const milestone = plan.milestoneById.get(id);
  const node = task ?? milestone;
  if (!node) return undefined;
  const dueDate = task ? task.plannedEnd : milestone?.plannedDate ?? null;
  const hasOpenWork = plan.items.some((i) => {
    if (i.status === done) return false;
    const taskId = plan.taskIdOf(i);
    return task ? taskId === id : plan.taskById.get(taskId ?? "")?.milestoneId === id;
  });
  return hasOpenWork || (dueDate !== null && dueDate >= today) ? { code: node.externalCode, dueDate } : undefined;
}
