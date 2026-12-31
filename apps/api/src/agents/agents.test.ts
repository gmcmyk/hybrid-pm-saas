import {
  and, db, eq, milestones, organizations, pool, projectMembers, projectRoles, projects, systemModelRegistry,
  users, waterfallTasks, workItems,
} from "@hybrid-pm/db";
import type { DraftWorkbook, ProjectPermission } from "@hybrid-pm/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../app.js";
import { parseAndImportExcelWorkbook, SHEETS } from "../services/excelIngestion.js";
import { generateMemberDailyBriefing } from "./dailyTriage.js";
import { suggestExcelRepairs } from "./excelNormalizer.js";
import { commitCoachDraftToProject, runMethodologyCoachStep } from "./methodologyCoach.js";
import { applyReleaseTrainPlan, proposeReleaseTrainsAndSprints } from "./releaseTrainPlanner.js";

/**
 * Only the model itself is replaced, so generateObject still turns the schemas into JSON Schema
 * and validates each answer. `answers` are returned in order; `calls` records what was sent.
 */
const llm = vi.hoisted(() => ({ answers: [] as unknown[], cutOff: false, calls: [] as { modelId: string; prompt: string; schema: unknown }[] }));
vi.mock("../services/aiClient.js", async () => {
  const { MockLanguageModelV4 } = await import("ai/test");
  return {
    createAiModelClient: ({ modelId }: { modelId: string }) =>
      new MockLanguageModelV4({
        modelId,
        doGenerate: async (options) => {
          const schema = options.responseFormat?.type === "json" ? options.responseFormat.schema : undefined;
          llm.calls.push({ modelId, prompt: JSON.stringify(options.prompt), schema });
          if (llm.answers.length === 0) throw new Error("Unexpected AI call");
          const text = JSON.stringify(llm.answers.shift());
          return {
            content: [{ type: "text", text: llm.cutOff ? text.slice(0, -10) : text }],
            finishReason: { unified: llm.cutOff ? "length" : "stop", raw: undefined },
            usage: {
              inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
              outputTokens: { total: 1, text: 1, reasoning: undefined },
            },
            warnings: [],
          };
        },
      }),
  };
});

let organizationId: string;
let adminUserId: string;
let devUserId: string;
let count = 0;

async function newProject() {
  const [project] = await db.insert(projects).values({
    organizationId, code: `A${++count}`, name: "Portal", sprintCadenceDays: 14,
    workflowConfigJson: {
      columns: [{ key: "todo", name: "To Do" }, { key: "done", name: "Done" }],
      methodology: { approach: "hybrid", planningLayers: ["waterfall", "sprint"] },
    },
    aiConfigJson: {
      preset: "custom",
      routing: {
        ingestion_validation: "fast_tier", project_architect: "frontier_tier",
        planning_auditor: "reasoning_tier", daily_assistant: "fast_tier",
      },
      guardrails: { allowByok: false, redactPiiBeforeLlm: true },
    },
  }).returning();
  const scope = { organizationId, projectId: project!.id };
  const addMember = async (userId: string, key: string, isProjectAdmin: boolean, permissions: ProjectPermission[]) => {
    const [role] = await db.insert(projectRoles).values({ ...scope, key, name: key, isProjectAdmin, permissions }).returning();
    const [member] = await db.insert(projectMembers)
      .values({ ...scope, userId, projectRoleId: role!.id, status: "active" }).returning();
    return member!.id;
  };
  return {
    projectId: project!.id,
    adminMemberId: await addMember(adminUserId, "admin", true, []),
    devMemberId: await addMember(devUserId, "dev", false, ["project:view"]),
  };
}

beforeAll(async () => {
  const { rows } = await pool.query("select current_database() as name");
  if (!rows[0].name.startsWith("hybrid_pm_test_")) throw new Error(`Refusing to test on "${rows[0].name}"`);
  const [org] = await db.insert(organizations).values({ name: "Org", slug: "org" }).returning();
  organizationId = org!.id;
  const people = await db.insert(users).values([
    { email: "pm@test.local", name: "Petra Manager" },
    { email: "dev@test.local", name: "Dana Developer" },
  ]).returning();
  [adminUserId, devUserId] = people.map((p) => p.id) as [string, string];
  await db.insert(systemModelRegistry).values([
    { tierKey: "fast_tier", provider: "test", modelId: "fast-model", isDefault: true },
    { tierKey: "reasoning_tier", provider: "test", modelId: "reasoning-model", isDefault: true },
    { tierKey: "frontier_tier", provider: "test", modelId: "frontier-model", isDefault: true },
  ]);
});
beforeEach(() => {
  llm.answers.length = 0;
  llm.calls.length = 0;
});
afterAll(() => pool.end());

