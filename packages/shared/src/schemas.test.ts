import { describe, expect, it } from "vitest";
import { ProjectAiConfigSchema, ProjectExcelWorkbookSchema } from "./schemas.js";

const workbook = () => ({
  milestones: [
    { milestone_code: "M1", name: "Go-live", is_paid_deliverable: "Yes", payment_amount: "50000", planned_date: "2026-03-31" },
  ] as Record<string, unknown>[],
  waterfall_tasks: [
    { waterfall_task_code: "T1", name: "Build", milestone_code: "M1", planned_start: "2026-03-01", planned_end: "2026-03-28" },
    { waterfall_task_code: "T2", name: "API", milestone_code: "M1", parent_code: "T1", planned_start: "2026-03-01", planned_end: "2026-03-01", blocked_by_codes: "" },
  ] as Record<string, unknown>[],
  release_trains: [{ release_train_code: "RT1", name: "Train", milestone_code: "M1" }] as Record<string, unknown>[],
  sprints: [
    { sprint_code: "S1", name: "Sprint 1", release_train_code: "RT1", waterfall_task_code: "T1", start_date: "2026-03-02", end_date: "2026-03-15" },
  ] as Record<string, unknown>[],
  work_items: [
    { work_item_code: 101, type: "epic", title: "Epic", parent_code: null },
    { work_item_code: "W2", type: "user_story", title: "Story", parent_code: "101", waterfall_task_code: "T1", release_train_code: "RT1", sprint_code: "S1", blocked_by_codes: "101, T2 ,M1" },
  ] as Record<string, unknown>[],
});
type Sheet = keyof ReturnType<typeof workbook>;

const issuesFor = (sheet: Sheet, row: number, patch: Record<string, unknown>) => {
  const book = workbook();
  Object.assign(book[sheet][row]!, patch);
  const result = ProjectExcelWorkbookSchema.safeParse(book);
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
};

describe("ProjectExcelWorkbookSchema", () => {
  it("accepts a valid workbook and normalizes cells", () => {
    const book = ProjectExcelWorkbookSchema.parse(workbook());
    expect(book.milestones[0]).toMatchObject({ is_paid_deliverable: true, payment_amount: 50_000 });
    expect(book.work_items[0]).toMatchObject({ work_item_code: "101", blocked_by_codes: [] });
    expect(book.work_items[0]?.parent_code).toBeUndefined();
    expect(book.work_items[1]?.blocked_by_codes).toEqual(["101", "T2", "M1"]);
  });

  it.each<[Sheet, number, string]>([
    ["waterfall_tasks", 0, "milestone_code"],
    ["waterfall_tasks", 1, "parent_code"],
    ["waterfall_tasks", 1, "blocked_by_codes"],
    ["release_trains", 0, "milestone_code"],
    ["sprints", 0, "release_train_code"],
    ["sprints", 0, "waterfall_task_code"],
    ["work_items", 1, "parent_code"],
    ["work_items", 1, "waterfall_task_code"],
    ["work_items", 1, "release_train_code"],
    ["work_items", 1, "sprint_code"],
    ["work_items", 1, "blocked_by_codes"],
  ])("rejects an unknown reference in %s[%i].%s", (sheet, row, column) => {
    expect(issuesFor(sheet, row, { [column]: "NOPE" })).toEqual([`${sheet}.${row}.${column}`]);
  });

  it("reports each unknown code in a comma-separated list", () => {
    expect(issuesFor("work_items", 1, { blocked_by_codes: "T1, X1, X2" })).toHaveLength(2);
  });

  it("rejects self-references and duplicate codes", () => {
    expect(issuesFor("waterfall_tasks", 1, { parent_code: "T2" })).toEqual(["waterfall_tasks.1.parent_code"]);
    expect(issuesFor("work_items", 1, { blocked_by_codes: "W2" })).toEqual(["work_items.1.blocked_by_codes"]);
    expect(issuesFor("work_items", 1, { work_item_code: "T1" })).toEqual(["work_items.1.work_item_code"]);
  });

  it("rejects malformed dates and reversed ranges, but allows same-day ranges", () => {
    for (const planned_date of ["31/03/2026", "2026-02-30", "", 46112]) {
      expect(issuesFor("milestones", 0, { planned_date })).toEqual(["milestones.0.planned_date"]);
    }
    expect(issuesFor("waterfall_tasks", 0, { planned_end: "2026-02-28" })).toEqual(["waterfall_tasks.0.planned_end"]);
    expect(issuesFor("sprints", 0, { end_date: "2026-03-01" })).toEqual(["sprints.0.end_date"]);
    expect(issuesFor("sprints", 0, { end_date: "2026-03-02" })).toEqual([]);
  });

  it("rejects missing required cells, bad numbers and bad booleans", () => {
    expect(issuesFor("milestones", 0, { name: "  " })).toEqual(["milestones.0.name"]);
    expect(issuesFor("milestones", 0, { payment_amount: "lots" })).toEqual(["milestones.0.payment_amount"]);
    expect(issuesFor("milestones", 0, { is_paid_deliverable: "maybe" })).toEqual(["milestones.0.is_paid_deliverable"]);
  });
});

describe("ProjectAiConfigSchema", () => {
  const config = {
    preset: "balanced",
    routing: {
      ingestion_validation: "fast_tier",
      project_architect: "frontier_tier",
      planning_auditor: "reasoning_tier",
      daily_assistant: "fast_tier",
    },
    guardrails: { allowByok: false, redactPiiBeforeLlm: true },
  };

  it("accepts a valid config and rejects model names or missing capabilities", () => {
    expect(ProjectAiConfigSchema.parse(config)).toEqual(config);
    const withRouting = (routing: object) => ProjectAiConfigSchema.safeParse({ ...config, routing }).success;
    expect(withRouting({ ...config.routing, daily_assistant: "some-model" })).toBe(false);
    expect(withRouting({ daily_assistant: "fast_tier" })).toBe(false);
  });
});
