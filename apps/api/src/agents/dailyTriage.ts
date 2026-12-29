import { and, db, eq, projectMembers, users } from "@hybrid-pm/db";
import { addDays, type DailyBriefing, toIsoDate, traceUpstreamImpact } from "@hybrid-pm/shared";
import { z } from "zod";
import { ServiceError } from "../errors.js";
import { findImpact, loadProjectPlan, type ProjectPlan } from "../services/projectPlan.js";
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

  const plan = await loadProjectPlan(scope);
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
      aiGenerated: false,
      topPriorities: [],
      standupSummary: { yesterday: "No open work items.", today: "No work items are assigned to me.", blockers: "None." },
    };
  }

  const yesterday = addDays(today, -1);
  const recentlyChanged = mine.filter((i) => toIsoDate(i.updatedAt) >= yesterday);
  const answer = await generateStructured(context, {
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
        dataBlock("recently_changed_items", recentlyChanged.map((i) => ({
          code: i.externalCode, title: i.title, status: i.status,
        }))),
      ].join("\n\n"),
    }],
    check: ({ next_actions }) => {
      const answered = new Set(next_actions.map((a) => a.work_item_code));
      return ranked.flatMap(({ item }) => (answered.has(item.externalCode) ? [] : [`${item.externalCode} has no next action`]));
    },
  }).catch((error: unknown) => {
    // Everything except the wording is already known, so an unavailable model is not a dead end.
    if (error instanceof ServiceError && error.code === "ai_failed") return null;
    throw error;
  });

  const actions = new Map(answer?.output.next_actions.map((a) => [a.work_item_code, a.next_action]));
  const listCodes = (codes: string[]) => [...new Set(codes)].join(", ");
  return {
    ...briefing,
    aiGenerated: answer !== null,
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
    standupSummary: answer?.output.standup ?? {
      yesterday: recentlyChanged.length > 0 ? `Worked on ${listCodes(recentlyChanged.map((i) => i.externalCode))}.` : "No updates were recorded.",
      today: `Working on ${listCodes(ranked.map((r) => r.item.externalCode))}.`,
      blockers: blockerAlerts.length > 0 ? `Waiting for ${listCodes(blockerAlerts.map((a) => a.blockedByCode))}.` : "None.",
    },
  };
}

/** Direct blockers that are unfinished, and indirect ones that are late. */
function findBlockers(
  item: ProjectPlan["items"][number],
  plan: ProjectPlan,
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
function describeBlocker(id: string, plan: ProjectPlan, done: string | undefined, today: string) {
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