const coachAnswer = (changes: object = {}) => ({
  assistant_message: "I added the first tasks. Who signs off MS-1?",
  project_start_date: "2027-02-01",
  milestones: [{ milestone_code: "MS-1", name: "Go-live", description: null, is_paid_deliverable: true, payment_amount: 50000, stated_date: "2027-03-01" }],
  waterfall_tasks: [
    { waterfall_task_code: "WF-1", name: "Design", milestone_code: "MS-1", parent_code: null, duration_days: 10, stated_start_date: null, blocked_by_codes: [] },
    { waterfall_task_code: "WF-2", name: "Build", milestone_code: "MS-1", parent_code: null, duration_days: 20, stated_start_date: null, blocked_by_codes: ["WF-1"] },
  ],
  release_trains: [{ release_train_code: "ART-1", name: "Portal", customer_value_objective: "Self-service", milestone_code: "MS-1" }],
  sprints: [
    { sprint_code: "SPR-1", name: "Sprint 1", release_train_code: "ART-1", waterfall_task_code: "WF-2", capacity_points: 30 },
    { sprint_code: "SPR-2", name: "Sprint 2", release_train_code: "ART-1", waterfall_task_code: "WF-2", capacity_points: 30 },
  ],
  work_items: [
    { work_item_code: "EP-1", type: "epic", title: "Accounts", description: null, parent_code: null, waterfall_task_code: "WF-2", release_train_code: "ART-1", sprint_code: null, business_value: 8, story_points: null, blocked_by_codes: [] },
    { work_item_code: "US-1", type: "user_story", title: "Sign in", description: null, parent_code: "EP-1", waterfall_task_code: "WF-2", release_train_code: "ART-1", sprint_code: "SPR-1", business_value: 5, story_points: 3, blocked_by_codes: ["WF-1"] },
  ],
  ...changes,
});
const history = [{ role: "user" as const, content: "We start on 1 February 2027. Petra Manager (pm@test.local) needs go-live by 2027-03-01, paid 50000." }];

