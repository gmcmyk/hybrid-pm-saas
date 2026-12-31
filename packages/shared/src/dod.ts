/** The Definition of Done: what a card's checklist holds, and whether it lets the card move. Pure. */
import type { TicketAccess } from "./permissions.js";
import type { DodItem, DodRule, ProjectDodPolicy, WorkflowConfig, WorkItemType } from "./schemas.js";

const rule = (id: string, label: string, more: Partial<DodRule> = {}): DodRule => ({ id, label, required: true, requiredSignOffRole: null, ...more });
const optional = { required: false };

/** For new projects, existing ones that had no policy, and a Project Admin who resets it. */
export const DEFAULT_DOD_POLICY: ProjectDodPolicy = {
  enforcementMode: "warning_only",
  baselineRulesByType: {
    epic: [
      rule("epic-parts", "Everything it contains is finished"),
      rule("epic-outcome", "The business outcome is confirmed", { requiredSignOffRole: "product_owner" }),
    ],
    function: [
      rule("function-parts", "Everything it contains is finished"),
      rule("function-end-to-end", "It works from start to finish"),
    ],
    user_story: [
      rule("story-criteria", "The acceptance criteria are met"),
      rule("story-review", "Someone else has reviewed the work"),
      rule("story-tests", "The tests pass"),
      rule("story-docs", "The documentation is up to date", optional),
      rule("story-accepted", "The Product Owner accepts the story", { requiredSignOffRole: "product_owner" }),
    ],
    spike: [
      rule("spike-answer", "The question is answered"),
      rule("spike-findings", "The findings are written down and shared"),
      rule("spike-follow-up", "Cards exist for any follow-up work", optional),
    ],
    bug: [
      rule("bug-cause", "The cause is found and fixed"),
      rule("bug-test", "A test would catch it if it came back", optional),
      rule("bug-verified", "A tester confirms the fix", { requiredSignOffRole: "qa_engineer" }),
    ],
    task: [
      rule("task-complete", "The work is complete"),
      rule("task-review", "Someone else has checked it", optional),
    ],
    subtask: [rule("subtask-complete", "The work is complete")],
  },
};

/** Projects always hold a policy after the upgrade. Until then nothing is checked. */
export const dodPolicyOf = (workflow: Pick<WorkflowConfig, "dodPolicy">): ProjectDodPolicy =>
  workflow.dodPolicy ?? { enforcementMode: "disabled", baselineRulesByType: {} };

export const signOffRolesIn = (policy: ProjectDodPolicy): string[] =>
  Object.values(policy.baselineRulesByType).flatMap((rules) => rules.flatMap((r) => r.requiredSignOffRole ?? []));

/** Drops sign-offs that no role of the project could give. The items themselves stay. */
export const limitSignOffsTo = (policy: ProjectDodPolicy, roleKeys: readonly string[]): ProjectDodPolicy => ({
  ...policy,
  baselineRulesByType: Object.fromEntries(Object.entries(policy.baselineRulesByType).map(([type, rules]) => [
    type, rules.map((r) => (r.requiredSignOffRole && !roleKeys.includes(r.requiredSignOffRole) ? { ...r, requiredSignOffRole: null } : r)),
  ])),
});

/**
 * The project's standard items for this type, then the card's own. Cards store only their ticks and
 * their own items, so a policy change reaches every card. A tick does not count towards an item that
 * has since come to need another role's sign-off.
 */
export function cardChecklist(policy: ProjectDodPolicy, type: WorkItemType, stored: readonly DodItem[]): DodItem[] {
  const ticks = new Map(stored.filter((i) => i.source === "project_baseline" && i.completed).map((i) => [i.id, i]));
  return [
    ...(policy.baselineRulesByType[type] ?? []).map((r): DodItem => {
      const tick = ticks.get(r.id);
      const counts = tick !== undefined && (!r.requiredSignOffRole || tick.requiredSignOffRole === r.requiredSignOffRole);
      return {
        ...r, source: "project_baseline", completed: counts,
        completedByUserId: counts ? tick.completedByUserId : null, completedAt: counts ? tick.completedAt : null,
      };
    }),
    ...stored.filter((i) => i.source === "card_custom"),
  ];
}

export type DodAccess = Pick<TicketAccess, "isProjectAdmin"> & {
  /** Null for Claude, which acts for a person but cannot sign off as one. */
  roleKey: string | null;
};

/** Whether someone may tick this item, as far as sign-offs go. Project Admins may sign off for any role. */
export const canSignOff = (access: DodAccess, item: Pick<DodItem, "requiredSignOffRole">): boolean =>
  !item.requiredSignOffRole || access.isProjectAdmin || access.roleKey === item.requiredSignOffRole;

/** What the Definition of Done has against a move, or null. Whether that stops the move is up to the policy's mode. */
export function findDodProblem(checklist: readonly DodItem[], from: string | null, to: string, columns: readonly { key: string }[]): string | null {
  if (from === to) return null;
  if (columns.length > 1 && to === columns.at(-1)?.key) {
    const open = checklist.filter((i) => i.required && !i.completed);
    if (open.length === 0) return null;
    return `${open.length} required checklist ${open.length === 1 ? "item is" : "items are"} still open: ${open.map((i) => i.label).join("; ")}`;
  }
  return to === "in_progress" && checklist.length === 0 ? "it has no Definition of Done yet" : null;
}
