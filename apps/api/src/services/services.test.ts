import { readFile } from "node:fs/promises";
import {
  db, dependencies, eq, milestones, organizations, pool, projectRoles, projects,
  sprints, systemModelRegistry, systemTemplates, users, waterfallTasks, workItems,
} from "@hybrid-pm/db";
import { type AiCapability, type ProjectAiConfig, resolveModelForCapability } from "@hybrid-pm/shared";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { createAiModelClient } from "./aiClient.js";
import { generateExcelTemplateBuffer, parseAndImportExcelWorkbook, SHEETS } from "./excelIngestion.js";
import {
  blockProjectMember, inviteOrUpdateProjectMember, updateProjectAiConfig, updateProjectKanbanConfig,
  updateProjectRolePermissions,
} from "./projectGovernance.js";
import { provisionProject } from "./projectProvisioner.js";

type Routing = ProjectAiConfig["routing"];
const presets: Record<"balanced" | "high_precision" | "cost_optimized", Routing> = {
  balanced: { ingestion_validation: "fast_tier", project_architect: "frontier_tier", planning_auditor: "reasoning_tier", daily_assistant: "fast_tier" },
  high_precision: { ingestion_validation: "reasoning_tier", project_architect: "frontier_tier", planning_auditor: "frontier_tier", daily_assistant: "reasoning_tier" },
  cost_optimized: { ingestion_validation: "fast_tier", project_architect: "reasoning_tier", planning_auditor: "reasoning_tier", daily_assistant: "fast_tier" },
};
const guardrails = { allowByok: false, redactPiiBeforeLlm: true };

let sysadminUserId: string;
let adminUserId: string;
let outsiderId: string;
let organizationId: string;
let projectCount = 0;

const newProject = (overrides: Partial<Parameters<typeof provisionProject>[0]> = {}) =>
  provisionProject({
    sysadminUserId, organizationId, name: "Project", code: `P${++projectCount}`, initialProjectAdminUserId: adminUserId,
    ...overrides,
  });

beforeAll(async () => {
  // Guards against ever running on a real database.
  const { rows } = await pool.query("select current_database() as name");
  if (!rows[0].name.startsWith("hybrid_pm_test_")) throw new Error(`Refusing to test on "${rows[0].name}"`);

  const people = await db.insert(users).values([
    { email: "sys@test.local", name: "Sys", isSystemAdmin: true },
    { email: "Admin@test.local", name: "Admin" },
    { email: "outsider@test.local", name: "Outsider" },
  ]).returning();
  [sysadminUserId, adminUserId, outsiderId] = people.map((p) => p.id) as [string, string, string];
  const [org] = await db.insert(organizations).values({ name: "Org", slug: "org" }).returning();
  organizationId = org!.id;
  await db.insert(systemModelRegistry).values([
    { tierKey: "fast_tier", provider: "google", modelId: "test-fast", maxTokens: 1, isDefault: true },
    { tierKey: "reasoning_tier", provider: "openai", modelId: "test-reasoning", maxTokens: 2, isDefault: true },
    { tierKey: "frontier_tier", provider: "anthropic", modelId: "test-frontier", maxTokens: 3, isDefault: true },
  ]);
  await db.insert(systemTemplates).values([
    {
      type: "roles", key: "default", name: "Roles", isDefault: true,
      configJson: { roles: [
        { key: "project_admin", name: "Admin", permissions: ["project:configure"], isProjectAdmin: true },
        { key: "planner", name: "Planner", permissions: ["plan:edit"] },
        { key: "developer", name: "Developer", permissions: ["project:view"], ticketPermissions: { task: ["change_status"] } },
      ] },
    },
    { type: "kanban", key: "default", name: "Kanban", isDefault: true, configJson: { columns: [{ key: "todo", name: "To Do" }, { key: "done", name: "Done" }] } },
    { type: "methodology", key: "default", name: "Hybrid", isDefault: true, configJson: { approach: "hybrid", planningLayers: ["waterfall", "sprint"] } },
    ...Object.entries(presets).map(([preset, routing]) => ({
      type: "ai_preset" as const, key: preset, name: preset, isDefault: preset === "balanced", configJson: { preset, routing, guardrails },
    })),
  ]);
});
afterAll(() => pool.end());