describe("methodologyCoach", () => {
  it("routes to project_architect, redacts PII and dates the draft with the engine", async () => {
    const { projectId } = await newProject();
    llm.answers.push(coachAnswer({ assistant_message: "Should [PERSON_1] sign off MS-1?" }));
    const result = await runMethodologyCoachStep({ projectId, conversationHistory: history });

    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0]!.modelId).toBe("frontier-model");
    expect(llm.calls[0]!.schema).toMatchObject({ type: "object" });
    expect(llm.calls[0]!.prompt).not.toMatch(/Petra|pm@test\.local/);
    expect(result.assistantMessage).toBe("Should Petra Manager sign off MS-1?");

    const draft = result.updatedDraftWorkbook;
    expect(draft.waterfall_tasks).toMatchObject([
      { planned_start: "2027-02-01", planned_end: "2027-02-10" },
      { planned_start: "2027-02-11", planned_end: "2027-03-02" },
    ]);
    expect(draft.sprints).toMatchObject([
      { start_date: "2027-02-11", end_date: "2027-02-24" },
      { start_date: "2027-02-25", end_date: "2027-03-10" },
    ]);
    expect(draft.milestones).toMatchObject([{ milestone_code: "MS-1", planned_date: "2027-03-01" }]);
    expect(result.draftIssues).toEqual([]);
    expect(result.completenessChecklist).toEqual({
      hasMilestones: true, hasWaterfallTasks: true, hasEpicsAndStories: true, hasDependencies: true, readyToCommit: true,
    });
    expect(result.scheduleWarnings).toContainEqual(expect.objectContaining({ entityId: "WF-2", limitId: "MS-1", overrunDays: 1 }));
  });

  it("commits a draft, resolves its links and runs the schedule", async () => {
    const { projectId } = await newProject();
    llm.answers.push(coachAnswer());
    const { updatedDraftWorkbook } = await runMethodologyCoachStep({ projectId, conversationHistory: history });
    const result = await commitCoachDraftToProject({ projectId, draftWorkbook: updatedDraftWorkbook });
    expect(result).toMatchObject({
      ok: true, criticalPath: ["WF-1", "WF-2"], projectDurationDays: 30,
      imported: { milestones: 1, waterfallTasks: 2, releaseTrains: 1, sprints: 2, workItems: 2, dependencies: 2 },
    });
    const items = await db.select().from(workItems).where(eq(workItems.projectId, projectId));
    const story = items.find((i) => i.externalCode === "US-1")!;
    expect(story).toMatchObject({ parentId: items.find((i) => i.externalCode === "EP-1")!.id, derivedDueDate: "2027-02-24", status: "todo" });
    const tasks = await db.select().from(waterfallTasks).where(eq(waterfallTasks.projectId, projectId));
    expect(tasks.every((t) => t.isCriticalPath)).toBe(true);
    const [milestone] = await db.select().from(milestones).where(eq(milestones.projectId, projectId));
    expect(milestone!.derivedCompletionDate).toBe("2027-03-10");
  });

  it("puts a plain Kanban plan on the board without milestones or epics", async () => {
    const { projectId } = await newProject();
    const card = coachAnswer().work_items[1]!;
    const plain = { ...card, type: "task", parent_code: null, waterfall_task_code: null, release_train_code: null, sprint_code: null, blocked_by_codes: [] };
    llm.answers.push(coachAnswer({
      milestones: [], waterfall_tasks: [], release_trains: [], sprints: [],
      work_items: [{ ...plain, work_item_code: "TSK-1" }, { ...plain, work_item_code: "TSK-2" }],
    }));
    const { updatedDraftWorkbook, completenessChecklist } = await runMethodologyCoachStep({ projectId, conversationHistory: history });
    expect(completenessChecklist).toMatchObject({ hasMilestones: false, hasEpicsAndStories: false, readyToCommit: true });
    expect(await commitCoachDraftToProject({ projectId, draftWorkbook: updatedDraftWorkbook })).toMatchObject({ ok: true, imported: { workItems: 2 } });
    const items = await db.select().from(workItems).where(eq(workItems.projectId, projectId));
    expect(items.map((i) => [i.status, i.derivedDueDate])).toEqual([["todo", null], ["todo", null]]);
  });

  it("gives the model one chance to fix broken links", async () => {
    const { projectId } = await newProject();
    const broken = coachAnswer();
    broken.waterfall_tasks[1]!.blocked_by_codes = ["WF-9"];
    llm.answers.push(broken, coachAnswer());
    const result = await runMethodologyCoachStep({ projectId, conversationHistory: history });
    expect(llm.calls).toHaveLength(2);
    expect(llm.calls[1]!.prompt).toContain("WF-9");
    expect(result.completenessChecklist.readyToCommit).toBe(true);
  });

  it("drops dates the PM never wrote, even if the model insists", async () => {
    const { projectId } = await newProject();
    const invented = coachAnswer({ project_start_date: "2027-04-01" });
    invented.milestones[0]!.stated_date = "2027-06-30";
    llm.answers.push(invented, invented);
    const result = await runMethodologyCoachStep({
      projectId, conversationHistory: [{ role: "user", content: "Start in April and finish by the end of Q2 2027." }],
    });
    expect(result.updatedDraftWorkbook.milestones).toMatchObject([{ planned_date: null }]);
    expect(result.updatedDraftWorkbook.waterfall_tasks).toMatchObject([{ planned_start: null }, { planned_start: null }]);
    expect(result.completenessChecklist.readyToCommit).toBe(false);
    expect(result.draftIssues.some((i) => i.message.includes("2027-06-30"))).toBe(true);
  });

  it("never commits an invalid, circular or empty draft", async () => {
    const { projectId } = await newProject();
    const task = { name: "T", milestone_code: "MS-1", planned_start: "2027-02-01", planned_end: "2027-02-02" };
    const draft = (first: string[], second: string[]): DraftWorkbook => ({
      milestones: [{ milestone_code: "MS-1", name: "M", planned_date: "2027-03-01" }],
      waterfall_tasks: [
        { ...task, waterfall_task_code: "WF-1", blocked_by_codes: first },
        { ...task, waterfall_task_code: "WF-2", blocked_by_codes: second },
      ],
    });
    const commit = (draftWorkbook: DraftWorkbook) => commitCoachDraftToProject({ projectId, draftWorkbook });
    expect(await commit(draft(["WF-2"], ["WF-1"]))).toMatchObject({ ok: false, reason: "dependency_cycle" });
    expect(await commit(draft([], ["NOPE"]))).toMatchObject({
      ok: false, errors: [{ sheet: "2_Waterfall_Tasks", rowNumber: 2, field: "blocked_by_codes" }],
    });
    expect(await commit({})).toMatchObject({ ok: false, reason: "validation" });
    expect(await db.select().from(milestones).where(eq(milestones.projectId, projectId))).toEqual([]);
  });
});

