/** Picks what to work on first. Pure: dates are only compared, never calculated. */
import type { Workspace } from "@hybrid-pm/shared";

export interface Priority {
  item: Workspace["workItems"][number];
  isOverdue: boolean;
  blocksPaidMilestone: boolean;
}

/**
 * The same order as the daily briefing: overdue, then paid milestones, then the critical path,
 * then due date and value. Planners with nothing assigned see the project's most urgent work.
 */
export function topPriorities(workspace: Workspace, today: string, limit = 3): { scope: "mine" | "project"; priorities: Priority[] } {
  const { me, workItems, project } = workspace;
  const done = project.workflow.columns.at(-1)?.key;
  const open = workItems.filter((w) => w.type !== "epic" && w.type !== "function" && w.status !== done);
  const mine = open.filter((w) => w.assigneeMemberId === me.memberId);
  const plans = me.isProjectAdmin || me.permissions.includes("plan:edit") || me.permissions.includes("backlog:edit");
  const scope = mine.length === 0 && plans ? "project" : "mine";
  const blocks = (item: Priority["item"], what: string) => item.milestoneImpact.some((badge) => badge.startsWith(what));

  const priorities = (scope === "mine" ? mine : open)
    .map((item) => ({
      item,
      isOverdue: item.derivedDueDate !== null && item.derivedDueDate < today,
      blocksPaidMilestone: blocks(item, "Blocks Paid"),
      blocksCriticalPath: blocks(item, "Blocks Critical"),
    }))
    .sort(
      (a, b) =>
        Number(b.isOverdue) - Number(a.isOverdue) ||
        Number(b.blocksPaidMilestone) - Number(a.blocksPaidMilestone) ||
        Number(b.blocksCriticalPath) - Number(a.blocksCriticalPath) ||
        (a.item.derivedDueDate ?? "9999").localeCompare(b.item.derivedDueDate ?? "9999") ||
        (b.item.businessValue ?? 0) - (a.item.businessValue ?? 0) ||
        a.item.code.localeCompare(b.item.code),
    )
    .slice(0, limit)
    .map(({ blocksCriticalPath: _, ...priority }) => priority);
  return { scope, priorities };
}