describe("model routing", () => {
  it.each(Object.keys(presets) as (keyof typeof presets)[])("resolves every capability for the %s preset", async (key) => {
    const [template] = await db.select().from(systemTemplates).where(eq(systemTemplates.key, key));
    const { project } = await newProject({ templateIds: { aiPreset: template!.id } });
    const registryRows = await db.select().from(systemModelRegistry);
    for (const [capability, tier] of Object.entries(presets[key]) as [AiCapability, string][]) {
      const resolved = resolveModelForCapability({ projectAiConfig: project.aiConfigJson, capability, registryRows });
      const expected = registryRows.find((r) => r.tierKey === tier)!;
      expect(resolved).toEqual({
        tierKey: tier, provider: expected.provider, modelId: expected.modelId, maxTokens: expected.maxTokens,
      });
      expect(createAiModelClient(resolved)).toMatchObject({ modelId: expected.modelId, provider: expect.stringContaining(expected.provider) });
    }
  });

  it("rejects an unsupported provider", () => {
    expect(() => createAiModelClient({ provider: "nope", modelId: "x" })).toThrow(/Unsupported AI provider "nope"/);
  });
});

describe("provisionProject", () => {
  it("copies the templates, and later template changes do not reach the project", async () => {
    const { project, roles, adminMember } = await newProject();
    expect(project).toMatchObject({
      sprintCadenceDays: 14,
      workflowConfigJson: { columns: [{ key: "todo" }, { key: "done" }], methodology: { approach: "hybrid" } },
      aiConfigJson: { preset: "balanced" },
    });
    expect(roles).toHaveLength(3);
    expect(adminMember).toMatchObject({ userId: adminUserId, status: "active", projectRoleId: roles.find((r) => r.isProjectAdmin)!.id });

    const readProject = async () => ({
      project: await db.select().from(projects).where(eq(projects.id, project.id)),
      roles: await db.select().from(projectRoles).where(eq(projectRoles.projectId, project.id)).orderBy(projectRoles.key),
    });
    const before = await readProject();
    const templates = await db.select().from(systemTemplates);
    try {
      await db.update(systemTemplates).set({ configJson: { changed: true } });
      expect(await readProject()).toEqual(before);
    } finally {
      for (const { id, configJson } of templates) {
        await db.update(systemTemplates).set({ configJson }).where(eq(systemTemplates.id, id));
      }
    }
  });

  it("rejects non-admins, inactive organizations, duplicate codes and templates of the wrong type", async () => {
    await expect(newProject({ sysadminUserId: adminUserId })).rejects.toMatchObject({ code: "not_system_admin" });
    const [suspended] = await db.insert(organizations).values({ name: "S", slug: "s", status: "suspended" }).returning();
    await expect(newProject({ organizationId: suspended!.id })).rejects.toMatchObject({ code: "organization_inactive" });
    const { project } = await newProject();
    await expect(newProject({ code: project.code })).rejects.toMatchObject({ code: "project_code_taken" });
    const [kanban] = await db.select().from(systemTemplates).where(eq(systemTemplates.type, "kanban"));
    await expect(newProject({ templateIds: { roles: kanban!.id } })).rejects.toMatchObject({ code: "template_not_found" });
  });

  it("leaves nothing behind when a later step fails", async () => {
    const [bad] = await db.insert(systemTemplates)
      .values({ type: "roles", key: "no-admin", name: "Bad", configJson: { roles: [{ key: "a", name: "A", permissions: [] }] } })
      .returning();
    await expect(newProject({ code: "ROLLBACK", templateIds: { roles: bad!.id } })).rejects.toMatchObject({ code: "invalid_template" });
    expect(await db.select().from(projects).where(eq(projects.code, "ROLLBACK"))).toEqual([]);
  });
});