describe("excelNormalizer", () => {
  it("offers only patches that would pass validation", async () => {
    const { projectId } = await newProject();
    const sheet = (key: string) => SHEETS.find((s) => s.key === key)!.name;
    const rawSheetsJson = {
      [sheet("milestones")]: [{ rowNumber: 2, cells: { milestone_code: "MS-1", name: "Go-live", planned_date: "31/03/2027" } }],
      [sheet("waterfall_tasks")]: [
        { rowNumber: 2, cells: { waterfall_task_code: "WF-1", name: "Build", milestone_code: "MS1", planned_start: "2027-02-01", planned_end: "soon" } },
      ],
    };
    const error = (key: string, field: string) => ({ sheet: sheet(key), rowNumber: 2, field, message: "Invalid" });
    const patch = (key: string, field: string, suggested_value: string) => ({
      sheet: sheet(key), row_number: 2, field, suggested_value, reason: "Typo",
    });
    const answer = {
      patches: [
        patch("milestones", "planned_date", "2027-03-31"),
        patch("waterfall_tasks", "milestone_code", "MS-1"),
        patch("waterfall_tasks", "planned_end", "2027-02-28"), // Invented: the cell holds no date.
        patch("waterfall_tasks", "name", "Renamed"), // Not an error.
      ],
    };
    llm.answers.push(answer, answer);
    const result = await suggestExcelRepairs({
      projectId, rawSheetsJson,
      validationErrors: [error("milestones", "planned_date"), error("waterfall_tasks", "milestone_code"), error("waterfall_tasks", "planned_end")],
    });
    expect(llm.calls[0]!.modelId).toBe("fast-model");
    expect(result.patches).toEqual([
      { sheet: "1_Milestones", rowNumber: 2, field: "planned_date", currentValue: "31/03/2027", suggestedValue: "2027-03-31", reason: "Typo" },
      { sheet: "2_Waterfall_Tasks", rowNumber: 2, field: "milestone_code", currentValue: "MS1", suggestedValue: "MS-1", reason: "Typo" },
    ]);
    expect(result.unresolvedErrors.map((e) => e.field)).toEqual(["planned_end"]);
  });

  it("gets its input straight from a failed import", async () => {
    const { projectId } = await newProject();
    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    for (const { name, columns, example } of SHEETS) {
      const row: typeof example = { ...example, ...(name === "4_Sprints" ? { release_train_code: "RT1" } : {}) };
      workbook.addWorksheet(name).addRows([columns, columns.map((c) => row[c] ?? null)]);
    }
    const failed = await parseAndImportExcelWorkbook({ projectId, fileBuffer: Buffer.from(await workbook.xlsx.writeBuffer()) });
    if (failed.ok || failed.reason !== "validation") throw new Error("Expected validation errors");
    llm.answers.push({ patches: [{ sheet: "4_Sprints", row_number: 2, field: "release_train_code", suggested_value: "RT-001", reason: "Typo" }] });
    const result = await suggestExcelRepairs({ projectId, rawSheetsJson: failed.rawSheets!, validationErrors: failed.errors });
    expect(result.patches).toMatchObject([{ currentValue: "RT1", suggestedValue: "RT-001" }]);
    expect(result.unresolvedErrors).toEqual([]);
  });
});

