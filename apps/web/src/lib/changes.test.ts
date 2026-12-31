import { fieldsOf, type Workspace } from "@hybrid-pm/shared";
import { describe, expect, it } from "vitest";
import { changedCardFields, changedFields, describeChange, toForm, toHistory } from "./changes";
import { columnColor } from "./format";
import { pageAt } from "./paths";

const card = {
  id: "1", code: "US-1", type: "user_story", title: "Sign in", description: null, status: "todo", assigneeMemberId: "m1", storyPoints: 3, businessValue: null,
  sprintCode: "SPR-1", releaseTrainCode: "ART-1", parentCode: null, waterfallTaskCode: null,
} as unknown as Workspace["workItems"][number];
const workspace = {
  project: { workflow: { columns: [{ key: "todo", name: "To Do" }, { key: "done", name: "Done" }] } },
  members: [{ id: "m1", name: "Ana" }], workItems: [card], releaseTrains: [],
  sprints: [{ code: "SPR-1", name: "One", startDate: "2027-01-17", capacityPoints: 16, releaseTrainCode: null }],
} as unknown as Workspace;

describe("changedFields", () => {
  it("sends only what was edited, and null for what was cleared", () => {
    const before = toForm(card);
    expect(changedFields(before, { ...before, title: " Sign in " })).toEqual({});
    expect(changedFields(before, { ...before, title: "Log in", storyPoints: "", businessValue: "0", assignee: "", sprint: "SPR-2" }))
      .toEqual({ title: "Log in", story_points: null, business_value: 0, assignee_member_id: null, sprint_code: "SPR-2" });
  });
});

it("turns edited extra fields into typed values", () => {
  const before = { estimated_hours: "4", remaining_hours: "2" };
  expect(changedCardFields(fieldsOf({}, "task"), before, { estimated_hours: " 4 ", remaining_hours: "" })).toEqual({ remaining_hours: null });
  expect(changedCardFields(fieldsOf({}, "task"), {}, { estimated_hours: "0" })).toEqual({ estimated_hours: 0 });
});

describe("describeChange", () => {
  it("shows what is replaced, in the words of the app", () => {
    expect(describeChange({ action: "update_card", code: "US-1", changes: { status: "done", story_points: 5, assignee_member_id: null } }, workspace)).toEqual({
      title: "Change US-1 Sign in",
      details: [{ label: "Column", from: "To Do", to: "Done" }, { label: "Size", from: "3 points", to: "5 points" }, { label: "Assigned to", from: "Ana", to: "nobody" }],
    });
    expect(describeChange({ action: "add_card", card: { type: "bug", title: "Broken", sprint_code: "SPR-1" } }, workspace))
      .toEqual({ title: "Add a bug: Broken", details: [{ label: "Sprint", to: "SPR-1" }] });
    expect(describeChange({ action: "add_card", card: { type: "bug", title: "Broken", fields: { severity: "High" } } }, workspace).details).toEqual([{ label: "Severity", to: "High" }]);
    expect(describeChange({ action: "schedule_sprints" }, workspace).title).toBe("Run every sprint one after another, starting 17 Jan");
  });
  it("tells the assistant what became of a proposal", () => {
    const turns = [
      { role: "user" as const, text: "Add a sprint" }, { role: "assistant" as const, text: "Failed", failed: true },
      { role: "assistant" as const, text: "I propose one.", changes: [{ action: "add_sprint" as const, changes: {} }], decision: "approved" as const },
    ];
    expect(toHistory(turns, workspace).map((m) => m.content)).toEqual(["Add a sprint", "I propose one.\n\n[Approved and made: Add a sprint after the last one]"]);
  });
});

it("knows what each page is about", () => {
  expect(pageAt("/projects/p1/issues/US-1", null)).toEqual({ view: "Card", code: "US-1" });
  expect(pageAt("/projects/p1/sprints/SPR%201", null)).toEqual({ view: "Sprints", code: "SPR 1" });
  expect(pageAt("/projects/p1/release-trains", "ART-1")).toEqual({ view: "Release Train", code: "ART-1" });
  expect(pageAt("/projects/p1", null)).toEqual({ view: "Overview", code: null });
  expect(pageAt("/tasks/today", null)).toEqual({ view: "Today's Top Tasks", code: null });
});

it("colours the last column as done, however many there are", () => {
  expect([0, 1, 2].map((i) => columnColor(i, 3))).toEqual(["bg-slate", "bg-violet", "bg-clear"]);
  expect(columnColor(0, 1)).toBe("bg-clear");
});
