/** Picks what to work on first. Pure: dates are only compared, never calculated. */
import type { CurrentUser, ProjectMembership, Workspace } from "@hybrid-pm/shared";

export interface Priority {
  workspace: Workspace;
  item: Workspace["workItems"][number];
  isOverdue: boolean;
  blocksPaidMilestone: boolean;
  blocksCriticalPath: boolean;
}

/** The same order as the daily briefing: overdue, paid milestones, critical path, due date, value. */
const byUrgency = (a: Priority, b: Priority) =>
  Number(b.isOverdue) - Number(a.isOverdue) ||
  Number(b.blocksPaidMilestone) - Number(a.blocksPaidMilestone) ||
  Number(b.blocksCriticalPath) - Number(a.blocksCriticalPath) ||
  (a.item.derivedDueDate ?? "9999").localeCompare(b.item.derivedDueDate ?? "9999") ||
  (b.item.businessValue ?? 0) - (a.item.businessValue ?? 0) ||
  a.item.code.localeCompare(b.item.code);

const NOTHING: ReadonlySet<string> = new Set();

/** Open work, most urgent first. `keep` holds ids that stay in the list although they are finished. */
export function openWork(workspace: Workspace, today: string, keep = NOTHING): Priority[] {
  const done = workspace.project.workflow.columns.at(-1)?.key;
  const blocks = (item: Priority["item"], what: string) => item.milestoneImpact.some((badge) => badge.startsWith(what));
  return workspace.workItems
    .filter((w) => w.type !== "epic" && w.type !== "function" && (w.status !== done || keep.has(w.id)))
    .map((item) => ({
      workspace,
      item,
      isOverdue: item.derivedDueDate !== null && item.derivedDueDate < today,
      blocksPaidMilestone: blocks(item, "Blocks Paid"),
      blocksCriticalPath: blocks(item, "Blocks Critical"),
    }))
    .sort(byUrgency);
}

const canPlan = ({ me }: Workspace) => me.isProjectAdmin || me.permissions.includes("plan:edit") || me.permissions.includes("backlog:edit");

export interface MyTasks {
  /** Mine, and overdue or already started. */
  today: Priority[];
  /** Mine, but not started yet or without dates. */
  later: Priority[];
  /** For planners with nothing of their own: the most urgent work in projects they plan. */
  watching: Priority[];
}

export function myTasks(workspaces: readonly Workspace[], today: string, keep = NOTHING): MyTasks {
  const open = workspaces.flatMap((w) => openWork(w, today, keep));
  const mine = open.filter((p) => p.item.assigneeMemberId === p.workspace.me.memberId).sort(byUrgency);
  const isActive = (p: Priority) => p.isOverdue || (p.item.derivedStartDate !== null && p.item.derivedStartDate <= today);
  return {
    today: mine.filter(isActive),
    later: mine.filter((p) => !isActive(p)),
    watching: mine.length > 0 ? [] : open.filter((p) => canPlan(p.workspace)).sort(byUrgency).slice(0, 5),
  };
}

export const canEditPlan = (membership: ProjectMembership) => membership.isProjectAdmin || membership.permissions.includes("plan:edit");
/** System Admins create projects. Plan editors draft into a project they already have. */
export const canStartProject = (user: CurrentUser) => user.isSystemAdmin || user.memberships.some(canEditPlan);

export type NewProjectStep =
  /** Only a System Admin can create a project, so someone else must switch or ask. */
  | { step: "switch"; admin: CurrentUser | undefined }
  | { step: "create" }
  /** The project exists, but someone else plans it. */
  | { step: "handOff"; planner: CurrentUser; project: ProjectMembership }
  | { step: "plan"; project: ProjectMembership };

/** Where someone is in creating a project. `projectId` is the project the page was opened for, if any. */
export function newProjectStep(user: CurrentUser, users: readonly CurrentUser[], projectId: string | null): NewProjectStep {
  const planned = (person: CurrentUser) => person.memberships.find((m) => m.projectId === projectId && canEditPlan(m));
  const own = planned(user);
  if (own) return { step: "plan", project: own };
  const planners = users.flatMap((planner) => {
    const project = planned(planner);
    return project ? [{ planner, project }] : [];
  });
  const next = planners.find((p) => p.project.isProjectAdmin) ?? planners[0];
  if (next) return { step: "handOff", ...next };
  return user.isSystemAdmin ? { step: "create" } : { step: "switch", admin: users.find((u) => u.isSystemAdmin) };
}