/** Two milestones; WF-2 ends exactly on its paid milestone. US-1 blocks US-2. */
async function plannedProject() {
  const project = await newProject();
  const result = await commitCoachDraftToProject({
    projectId: project.projectId,
    draftWorkbook: {
      milestones: [
        { milestone_code: "MS-1", name: "Design approved", planned_date: "2027-02-10" },
        { milestone_code: "MS-2", name: "Go-live", is_paid_deliverable: true, payment_amount: 50000, planned_date: "2027-03-02" },
      ],
      waterfall_tasks: [
        { waterfall_task_code: "WF-1", name: "Design", milestone_code: "MS-1", planned_start: "2027-02-01", planned_end: "2027-02-10" },
        { waterfall_task_code: "WF-2", name: "Build", milestone_code: "MS-2", planned_start: "2027-02-11", planned_end: "2027-03-02", blocked_by_codes: ["WF-1"] },
      ],
      sprints: [{ sprint_code: "SPR-1", name: "Sprint 1", waterfall_task_code: "WF-2", start_date: "2027-02-11", end_date: "2027-02-24" }],
      work_items: [
        { work_item_code: "US-1", type: "user_story", title: "API", sprint_code: "SPR-1", assignee_email: "pm@test.local" },
        { work_item_code: "US-2", type: "user_story", title: "Screen", sprint_code: "SPR-1", assignee_email: "dev@test.local", blocked_by_codes: ["US-1"] },
        { work_item_code: "TSK-1", type: "task", title: "Tidy docs", assignee_email: "dev@test.local", business_value: 99 },
      ],
    },
  });
  if (!result.ok) throw new Error(JSON.stringify(result));
  return project;
}

const train = (code: string, scores: [number, number, number, number]) => ({
  release_train_code: code, name: code, customer_value_objective: "Value", milestone_code: "MS-2",
  business_value: scores[0], time_criticality: scores[1], risk_reduction: scores[2], job_size: scores[3],
});

describe("releaseTrainPlanner", () => {
  it("dates the proposal, ranks trains by WSJF and surfaces milestone overruns", async () => {
    const { projectId } = await plannedProject();
    llm.answers.push({
      summary: "Two trains.",
      release_trains: [train("ART-1", [5, 5, 5, 5]), train("ART-2", [9, 9, 6, 2])],
      sprints: [
        { sprint_code: "SPR-1", name: "Sprint 1", release_train_code: "ART-1", waterfall_task_code: "WF-2" },
        { sprint_code: "SPR-2", name: "Sprint 2", release_train_code: "ART-1", waterfall_task_code: "WF-2" },
      ],
      assignments: [
        { work_item_code: "US-1", release_train_code: "ART-1", sprint_code: "SPR-2" },
        { work_item_code: "US-2", release_train_code: "ART-1", sprint_code: "SPR-1" },
      ],
    });
    const before = await db.select().from(workItems).where(eq(workItems.projectId, projectId));
    const proposal = await proposeReleaseTrainsAndSprints({ projectId });

    expect(llm.calls[0]!.modelId).toBe("reasoning-model");
    expect(proposal.releaseTrains.map((t) => [t.code, t.wsjfScore])).toEqual([["ART-2", 12], ["ART-1", 3]]);
    expect(proposal.sprints).toMatchObject([
      { code: "SPR-1", isNew: false, startDate: "2027-02-11", endDate: "2027-02-24", milestoneCode: "MS-2" },
      { code: "SPR-2", isNew: true, startDate: "2027-02-25", endDate: "2027-03-10" },
    ]);
    expect(proposal.assignments[0]).toMatchObject({ workItemCode: "US-1", derivedDueDate: "2027-03-10" });
    expect(proposal.scheduleWarnings).toContainEqual(
      expect.objectContaining({ entityType: "sprint", entityId: "SPR-2", limitType: "milestone", limitId: "MS-2", overrunDays: 8 }),
    );
    expect(proposal.milestones.find((m) => m.code === "MS-2")).toMatchObject({ derivedCompletionDate: "2027-03-10" });
    expect(proposal.sequenceWarnings).toEqual([expect.stringContaining("US-2 starts 2027-02-11, before US-1")]);
    expect(proposal).toMatchObject({ unassignedWorkItemCodes: ["TSK-1"], dependencyCycle: null, releaseTrainCycle: null });
    expect(await db.select().from(workItems).where(eq(workItems.projectId, projectId))).toEqual(before);
  });

  it("plans a project without milestones or waterfall tasks, one sprint after another", async () => {
    const { projectId } = await newProject();
    const sprint = { release_train_code: null, waterfall_task_code: null, start_date: "2030-01-06", end_date: "2030-01-19" };
    await commitCoachDraftToProject({ projectId, draftWorkbook: {
      sprints: [{ ...sprint, sprint_code: "SPR-1", name: "Sprint 1" }],
      work_items: ["TSK-1", "TSK-2", "TSK-3"].map((work_item_code) => ({ work_item_code, type: "task", title: "T" })),
    } });
    const plain = (code: string) => ({ ...train(code, [5, 5, 5, 5]), milestone_code: null });
    const next = (code: string, release_train_code: string) => ({ sprint_code: code, name: code, release_train_code, waterfall_task_code: null });
    llm.answers.push({
      summary: "", release_trains: [plain("ART-1"), plain("ART-2")],
      sprints: [next("SPR-1", "ART-1"), next("SPR-2", "ART-1"), next("SPR-3", "ART-2")],
      assignments: [{ work_item_code: "TSK-1", release_train_code: "ART-2", sprint_code: "SPR-3" }],
    });
    const proposal = await proposeReleaseTrainsAndSprints({ projectId });
    expect(proposal.sprints.map((s) => [s.startDate, s.endDate, s.waterfallTaskCode, s.milestoneCode])).toEqual([
      ["2030-01-06", "2030-01-19", null, null], ["2030-01-20", "2030-02-02", null, null], ["2030-02-03", "2030-02-16", null, null],
    ]);
    expect(await applyReleaseTrainPlan({ projectId, plan: proposal })).toMatchObject({ releaseTrains: 2, sprints: 3, workItems: 1 });
  });

  it("refuses a proposal that still names unknown codes after a retry", async () => {
    const { projectId } = await plannedProject();
    const bad = {
      summary: "", release_trains: [train("ART-1", [1, 1, 1, 1])], sprints: [],
      assignments: [{ work_item_code: "US-404", release_train_code: "ART-1", sprint_code: null }],
    };
    llm.answers.push(bad, bad);
    await expect(proposeReleaseTrainsAndSprints({ projectId })).rejects.toMatchObject({ code: "ai_invalid_proposal" });
    await expect(proposeReleaseTrainsAndSprints({ projectId: (await newProject()).projectId })).rejects.toMatchObject({ code: "nothing_to_plan" });
  });
});

