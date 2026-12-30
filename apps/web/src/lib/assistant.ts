/** Decides which agent or view answers a prompt, and words the answers that need no AI. Pure. */
import { daysBetween, type Workspace } from "@hybrid-pm/shared";
import { days, points, shortDate } from "./format";

export type Intent = "import" | "plan_trains" | "trains" | "coach" | "risks" | "triage";

const RULES: [Intent, RegExp][] = [
  ["import", /\b(import|upload|excel|xlsx|spreadsheet|workbook)\b/i],
  ["plan_trains", /\b(re-?plan|plan|propose|regroup|rebalance)\b.*\b(trains?|sprints?|wsjf)\b/i],
  ["trains", /\b(trains?|wsjf|sprints?)\b/i],
  ["coach", /\b(new|build|start|create|draft|design|set up)\b.*\b(project|plan)\b/i],
  ["risks", /\b(risks?|risky|late|overruns?|overdue|slip\w*|paid|payments?|milestones?|gantt|timeline|critical)\b/i],
  ["triage", /\b(my (tasks?|work|day|focus)|today|stand-?up|triage|briefing|priorit(y|ies)|what should i)\b/i],
];

/** Null when no agent or view covers the prompt. */
export const detectIntent = (prompt: string): Intent | null => RULES.find(([, pattern]) => pattern.test(prompt))?.[0] ?? null;

/** What threatens the paid milestones, straight from the scheduling engine's results. */
export function summarizeRisks({ milestones, workItems, scheduleWarnings }: Workspace): string {
  if (milestones.length === 0) return "There is no plan in this project yet, so there is nothing to check.";
  const paid = milestones.filter((m) => m.isPaidDeliverable);
  const lines = paid.map((m) => {
    const slip = m.derivedCompletionDate ? daysBetween(m.plannedDate, m.derivedCompletionDate) : null;
    const open = workItems.filter((w) => w.milestoneImpact.some((b) => b.startsWith("Blocks Paid") && b.endsWith(` ${m.code}`)));
    const when =
      slip === null ? "has no tasks yet"
      : slip > 0 ? `is expected ${days(slip)} late, on ${shortDate(m.derivedCompletionDate!)}`
      : `is on track for ${shortDate(m.plannedDate)}`;
    const work = open.length === 0 ? "" : ` ${open.length} unfinished ${open.length === 1 ? "work item holds" : "work items hold"} it up.`;
    return `${m.code} ${m.name} ${when}.${work}`;
  });
  const overruns = scheduleWarnings.slice(0, 5).map((w) =>
    `${w.entityCode} ends ${days(w.overrunDays)} after ${w.limitCode}.`);
  const rest = scheduleWarnings.length - overruns.length;
  return [
    paid.length === 0 ? "No milestone in this project is tied to a payment." : lines.join("\n"),
    overruns.length === 0
      ? "No sprint or work item overruns its deadline."
      : `${scheduleWarnings.length} schedule ${scheduleWarnings.length === 1 ? "overrun" : "overruns"}:\n${overruns.join("\n")}${rest > 0 ? `\nAnd ${rest} more in the timeline.` : ""}`,
  ].join("\n\n");
}

export function summarizeTrains({ releaseTrains }: Workspace): string {
  if (releaseTrains.length === 0) return "This project has no release trains yet.";
  const [first] = releaseTrains;
  if (first!.wsjfScore === null) return `There are ${releaseTrains.length} release trains, and none has a WSJF score yet.`;
  return `${first!.code} ${first!.name} goes first, with a WSJF score of ${first!.wsjfScore}. WSJF is the value of delivering sooner, divided by the size of the job.`;
}

/** Capacity against what the sprint has taken on. Epics and functions are containers, not work. */
export function sprintLoad(workspace: Workspace, sprintCode: string) {
  const items = workspace.workItems.filter((w) => w.sprintCode === sprintCode && w.type !== "epic" && w.type !== "function");
  const done = workspace.project.workflow.columns.at(-1)?.key;
  const sum = (list: typeof items) => list.reduce((total, w) => total + (w.storyPoints ?? 0), 0);
  return {
    items,
    committed: sum(items),
    finished: sum(items.filter((w) => w.status === done)),
    unestimated: items.filter((w) => w.storyPoints === null).length,
  };
}

export function describeSprintLoad(committed: number, capacity: number | null): string {
  if (capacity === null) return `${points(committed)} committed, no capacity set`;
  return committed > capacity ? `${points(committed - capacity)} over capacity` : `${points(capacity - committed)} free`;
}