describe("project governance", () => {
  it("only lets an active Project Admin of that project make changes", async () => {
    const { project, roles } = await newProject();
    const other = await newProject({ initialProjectAdminUserId: outsiderId });
    const developer = roles.find((r) => r.key === "developer")!;
    const { userId: developerId } = await inviteOrUpdateProjectMember({
      actingUserId: adminUserId, projectId: project.id, email: "dev@test.local", projectRoleId: developer.id, status: "active",
    });
    for (const actingUserId of [outsiderId, developerId, sysadminUserId]) {
      const action = { actingUserId, projectId: project.id };
      const attempts = [
        inviteOrUpdateProjectMember({ ...action, email: "x@test.local", projectRoleId: developer.id }),
        blockProjectMember({ ...action, memberId: developerId }),
        updateProjectRolePermissions({ ...action, projectRoleId: developer.id, permissions: [] }),
        updateProjectKanbanConfig({ ...action, kanbanConfig: { columns: [{ key: "a", name: "A" }] } }),
        updateProjectAiConfig({ ...action, aiConfig: { preset: "custom" } }),
      ];
      for (const result of await Promise.allSettled(attempts)) {
        expect(result).toMatchObject({ status: "rejected", reason: { statusCode: 403 } });
      }
    }
    // An admin cannot reach into another project through ids.
    const action = { actingUserId: adminUserId, projectId: project.id };
    await expect(updateProjectRolePermissions({ ...action, projectRoleId: other.roles[0]!.id, permissions: [] }))
      .rejects.toMatchObject({ code: "role_not_found" });
    await expect(blockProjectMember({ ...action, memberId: other.adminMember.id })).rejects.toMatchObject({ code: "member_not_found" });
  });

  it("invites, updates and blocks members, and keeps one active admin", async () => {
    const { project, roles, adminMember } = await newProject();
    const action = { actingUserId: adminUserId, projectId: project.id };
    const [adminRole, developer] = ["project_admin", "developer"].map((k) => roles.find((r) => r.key === k)!);
    const invite = { ...action, email: " New@Test.local ", projectRoleId: developer!.id };
    const invited = await inviteOrUpdateProjectMember(invite);
    expect(invited.status).toBe("invited");
    await expect(blockProjectMember({ ...action, memberId: adminMember.id })).rejects.toMatchObject({ code: "last_project_admin" });
    await expect(inviteOrUpdateProjectMember({ ...action, email: "admin@test.local", projectRoleId: developer!.id }))
      .rejects.toMatchObject({ code: "last_project_admin" });

    expect((await blockProjectMember({ ...action, memberId: invited.id })).status).toBe("blocked");
    const updated = await inviteOrUpdateProjectMember({ ...invite, projectRoleId: adminRole!.id });
    expect(updated).toMatchObject({ id: invited.id, status: "blocked", projectRoleId: adminRole!.id });
    await inviteOrUpdateProjectMember({ ...invite, projectRoleId: adminRole!.id, status: "active" });
    expect((await blockProjectMember({ ...action, memberId: adminMember.id })).status).toBe("blocked");
    await expect(updateProjectAiConfig({ ...action, aiConfig: {} })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("merges AI config changes and rejects model names", async () => {
    const { project } = await newProject();
    const action = { actingUserId: adminUserId, projectId: project.id };
    const config = await updateProjectAiConfig({ ...action, aiConfig: { routing: { daily_assistant: "frontier_tier" } } });
    expect(config).toEqual({ preset: "custom", routing: { ...presets.balanced, daily_assistant: "frontier_tier" }, guardrails });
    await expect(updateProjectAiConfig({ ...action, aiConfig: { routing: { daily_assistant: "a-model" as never } } }))
      .rejects.toMatchObject({ statusCode: 400 });
  });
});

/** Edits the generated template: the callback gets each sheet by its key. */
async function workbookWith(edit: (sheet: (key: string) => ExcelJS.Worksheet) => void): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load((await generateExcelTemplateBuffer()) as unknown as ExcelJS.Buffer);
  edit((key) => workbook.getWorksheet(SHEETS.find((s) => s.key === key)!.name)!);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
const put = (sheet: ExcelJS.Worksheet, rowNumber: number, cells: Record<string, ExcelJS.CellValue>) => {
  const columns = SHEETS.find((s) => s.name === sheet.name)!.columns;
  for (const [column, value] of Object.entries(cells)) {
    sheet.getCell(rowNumber, columns.indexOf(column) + 1).value = value;
  }
};
const countRows = async (projectId: string) => (await db.select().from(milestones).where(eq(milestones.projectId, projectId))).length;

describe("Excel import", () => {
  it("round-trips the generated template", async () => {
    const { project } = await newProject();
    const result = await parseAndImportExcelWorkbook({ projectId: project.id, fileBuffer: await generateExcelTemplateBuffer() });
    expect(result).toMatchObject({
      ok: true,
      imported: { milestones: 1, waterfallTasks: 1, releaseTrains: 1, sprints: 1, workItems: 1, dependencies: 0 },
      criticalPath: ["T-001"], projectDurationDays: 54, scheduleWarnings: [],
      assigneeWarnings: [{ sheet: "5_Agile_Work_Items", rowNumber: 2, field: "assignee_email" }],
    });
    const [milestone] = await db.select().from(milestones).where(eq(milestones.projectId, project.id));
    expect(milestone).toMatchObject({
      organizationId, plannedDate: "2027-03-31", isPaidDeliverable: true, paymentAmount: "50000.00", derivedCompletionDate: "2027-03-26",
    });
    const [task] = await db.select().from(waterfallTasks).where(eq(waterfallTasks.projectId, project.id));
    expect(task).toMatchObject({ milestoneId: milestone!.id, plannedStart: "2027-02-01", isCriticalPath: true });
    const [sprint] = await db.select().from(sprints).where(eq(sprints.projectId, project.id));
    const [item] = await db.select().from(workItems).where(eq(workItems.projectId, project.id));
    expect(item).toMatchObject({
      sprintId: sprint!.id, waterfallTaskId: task!.id, status: "todo", assigneeId: null,
      derivedStartDate: "2027-02-01", derivedDueDate: "2027-02-14",
    });
  });

  it("imports hierarchies, dependencies, assignees and rich cell types, and reports collisions", async () => {
    const { project } = await newProject();
    const fileBuffer = await workbookWith((sheet) => {
      const tasks = sheet("waterfall_tasks");
      // The child is listed before its parent, and duration is left to the engine.
      put(tasks, 4, { waterfall_task_code: "T-003", name: "Child", milestone_code: "M-001", parent_code: "T-002", planned_start: "2027-03-27", planned_end: "2027-04-02", blocked_by_codes: "T-001, T-001" });
      put(tasks, 5, { waterfall_task_code: "T-002", name: "Parent", milestone_code: "M-001", planned_start: "2027-03-27", planned_end: "2027-03-30" });
      const items = sheet("work_items");
      put(items, 2, { assignee_email: { text: "ADMIN@test.local", hyperlink: "mailto:admin@test.local" } });
      put(items, 3, { work_item_code: 101, type: "task", title: { richText: [{ text: "Rich " }, { text: "title" }] }, parent_code: "US-001", story_points: { formula: "1+2", result: 3 }, status: "done", blocked_by_codes: "US-001,T-001" });
    });
    const result = await parseAndImportExcelWorkbook({ projectId: project.id, fileBuffer });
    expect(result).toMatchObject({
      ok: true, imported: { waterfallTasks: 3, workItems: 2, dependencies: 3 },
      criticalPath: ["T-001", "T-003"], projectDurationDays: 61, assigneeWarnings: [],
      scheduleWarnings: [{ entityType: "waterfall_task", entityCode: "T-003", limitCode: "M-001", overrunDays: 2 }],
    });
    if (result.ok) expect(result.scheduleWarnings[0]!.message).toContain('"T-003" ends 2027-04-02');

    const items = await db.select().from(workItems).where(eq(workItems.projectId, project.id));
    const story = items.find((i) => i.externalCode === "US-001")!;
    expect(story.assigneeId).toBe(adminUserId);
    const task = items.find((i) => i.externalCode === "101")!;
    expect(task).toMatchObject({ title: "Rich title", parentId: story.id, storyPoints: 3, status: "done", derivedDueDate: null });
    const edges = await db.select().from(dependencies).where(eq(dependencies.targetId, task.id));
    expect(edges.map((e) => e.sourceType).sort()).toEqual(["waterfall_task", "work_item"]);
    const [milestone] = await db.select().from(milestones).where(eq(milestones.projectId, project.id));
    expect(milestone!.derivedCompletionDate).toBe("2027-04-02");
  });

  it("reports row-level errors with Excel row numbers and writes nothing", async () => {
    const { project } = await newProject();
    const fileBuffer = await workbookWith((sheet) => {
      // Row 3 stays blank, so list positions and Excel rows differ.
      put(sheet("milestones"), 4, { milestone_code: "M-002", planned_date: "31/03/2027", payment_amount: { error: "#REF!" } });
      put(sheet("work_items"), 2, { type: "saga" });
    });
    const result = await parseAndImportExcelWorkbook({ projectId: project.id, fileBuffer });
    if (result.ok || result.reason !== "validation") throw new Error("Expected validation errors");
    expect(result.errors.map(({ sheet, rowNumber, field }) => `${sheet} ${rowNumber} ${field}`).sort()).toEqual([
      "1_Milestones 4 name", "1_Milestones 4 payment_amount", "1_Milestones 4 planned_date", "5_Agile_Work_Items 2 type",
    ]);
    expect(result.errors.find((e) => e.field === "name")!.message).toBe("A value is required");
    expect(result.errors.find((e) => e.field === "payment_amount")!.message).toContain("#REF!");
    expect(await countRows(project.id)).toBe(0);
  });

  it("reports missing sheets and columns, unknown references and unknown statuses", async () => {
    const { project } = await newProject();
    const errorsFor = async (edit: Parameters<typeof workbookWith>[0]) => {
      const result = await parseAndImportExcelWorkbook({ projectId: project.id, fileBuffer: await workbookWith(edit) });
      return !result.ok && result.reason === "validation" ? result.errors : [];
    };
    expect(await errorsFor((s) => { s("sprints").name = "Renamed"; }))
      .toEqual([expect.objectContaining({ sheet: "4_Sprints", rowNumber: null })]);
    expect(await errorsFor((s) => { s("sprints").getCell("A1").value = "typo"; }))
      .toEqual([expect.objectContaining({ sheet: "4_Sprints", rowNumber: 1, field: "sprint_code" })]);
    expect(await errorsFor((s) => put(s("sprints"), 2, { release_train_code: "NOPE" })))
      .toEqual([expect.objectContaining({ sheet: "4_Sprints", rowNumber: 2, field: "release_train_code" })]);
    expect(await errorsFor((s) => put(s("work_items"), 2, { status: "backlog" })))
      .toEqual([expect.objectContaining({ rowNumber: 2, field: "status" })]);
    await expect(parseAndImportExcelWorkbook({ projectId: project.id, fileBuffer: Buffer.from("not a zip") }))
      .rejects.toMatchObject({ code: "invalid_file" });
    expect(await countRows(project.id)).toBe(0);
  });

  it("rejects dependency and hierarchy cycles with the exact path", async () => {
    const { project } = await newProject();
    const cycleFor = async (edit: Parameters<typeof workbookWith>[0]) => {
      const result = await parseAndImportExcelWorkbook({ projectId: project.id, fileBuffer: await workbookWith(edit) });
      return !result.ok && result.reason === "dependency_cycle" ? result.cyclePath : undefined;
    };
    const task = { name: "T", milestone_code: "M-001", planned_start: "2027-02-01", planned_end: "2027-02-02" };
    expect(await cycleFor((s) => {
      put(s("waterfall_tasks"), 2, { blocked_by_codes: "T-002" });
      put(s("waterfall_tasks"), 3, { ...task, waterfall_task_code: "T-002", blocked_by_codes: "US-001" });
      put(s("work_items"), 2, { blocked_by_codes: "T-001" });
    })).toEqual(["T-002", "T-001", "US-001", "T-002"]);
    expect(await cycleFor((s) => {
      put(s("waterfall_tasks"), 2, { parent_code: "T-002" });
      put(s("waterfall_tasks"), 3, { ...task, waterfall_task_code: "T-002", parent_code: "T-001" });
    })).toHaveLength(3);
    expect(await cycleFor((s) => {
      put(s("work_items"), 2, { parent_code: "W2" });
      put(s("work_items"), 3, { work_item_code: "W2", type: "task", title: "W", parent_code: "US-001" });
    })).toHaveLength(3);
    expect(await countRows(project.id)).toBe(0);
  });

  it("refuses to import the same codes twice, but allows them in another project", async () => {
    const [first, second] = [await newProject(), await newProject()];
    const fileBuffer = await generateExcelTemplateBuffer();
    const run = (projectId: string) => parseAndImportExcelWorkbook({ projectId, fileBuffer });
    expect((await run(first.project.id)).ok).toBe(true);
    const again = await run(first.project.id);
    if (again.ok || again.reason !== "validation") throw new Error("Expected validation errors");
    expect(again.errors).toHaveLength(5);
    expect(again.errors[0]!.message).toContain("already exists");
    expect(await countRows(first.project.id)).toBe(1);
    expect((await run(second.project.id)).ok).toBe(true);
  });

  it("keeps the committed template in step with the schemas", async () => {
    const workbook = new ExcelJS.Workbook();
    const file = await readFile(new URL("../../../../templates/Project_Import_Template.xlsx", import.meta.url));
    await workbook.xlsx.load(file as unknown as ExcelJS.Buffer);
    expect(workbook.worksheets.map((s) => s.name)).toEqual(SHEETS.map((s) => s.name));
    for (const { name, columns } of SHEETS) {
      expect((workbook.getWorksheet(name)!.getRow(1).values as unknown[]).slice(1)).toEqual(columns);
    }
  });
});

describe("HTTP API", () => {
  const upload = (file: Buffer) => {
    const boundary = "----test";
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="plan.xlsx"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      file,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    return { payload, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
  };

  it("takes a project from creation to import", async () => {
    const app = await buildApp({ allowDevAuth: true });
    const asSys = { "x-user-id": sysadminUserId };
    const asAdmin = { "x-user-id": adminUserId };
    expect((await app.inject("/health")).json()).toEqual({ status: "ok" });

    const org = await app.inject({ method: "POST", url: "/api/sysadmin/organizations", headers: asSys, payload: { name: "Acme", slug: "acme" } });
    expect(org.statusCode).toBe(201);
    const created = await app.inject({
      method: "POST", url: "/api/sysadmin/projects", headers: asSys,
      payload: { organizationId: org.json().id, name: "Portal", code: "PORTAL", initialProjectAdminUserId: adminUserId },
    });
    expect(created.statusCode).toBe(201);
    const base = `/api/projects/${created.json().project.id}`;

    const template = await app.inject("/api/templates/excel");
    expect(template.headers["content-disposition"]).toContain("Project_Import_Template.xlsx");
    const { payload, headers } = upload(template.rawPayload);
    const importAs = (user: Record<string, string>) =>
      app.inject({ method: "POST", url: `${base}/import-excel`, headers: { ...headers, ...user }, payload });
    expect((await importAs({ "x-user-id": outsiderId })).statusCode).toBe(403);
    expect((await importAs(asAdmin)).statusCode).toBe(201);
    expect((await importAs(asAdmin)).statusCode).toBe(422);

    const patch = await app.inject({ method: "PATCH", url: `${base}/ai-config`, headers: asAdmin, payload: { guardrails: { allowByok: true } } });
    expect(patch.json()).toMatchObject({ preset: "balanced", guardrails: { allowByok: true, redactPiiBeforeLlm: true } });
    const badPatch = await app.inject({ method: "PATCH", url: `${base}/ai-config`, headers: asAdmin, payload: { model: "x" } });
    expect(badPatch.statusCode).toBe(400);
    await app.close();
  });

  it("lets members with plan:edit import, but not other members", async () => {
    const app = await buildApp({ allowDevAuth: true });
    const { project, roles } = await newProject();
    const statusFor = async (key: string) => {
      const { userId } = await inviteOrUpdateProjectMember({
        actingUserId: adminUserId, projectId: project.id, email: `${key}@test.local`, status: "active",
        projectRoleId: roles.find((r) => r.key === key)!.id,
      });
      const { payload, headers } = upload(await generateExcelTemplateBuffer());
      const url = `/api/projects/${project.id}/import-excel`;
      return (await app.inject({ method: "POST", url, headers: { ...headers, "x-user-id": userId }, payload })).statusCode;
    };
    expect(await statusFor("developer")).toBe(403);
    expect(await statusFor("planner")).toBe(201);
    await app.close();
  });

  it("ignores the x-user-id header unless dev auth is on", async () => {
    const app = await buildApp({ allowDevAuth: false });
    const response = await app.inject({
      method: "POST", url: "/api/sysadmin/organizations", headers: { "x-user-id": sysadminUserId }, payload: { name: "X", slug: "x" },
    });
    expect(response.statusCode).toBe(401);
    await app.close();
  });
});