const briefingAnswer = (...codes: string[]) => ({
  next_actions: codes.map((work_item_code) => ({ work_item_code, next_action: `Do ${work_item_code}` })),
  standup: { yesterday: "Y", today: "T", blockers: "B" },
});

describe("projectAssistant", () => {
  it("answers from the project, hides names from the model and refuses invented dates", async () => {
    const { projectId } = await plannedProject();
    const app = await buildApp({ allowDevAuth: true });
    const ask = (user: string) => app.inject({
      method: "POST", url: `/api/projects/${projectId}/agents/assistant/ask`, headers: { "x-user-id": user },
      payload: { conversationHistory: [{ role: "user", content: "Who works on US-1, and when is it due?" }] },
    });
    llm.answers.push({ answer: "[PERSON_1] works on US-1, due 2027-02-24.", changes: [] });
    const good = await ask(devUserId);
    expect(good.statusCode).toBe(200);
    expect(good.json().answer).toMatch(/^(Petra Manager|Dana Developer) works on US-1, due 2027-02-24\.$/);
    expect(llm.calls[0]!.modelId).toBe("fast-model");
    expect(llm.calls[0]!.prompt).toContain("US-2");
    expect(llm.calls[0]!.prompt).not.toMatch(/Petra|Dana/);

    const invention = { answer: "It is due 2031-01-01.", changes: [] };
    llm.answers.push(invention, invention);
    const invented = await ask(devUserId);
    expect([invented.statusCode, invented.json().error]).toEqual([502, "ai_unreliable_answer"]);
    expect((await ask("00000000-0000-4000-8000-000000000000")).statusCode).toBe(403);
    await app.close();
  });
});

