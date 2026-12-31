import { describe, expect, it } from "vitest";
import { canSignOff, cardChecklist, DEFAULT_DOD_POLICY, findDodProblem, limitSignOffsTo, signOffRolesIn } from "./dod.js";
import { DEFAULT_TICKET_PERMISSIONS } from "./permissions.js";
import { type DodItem, ProjectDodPolicySchema, WorkItemTypeSchema } from "./schemas.js";

const columns = [{ key: "todo" }, { key: "in_progress" }, { key: "done" }];
const tick = (id: string, more: Partial<DodItem> = {}): DodItem => ({
  id, label: "old words", required: true, requiredSignOffRole: null, source: "project_baseline",
  completed: true, completedByUserId: "00000000-0000-4000-8000-000000000001", completedAt: "2027-01-01T00:00:00.000Z", ...more,
});

it("has a valid default policy that covers every type and only names known roles", () => {
  expect(ProjectDodPolicySchema.parse(DEFAULT_DOD_POLICY)).toEqual(DEFAULT_DOD_POLICY);
  expect(DEFAULT_DOD_POLICY.enforcementMode).toBe("warning_only");
  for (const type of WorkItemTypeSchema.options) expect(cardChecklist(DEFAULT_DOD_POLICY, type, []).some((i) => i.required)).toBe(true);
  for (const role of signOffRolesIn(DEFAULT_DOD_POLICY)) expect(Object.keys(DEFAULT_TICKET_PERMISSIONS)).toContain(role);
  expect(signOffRolesIn(limitSignOffsTo(DEFAULT_DOD_POLICY, ["product_owner"]))).toEqual(["product_owner", "product_owner"]);
});

it("rejects a policy with the same item twice", () => {
  const twice = [DEFAULT_DOD_POLICY.baselineRulesByType.task![0]!, DEFAULT_DOD_POLICY.baselineRulesByType.task![0]!];
  expect(ProjectDodPolicySchema.safeParse({ enforcementMode: "strict", baselineRulesByType: { task: twice } }).success).toBe(false);
});

describe("cardChecklist", () => {
  it("takes the words from the policy, the ticks from the card, and adds the card's own items", () => {
    const own = tick("own", { source: "card_custom", label: "Mine", completed: false });
    const list = cardChecklist(DEFAULT_DOD_POLICY, "task", [tick("task-complete"), tick("removed-rule"), own]);
    expect(list.map((i) => [i.label, i.completed])).toEqual([["The work is complete", true], ["Someone else has checked it", false], ["Mine", false]]);
  });
  it("does not take an ordinary tick for a sign-off", () => {
    const accepted = (stored: DodItem) => cardChecklist(DEFAULT_DOD_POLICY, "user_story", [stored]).find((i) => i.id === "story-accepted")!.completed;
    expect(accepted(tick("story-accepted"))).toBe(false);
    expect(accepted(tick("story-accepted", { requiredSignOffRole: "product_owner" }))).toBe(true);
  });
});

it("lets only the named role or a Project Admin sign off, and never Claude", () => {
  const item = { requiredSignOffRole: "product_owner" };
  expect(canSignOff({ isProjectAdmin: false, roleKey: "product_owner" }, item)).toBe(true);
  expect(canSignOff({ isProjectAdmin: true, roleKey: "project_admin" }, item)).toBe(true);
  expect(canSignOff({ isProjectAdmin: false, roleKey: "developer" }, item)).toBe(false);
  expect(canSignOff({ isProjectAdmin: false, roleKey: null }, item)).toBe(false);
  expect(canSignOff({ isProjectAdmin: false, roleKey: null }, { requiredSignOffRole: null })).toBe(true);
});

describe("findDodProblem", () => {
  const open = cardChecklist(DEFAULT_DOD_POLICY, "task", []);
  it("asks for the required items only when a card is finished", () => {
    expect(findDodProblem(open, "todo", "in_progress", columns)).toBeNull();
    expect(findDodProblem(open, "todo", "done", columns)).toBe("1 required checklist item is still open: The work is complete");
    expect(findDodProblem(open, "done", "done", columns)).toBeNull();
    expect(findDodProblem(cardChecklist(DEFAULT_DOD_POLICY, "task", [tick("task-complete")]), "todo", "done", columns)).toBeNull();
  });
  it("asks for a checklist before work starts, where there is such a column", () => {
    expect(findDodProblem([], "todo", "in_progress", columns)).toContain("no Definition of Done");
    expect(findDodProblem([], "todo", "review", [{ key: "todo" }, { key: "review" }, { key: "done" }])).toBeNull();
  });
});