describe("changes the assistant proposes", () => {
  it("knows the card in view, checks each change and makes none itself", async () => {
    const { projectId } = await plannedProject();
    const app = await buildApp({ allowDevAuth: true });
    const ask = (user: string, content: string) => app.inject({
      method: "POST", url: `/api/projects/${projectId}/agents/assistant/ask`, headers: { "x-user-id": user },
      payload: { conversationHistory: [{ role: "user", content }], page: { view: "Card", code: "US-2" } },
    });
    const items = () => db.select().from(workItems).where(eq(workItems.projectId, projectId)).orderBy(workItems.externalCode);
    const before = await items();
    const field = (name: string, value: string) => ({ name, value });
    const edit = (...fields: object[]) => ({ answer: "I propose this.", changes: [{ action: "update_card", code: "US-2", fields }] });

    // The first answer names a sprint that does not exist, so the model has to correct it.
    llm.answers.push(edit(field("sprint_code", "SPR-9")), {
      answer: "I propose this.",
      changes: [
        { action: "update_card", code: "US-2", fields: [field("story_points", "5"), field("type", "task"), field("remaining_hours", "6"), field("assignee", "Petra Manager"), field("description", "")] },
        { action: "add_sprint", code: "", fields: [field("name", "Extra")] },
        { action: "update_card", code: "US-1", fields: [field("sprint_code", "SPR-2")] },
      ],
    });
    const good = await ask(adminUserId, "Make this 5 points, give it to Petra Manager and add a sprint for US-1");
    expect(good.statusCode).toBe(200);
    expect(good.json().changes).toEqual([
      { action: "update_card", code: "US-2", changes: { story_points: 5, type: "task", fields: { remaining_hours: 6 }, assignee_member_id: expect.any(String), description: null } },
      { action: "add_sprint", changes: { name: "Extra" } },
      { action: "update_card", code: "US-1", changes: { sprint_code: "SPR-2" } },
    ]);
    expect(llm.calls[0]!.prompt).toContain("US-1 blocks US-2");
    expect(llm.calls[0]!.prompt).toContain("severity: Severity, one of Critical");
    expect(llm.calls[1]!.prompt).toContain("no sprint SPR-9");
    expect(await items()).toEqual(before);

    // The developer may only view, and nobody gave a start date.
    llm.answers.push(edit(field("title", "Mine")), edit(field("title", "Mine")));
    expect((await ask(devUserId, "Rename this")).json().error).toBe("ai_unreliable_answer");
    const guess = { answer: "Done.", changes: [{ action: "schedule_sprints", code: "", fields: [field("first_start_date", "2027-02-11")] }] };
    llm.answers.push(guess, guess);
    expect((await ask(adminUserId, "Reschedule the sprints")).statusCode).toBe(502);
    llm.answers.push(guess);
    expect((await ask(adminUserId, "Start the first sprint on 11 February 2027")).json().changes).toEqual([{ action: "schedule_sprints", first_start_date: "2027-02-11" }]);
    await app.close();
  });
});

describe("retrospective draft", () => {
  it("drafts from the sprint, refuses invented cards and saves nothing", async () => {
    const { projectId } = await plannedProject();
    const app = await buildApp({ allowDevAuth: true });
    const url = `/api/projects/${projectId}/sprints/SPR-1/ceremonies`;
    const draft = (user: string) => app.inject({ method: "POST", url: `${url}/ai-draft`, headers: { "x-user-id": user } });
    const read = async () => (await app.inject({ url, headers: { "x-user-id": adminUserId } })).json();
    const before = await read();
    const answer = (code: string) => ({ went_well: [`${code} is under way`, "The goal was clear"], needs_improvement: [], action_items: [" Split large cards "] });

    expect((await draft(devUserId)).statusCode).toBe(403);
    expect(llm.calls).toHaveLength(0);
    llm.answers.push(answer("US-99"), answer("US-1"));
    const good = await draft(adminUserId);
    expect(good.statusCode).toBe(200);
    expect(good.json()).toEqual({ wentWell: "- US-1 is under way\n- The goal was clear", needsImprovement: "", actionItems: ["Split large cards"] });
    expect(llm.calls[1]!.prompt).toContain("US-99 is not a card of this sprint");
    expect(llm.calls[0]!.modelId).toBe("fast-model");
    expect(llm.calls[0]!.prompt).not.toMatch(/Petra|Dana/);

    llm.answers.push(answer("US-99"), answer("US-99"));
    expect((await draft(adminUserId)).json().error).toBe("ai_unreliable_answer");
    expect(await read()).toEqual(before);
    await app.close();
  });
});

describe("dailyTriage", () => {
  it("puts paid-milestone work first and flags a stalled blocker", async () => {
    const { projectId, devMemberId } = await plannedProject();
    llm.answers.push(briefingAnswer("US-2", "TSK-1"));
    const briefing = await generateMemberDailyBriefing({ projectId, projectMemberId: devMemberId, today: "2027-02-20" });
    expect(llm.calls[0]!.modelId).toBe("fast-model");
    expect(briefing.currentSprint).toMatchObject({ code: "SPR-1" });
    expect(briefing.topPriorities).toMatchObject([
      { workItemCode: "US-2", isOverdue: false, nextAction: "Do US-2", milestoneImpact: ["Blocks Paid Deliverable MS-2", "Blocks Critical Path WF-2"] },
      { workItemCode: "TSK-1", milestoneImpact: [] },
    ]);
    expect(briefing.blockerAlerts).toMatchObject([{ workItemCode: "US-2", blockedByCode: "US-1", severity: "waiting" }]);
    expect(briefing.standupSummary).toEqual({ yesterday: "Y", today: "T", blockers: "B" });

    llm.answers.push(briefingAnswer("US-2", "TSK-1"));
    const later = await generateMemberDailyBriefing({ projectId, projectMemberId: devMemberId, today: "2027-02-26" });
    expect(later.topPriorities[0]).toMatchObject({ workItemCode: "US-2", isOverdue: true });
    expect(later.blockerAlerts).toMatchObject([{ blockedByCode: "US-1", severity: "stalled" }]);

    await db.update(workItems).set({ status: "done" })
      .where(and(eq(workItems.projectId, projectId), eq(workItems.externalCode, "US-1")));
    llm.answers.push(briefingAnswer("US-2", "TSK-1"));
    expect((await generateMemberDailyBriefing({ projectId, projectMemberId: devMemberId, today: "2027-02-26" })).blockerAlerts).toEqual([]);
  });

  it("does not call the model when nothing is assigned, or accept another project's member", async () => {
    const [first, second] = [await newProject(), await newProject()];
    const briefing = await generateMemberDailyBriefing({ projectId: first.projectId, projectMemberId: first.devMemberId });
    expect(briefing.topPriorities).toEqual([]);
    expect(llm.calls).toEqual([]);
    await expect(generateMemberDailyBriefing({ projectId: first.projectId, projectMemberId: second.devMemberId }))
      .rejects.toMatchObject({ code: "member_not_found" });
  });
});

describe("agent routes", () => {
  it("checks permissions and hides provider errors", async () => {
    const app = await buildApp({ allowDevAuth: true });
    const { projectId, adminMemberId, devMemberId } = await plannedProject();
    const base = `/api/projects/${projectId}`;
    const post = (path: string, user: string, payload: object = {}) =>
      app.inject({ method: "POST", url: `${base}/agents/${path}`, headers: { "x-user-id": user }, payload });
    const triage = (memberId: string, user: string) =>
      app.inject({ url: `${base}/members/${memberId}/daily-triage`, headers: { "x-user-id": user } });

    for (const path of ["coach/step", "coach/commit", "excel/suggest-repairs", "planning/propose-trains"]) {
      expect((await post(path, devUserId)).statusCode).toBe(403);
    }
    expect((await triage(adminMemberId, devUserId)).statusCode).toBe(403);
    llm.answers.push(briefingAnswer("US-2", "TSK-1"), briefingAnswer("US-2", "TSK-1"));
    expect((await triage(devMemberId, devUserId)).statusCode).toBe(200);
    expect((await triage(devMemberId, adminUserId)).statusCode).toBe(200);

    llm.answers.push(coachAnswer());
    expect((await post("coach/step", adminUserId, { conversationHistory: history })).statusCode).toBe(200);
    expect((await post("coach/step", adminUserId, { conversationHistory: [] })).statusCode).toBe(400);
    expect((await post("coach/commit", adminUserId, { draftWorkbook: {} })).statusCode).toBe(422);
    expect((await post("excel/suggest-repairs", adminUserId, {})).statusCode).toBe(400);

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    llm.answers.push({ not: "the schema" });
    const failed = await post("planning/propose-trains", adminUserId);
    expect(failed.statusCode).toBe(502);
    expect(failed.json()).toEqual({ error: "ai_failed", message: "The AI model did not return a usable answer. Try again." });

    llm.cutOff = true;
    llm.answers.push(coachAnswer());
    const cutOff = await post("coach/step", adminUserId, { conversationHistory: history });
    llm.cutOff = false;
    expect(cutOff.statusCode).toBe(502);
    expect(cutOff.json()).toMatchObject({ error: "ai_answer_too_long" });
    expect(log).toHaveBeenCalledWith(expect.stringContaining("finish reason: length"));
    log.mockRestore();
    await app.close();
  });
});
