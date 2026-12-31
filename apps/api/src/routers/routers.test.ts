import { db, eq, pool, sprints, systemModelRegistry, systemTemplates, users, workItems } from "@hybrid-pm/db";
import {
  ceremoniesOf, type CurrentUser, fromLegacyPermissions, type DailyBriefing, type ImportResult, type ProjectSettings, type RawSheets, type ReleaseTrainPlan, type SprintCeremonies, type SysadminOverview, type Workspace,
} from "@hybrid-pm/shared";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../app.js";
import { seedDemoProject } from "../services/demoProject.js";

// No test here may reach a real provider, whatever keys .env holds.
vi.mock("../services/aiClient.js", async () => {
  const { MockLanguageModelV4 } = await import("ai/test");
  return {
    SUPPORTED_PROVIDERS: ["anthropic", "openai"],
    createAiModelClient: () => new MockLanguageModelV4({ doGenerate: async () => { throw new Error("offline"); } }),
  };
});

const TODAY = "2027-03-01";
let app: FastifyInstance;
let sysadminId: string;
let people: CurrentUser[];
let projectId: string;

const as = (role: string) => people.find((p) => p.memberships.some((m) => m.roleKey === role))!;
async function call<T>(method: "GET" | "POST" | "PUT" | "PATCH", url: string, userId: string, payload?: object) {
  const response = await app.inject({ method, url, headers: { "x-user-id": userId }, ...(payload && { payload }) });
  return { status: response.statusCode, body: (response.body ? response.json() : null) as T };
}
const workspace = async (role = "project_admin") =>
  (await call<Workspace>("GET", `/api/projects/${projectId}/workspace`, as(role).id)).body;

beforeAll(async () => {
  const { rows } = await pool.query("select current_database() as name");
  if (!rows[0].name.startsWith("hybrid_pm_test_")) throw new Error(`Refusing to test on "${rows[0].name}"`);
  const [sys] = await db.insert(users).values({ email: "sys@test.local", name: "Sys", isSystemAdmin: true }).returning();
  sysadminId = sys!.id;
  const tiers = ["fast_tier", "reasoning_tier", "frontier_tier"] as const;
  await db.insert(systemModelRegistry).values(tiers.map((tierKey) => ({ tierKey, provider: "anthropic", modelId: `m-${tierKey}`, isDefault: true })));
  // Roles as they were before the grid: everyone moves and closes, planners also write.
  const grid = (key: string) => fromLegacyPermissions({ canMove: true, canEdit: key !== "developer" });
  const role = (key: string, permissions: string[], isProjectAdmin = false) => ({ key, name: key, permissions, isProjectAdmin, ticketPermissions: grid(key) });
  const routing = { ingestion_validation: "fast_tier", project_architect: "frontier_tier", planning_auditor: "reasoning_tier", daily_assistant: "fast_tier" };
  await db.insert(systemTemplates).values([
    { type: "roles", key: "default", name: "Roles", isDefault: true, configJson: { roles: [
      role("project_admin", ["project:configure", "plan:edit", "project:view"], true),
      role("project_manager", ["plan:edit", "backlog:edit", "project:view"]),
      role("product_owner", ["backlog:edit", "project:view"]),
      role("developer", ["project:view"]),
    ] } },
    { type: "kanban", key: "default", name: "Kanban", isDefault: true, configJson: { columns: [{ key: "todo", name: "To Do" }] } },
    { type: "methodology", key: "default", name: "Hybrid", isDefault: true, configJson: { approach: "hybrid", planningLayers: ["waterfall"] } },
    { type: "ai_preset", key: "balanced", name: "Balanced", isDefault: true, configJson: { preset: "balanced", routing, guardrails: { allowByok: false, redactPiiBeforeLlm: true } } },
  ]);
  expect(await seedDemoProject(TODAY)).toBe("created");
  expect(await seedDemoProject(TODAY)).toBe("exists");
  app = await buildApp({ allowDevAuth: true });
  people = (await app.inject("/api/dev/users")).json();
  projectId = as("project_admin").memberships[0]!.projectId;
});
afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("people", () => {
  it("lists users for the role switcher only when dev auth is on", async () => {
    expect(people.map((p) => p.memberships[0]?.roleKey)).toEqual(
      [undefined, "project_admin", "project_manager", "product_owner", "developer", "developer"],
    );
    const locked = await buildApp({ allowDevAuth: false });
    expect((await locked.inject("/api/dev/users")).statusCode).toBe(404);
    await locked.close();
    expect((await call<CurrentUser>("GET", "/api/me", as("developer").id)).body).toEqual(as("developer"));
  });
});

describe("system administration", () => {
  it("shows the overview, adds people and changes a tier's model", async () => {
    const { body } = await call<SysadminOverview>("GET", "/api/sysadmin/overview", sysadminId);
    expect(body.organizations[0]!.projects).toMatchObject([{ code: "PORTAL", admins: ["Maya Okafor"], memberCount: 5 }]);
    expect(body.models.map((m) => m.tierKey)).toEqual(["fast_tier", "reasoning_tier", "frontier_tier"]);
    expect((await call("GET", "/api/sysadmin/overview", as("project_admin").id)).status).toBe(403);

    const person = { name: "New", email: "New@test.local" };
    expect(await call("POST", "/api/sysadmin/users", sysadminId, person)).toMatchObject({ status: 201, body: { email: "new@test.local" } });
    expect((await call("POST", "/api/sysadmin/users", sysadminId, person)).status).toBe(409);

    const setModel = (provider: string, modelId: string) =>
      call("PUT", "/api/sysadmin/models/fast_tier", sysadminId, { provider, modelId, maxTokens: 4096 });
    expect((await setModel("openai", "other")).status).toBe(200);
    expect((await setModel("anthropic", "m-fast_tier")).status).toBe(200);
    expect((await setModel("nope", "x")).status).toBe(400);
    const rows = await db.select().from(systemModelRegistry).where(eq(systemModelRegistry.tierKey, "fast_tier"));
    expect(rows.filter((r) => r.isDefault)).toMatchObject([{ modelId: "m-fast_tier", maxTokens: 4096 }]);
    expect(rows).toHaveLength(2);
  });
});

describe("workspace", () => {
  it("returns the plan with impact badges, links and collisions", async () => {
    const plan = await workspace();
    expect(plan.tasks.filter((t) => t.isCriticalPath).map((t) => t.code)).toEqual(["WF-1", "WF-2", "WF-4"]);
    expect(plan.releaseTrains.map((t) => t.code)).toEqual(["ART-1", "ART-2", "ART-3"]);
    expect(plan.workItems.find((i) => i.code === "US-1")!.milestoneImpact).toContain("Blocks Paid Deliverable MS-2");
    expect(plan.workItems.find((i) => i.code === "SPK-1")!.milestoneImpact).toEqual([]);
    expect(plan.workItems.find((i) => i.code === "TSK-3")!.milestoneImpact).toEqual([]);
    expect(plan.links).toContainEqual({
      sourceCode: "TSK-1", sourceType: "work_item", targetCode: "US-1", targetType: "work_item", relationType: "blocks",
    });
    expect(plan.scheduleWarnings).toContainEqual(expect.objectContaining({ entityCode: "SPR-4", limitCode: "WF-2", overrunDays: 2 }));
    expect(plan.milestones.find((m) => m.code === "MS-2")!.paymentAmount).toBe(40000);
    expect((await workspace("developer")).milestones.every((m) => m.paymentAmount === null)).toBe(true);
    expect((await call("GET", `/api/projects/${projectId}/workspace`, sysadminId)).status).toBe(403);
  });

  it("moves work items between the project's own columns", async () => {
    const item = (await workspace()).workItems.find((i) => i.code === "US-3")!;
    const url = `/api/projects/${projectId}/work-items/${item.id}`;
    expect((await call("PATCH", url, as("developer").id, { status: "in_progress" })).status).toBe(200);
    expect((await workspace()).workItems.find((i) => i.code === "US-3")!.status).toBe("in_progress");
    expect((await call("PATCH", url, as("developer").id, { status: "todo" })).status).toBe(400);
  });

  it("still gives a useful briefing when the AI is unavailable", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { memberId } = as("developer").memberships[0]!;
    const { status, body } = await call<DailyBriefing>("GET", `/api/projects/${projectId}/members/${memberId}/daily-triage`, as("developer").id);
    log.mockRestore();
    expect(status).toBe(200);
    expect(body.aiGenerated).toBe(false);
    expect(body.topPriorities[0]!.milestoneImpact).toContain("Blocks Paid Deliverable MS-2");
    expect(body.standupSummary.today).toMatch(/^Working on /);
  });
});

describe("changing a project", () => {
  const change = (role: string, ...changes: object[]) => call<{ message: string }>("POST", `/api/projects/${projectId}/changes`, as(role).id, { changes });

  it("edits a card, with a permission of its own", async () => {
    const before = await workspace();
    const card = before.workItems.find((w) => w.sprintCode && w.type === "user_story")!;
    const edit = { action: "update_card", code: card.code, changes: { title: "Clearer title", story_points: 5, assignee_member_id: as("project_manager").memberships[0]!.memberId, release_train_code: null } };
    expect((await change("developer", edit)).status).toBe(403);
    expect((await change("developer", { ...edit, changes: { status: card.status } })).status).toBe(200);
    expect((await change("product_owner", edit)).status).toBe(200);
    const find = async () => (await workspace()).workItems.find((w) => w.code === card.code)!;
    expect(await find()).toMatchObject({ title: "Clearer title", storyPoints: 5, releaseTrainCode: null, assigneeMemberId: edit.changes.assignee_member_id, sprintCode: card.sprintCode });

    // A Project Admin can take the permission away from one role and give it to another.
    const { roles } = (await call<ProjectSettings>("GET", `/api/projects/${projectId}/settings`, as("project_admin").id)).body;
    const role = roles.find((x) => x.key === "developer")!;
    const permit = (ticketPermissions: object, by = "project_admin", projectRoleId = role.id) =>
      call("PATCH", `/api/projects/${projectId}/governance/ticket-permissions`, as(by).id, { roles: [{ projectRoleId, ticketPermissions }] });
    expect((await permit({}, "project_manager")).status).toBe(403);
    expect((await permit({ user_story: ["fly"] })).status).toBe(400);
    expect((await permit({}, "project_admin", roles.find((x) => x.isProjectAdmin)!.id)).status).toBe(404);
    expect((await permit({ user_story: ["edit", "change_status"], task: ["create", "edit", "change_status"] })).status).toBe(204);
    expect((await workspace("developer")).me.ticketPermissions.user_story).toEqual(["edit", "change_status"]);
    const restore = { title: card.title, release_train_code: card.releaseTrainCode };
    expect((await change("developer", { ...edit, changes: restore })).status).toBe(200);

    // Closing, changing the type and creating are each checked, on every way in.
    const last = before.project.workflow.columns.at(-1)!.key;
    const close = await change("developer", { ...edit, changes: { status: last } });
    expect(close).toMatchObject({ status: 403, body: { message: expect.stringContaining("cannot close stories") } });
    expect((await call("PATCH", `/api/projects/${projectId}/work-items/${card.id}`, as("developer").id, { status: last })).status).toBe(403);
    expect((await change("developer", { ...edit, changes: { type: "epic" } })).status).toBe(403);
    expect((await change("developer", { action: "add_card", card: { type: "bug", title: "No" } })).status).toBe(403);
    expect((await change("developer", { action: "add_card", card: { type: "task", title: "No", status: last } })).status).toBe(403);
    expect((await find()).status).toBe(card.status);
    await permit(role.ticketPermissions);
    expect((await find()).title).toBe(card.title);
  });

  it("makes several changes together, or none", async () => {
    const before = await workspace();
    const train = before.releaseTrains[0]!;
    const rename = { action: "update_release_train", code: train.code, changes: { name: "Renamed train" } };
    const refused = await change("product_owner", rename, { action: "update_sprint", code: "SPR-404", changes: { name: "No" } });
    expect(refused).toMatchObject({ status: 400, body: { message: expect.stringContaining("SPR-404") } });
    expect((await change("developer", rename)).status).toBe(403);
    expect(await workspace()).toEqual(before);
    expect((await change("product_owner", rename)).status).toBe(200);
    expect((await workspace()).releaseTrains.find((t) => t.code === train.code)!.name).toBe("Renamed train");
    await change("product_owner", { ...rename, changes: { name: train.name } });
  });
});

describe("the Definition of Done", () => {
  const save = (role: string, dodPolicy: object) => call<{ message: string }>("PATCH", `/api/projects/${projectId}/governance/dod-policy`, as(role).id, dodPolicy);
  const find = async (code: string) => (await workspace()).workItems.find((w) => w.code === code)!;
  const move = async (role: string, code: string, status: string) =>
    call<{ warnings: string[]; message: string }>("PATCH", `/api/projects/${projectId}/work-items/${(await find(code)).id}`, as(role).id, { status });
  const check = async (role: string, code: string, change: object) =>
    call<{ message: string }>("PATCH", `/api/projects/${projectId}/work-items/${(await find(code)).id}/checklist`, as(role).id, change);
  const claude = async (role: string, changes: object) =>
    (await call<{ result: { isError: boolean; content: { text: string }[] } }>("POST", "/api/mcp", as(role).id, {
      jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "update_work_item", arguments: { project: "portal", code: "US-3", changes } },
    })).body.result;

  it("warns by default, and in strict mode stops everyone but a Project Admin in person", async () => {
    const { project: { workflow } } = await workspace();
    const policy = workflow.dodPolicy!;
    const last = workflow.columns.at(-1)!.key;
    const { status: start, checklist } = await find("US-3");
    expect(checklist.map((i) => i.id)).toContain("story-accepted");

    const warned = await move("developer", "US-3", last);
    expect(warned).toMatchObject({ status: 200, body: { warnings: [expect.stringContaining("4 required checklist items are still open")] } });
    expect((await move("developer", "US-3", start)).body.warnings).toEqual([]);

    expect((await save("project_manager", policy)).status).toBe(403);
    const unknown = { ...policy, baselineRulesByType: { task: [{ id: "x", label: "X", required: true, requiredSignOffRole: "pope" }] } };
    expect((await save("project_admin", unknown)).status).toBe(400);
    expect((await save("project_admin", { ...policy, enforcementMode: "strict" })).status).toBe(204);

    expect(await move("developer", "US-3", last)).toMatchObject({ status: 409, body: { message: expect.stringContaining("The tests pass") } });
    const viaChanges = await call("POST", `/api/projects/${projectId}/changes`, as("product_owner").id, { changes: [{ action: "add_card", card: { type: "task", title: "Done at once", status: last } }] });
    expect(viaChanges.status).toBe(409);
    // Claude connects as the Project Admin here, and still has to meet the Definition of Done.
    const refused = await claude("project_admin", { status: last });
    expect(refused).toMatchObject({ isError: true });
    expect(refused.content[0]!.text).toContain("still open");
    expect((await claude("project_admin", { title: "Update contact details" })).isError).toBe(false);
    expect((await find("US-3")).status).toBe(start);
    expect((await move("project_admin", "US-3", last)).body.warnings).toHaveLength(1);
    await move("project_admin", "US-3", start);

    // Ticking needs the right to verify, and a sign-off needs the role.
    const tick = (itemId: string, completed = true) => ({ action: "tick", itemId, completed });
    expect((await check("developer", "US-3", tick("story-tests"))).status).toBe(403);
    expect(await check("project_manager", "US-3", tick("story-accepted"))).toMatchObject({ status: 403, body: { message: expect.stringContaining("product_owner") } });
    for (const id of ["story-criteria", "story-review", "story-tests"]) expect((await check("project_manager", "US-3", tick(id))).status).toBe(204);
    expect((await check("product_owner", "US-3", tick("story-accepted"))).status).toBe(204);
    expect((await find("US-3")).checklist.find((i) => i.id === "story-accepted")).toMatchObject({ completed: true, completedBy: as("product_owner").name });

    // The card's own items count too.
    expect((await check("developer", "US-3", { action: "add", label: "No", required: true, requiredSignOffRole: null })).status).toBe(403);
    expect((await check("product_owner", "US-3", { action: "add", label: "Legal agrees", required: true, requiredSignOffRole: null })).status).toBe(204);
    expect(await move("developer", "US-3", last)).toMatchObject({ status: 409, body: { message: expect.stringContaining("1 required checklist item is still open: Legal agrees") } });
    expect((await check("product_owner", "US-3", { action: "remove", itemId: "story-tests" })).status).toBe(409);
    const own = (await find("US-3")).checklist.find((i) => i.source === "card_custom")!;
    expect((await check("product_owner", "US-3", tick(own.id))).status).toBe(204);
    expect(await move("developer", "US-3", last)).toMatchObject({ status: 200, body: { warnings: [] } });

    // Puts everything back.
    await move("project_admin", "US-3", start);
    await check("product_owner", "US-3", { action: "remove", itemId: own.id });
    for (const { id } of checklist) await check("project_admin", "US-3", tick(id, false));
    expect((await find("US-3")).checklist).toEqual(checklist);
    expect((await save("project_admin", { ...policy, enforcementMode: "disabled" })).status).toBe(204);
    expect((await move("developer", "US-3", last)).body.warnings).toEqual([]);
    await move("developer", "US-3", start);
    expect((await save("project_admin", policy)).status).toBe(204);
  });
});

describe("card fields", () => {
  const save = (role: string, fields: object) => call("PATCH", `/api/projects/${projectId}/governance/custom-fields`, as(role).id, fields);
  const set = (role: string, code: string, changes: object) =>
    call<{ warnings: string[]; message: string }>("POST", `/api/projects/${projectId}/changes`, as(role).id, { changes: [{ action: "update_card", code, changes }] });
  const find = async (code: string) => (await workspace()).workItems.find((w) => w.code === code)!;
  const define = (key: string, type: string, more: object = {}) => ({ key, label: key, type, options: [], required: false, showOnBoard: false, ...more });

  it("holds built-in and own fields, which never touch the schedule or stop anyone", async () => {
    const before = await find("BUG-1");
    expect(before.fields).toEqual({});
    expect((await set("product_owner", "BUG-1", { fields: { severity: "high", steps_to_reproduce: "Tap twice" } })).status).toBe(200);
    expect((await set("developer", "BUG-1", { fields: { severity: "Low" } })).status).toBe(403);
    expect(await set("product_owner", "BUG-1", { fields: { severity: "Huge" } })).toMatchObject({ status: 400, body: { message: expect.stringContaining("one of: Critical") } });
    expect(await set("product_owner", "BUG-1", { fields: { estimated_hours: 3 } })).toMatchObject({ status: 400, body: { message: expect.stringContaining("severity") } });

    const own = { bug: [define("promised_on", "date"), define("customer", "text", { required: true, showOnBoard: true })] };
    expect((await save("product_owner", own)).status).toBe(403);
    expect((await save("project_admin", { bug: [define("severity", "text")] })).status).toBe(400);
    expect((await save("project_admin", { bug: [define("region", "select")] })).status).toBe(400);
    expect((await save("project_admin", own)).status).toBe(204);
    expect((await workspace()).project.workflow).toMatchObject({ customFieldsByType: own, dodPolicy: { enforcementMode: "warning_only" } });

    expect((await set("product_owner", "BUG-1", { fields: { promised_on: "2031-05-05", steps_to_reproduce: null } })).status).toBe(200);
    const after = await find("BUG-1");
    expect(after.fields).toEqual({ severity: "High", promised_on: "2031-05-05" });
    expect([after.derivedStartDate, after.derivedDueDate]).toEqual([before.derivedStartDate, before.derivedDueDate]);

    // An empty required field is only ever a warning.
    const last = (await workspace()).project.workflow.columns.at(-1)!.key;
    expect((await set("product_owner", "BUG-1", { status: last })).body.warnings).toContainEqual(expect.stringContaining("without these required fields: customer"));
    await set("product_owner", "BUG-1", { status: before.status });

    // Another type hides the values, and changing back shows them again.
    await set("product_owner", "BUG-1", { type: "task", fields: { estimated_hours: 4 } });
    expect((await find("BUG-1")).fields).toEqual({ estimated_hours: 4 });
    await set("product_owner", "BUG-1", { type: "bug" });
    expect((await find("BUG-1")).fields).toEqual({ severity: "High", promised_on: "2031-05-05" });
    await set("product_owner", "BUG-1", { fields: { severity: null, promised_on: null } });
    expect((await save("project_admin", {})).status).toBe(204);
    expect(await find("BUG-1")).toEqual(before);
  });
});

describe("sprint meetings", () => {
  const read = (role: string, code = "SPR-3") => call<SprintCeremonies>("GET", `/api/projects/${projectId}/sprints/${code}/ceremonies`, as(role).id);
  const save = (role: string, update: object, code = "SPR-3") => call<{ error: string }>("PATCH", `/api/projects/${projectId}/sprints/${code}/ceremonies`, as(role).id, update);
  const convert = (role: string, id: string) => call<{ code: string }>("POST", `/api/projects/${projectId}/sprints/SPR-3/ceremonies/actions/${id}/convert`, as(role).id, {});

  it("lets planners write the notes, everyone read them, and nobody overwrite unseen changes", async () => {
    expect((await read("developer")).body).toEqual(ceremoniesOf({}));
    expect((await read("developer", "SPR-404")).status).toBe(404);
    const planning = { meeting: "planning", revision: 0, notes: { sprintGoal: "Customers can sign in", checklist: [] } };
    expect((await save("developer", planning)).status).toBe(403);
    expect((await save("product_owner", planning)).status).toBe(204);
    expect(await save("project_manager", planning)).toMatchObject({ status: 409, body: { error: "notes_changed" } });
    expect((await save("product_owner", planning, "SPR-404")).status).toBe(404);
    const { body } = await read("developer");
    expect(body.planning).toEqual({ ...planning.notes, revision: 1 });
    expect(body.retro).toEqual(ceremoniesOf({}).retro);
  });

  it("turns an action into a task once, outside the sprint", async () => {
    const before = await workspace();
    const ownerMemberId = as("developer").memberships[0]!.memberId;
    const action = { id: "a1", title: "Automate the build", ownerMemberId };
    const retro = (revision: number, ...actionItems: object[]) => ({ meeting: "retro", revision, notes: { wentWell: "", needsImprovement: "", actionItems, checklist: [] } });
    expect((await save("product_owner", retro(0, { ...action, ownerMemberId: "00000000-0000-4000-8000-000000000000" }))).status).toBe(400);
    expect((await save("product_owner", retro(0, action))).status).toBe(204);
    expect((await convert("developer", "a1")).status).toBe(403);
    expect((await convert("product_owner", "nope")).status).toBe(404);
    const made = await convert("product_owner", "a1");
    expect(made.status).toBe(201);
    expect((await convert("product_owner", "a1")).status).toBe(409);
    const after = await workspace();
    expect(after.workItems).toHaveLength(before.workItems.length + 1);
    expect(after.workItems.find((w) => w.code === made.body.code)).toMatchObject({
      type: "task", title: action.title, assigneeMemberId: ownerMemberId, sprintCode: null, status: before.project.workflow.columns[0]!.key,
    });
    expect(after.sprints).toEqual(before.sprints);
    expect((await save("product_owner", retro(1, { ...action, title: "Renamed" }))).status).toBe(204);
    expect((await read("developer")).body.retro.actionItems).toEqual([{ ...action, title: "Renamed", convertedWorkItemCode: made.body.code }]);
    await db.delete(workItems).where(eq(workItems.id, after.workItems.find((w) => w.code === made.body.code)!.id));
  });
});

describe("settings", () => {
  it("lets only the Project Admin read and change them", async () => {
    const base = `/api/projects/${projectId}`;
    const admin = as("project_admin").id;
    const { body } = await call<ProjectSettings>("GET", `${base}/settings`, admin);
    expect(body).toMatchObject({ sprintCadenceDays: 14, aiConfig: { preset: "balanced" }, aiPresets: [{ key: "balanced" }] });
    expect((await call("GET", `${base}/settings`, as("project_manager").id)).status).toBe(403);
    expect((await call("PATCH", `${base}/sprint-cadence`, as("project_manager").id, { sprintCadenceDays: 7 })).status).toBe(403);
    expect((await call("PATCH", `${base}/sprint-cadence`, admin, { sprintCadenceDays: 0 })).status).toBe(400);

    const developer = body.roles.find((r) => r.key === "developer")!;
    const member = body.members.find((m) => m.name === "Ingrid Solberg")!;
    expect((await call("PATCH", `${base}/roles/${developer.id}`, admin, { permissions: ["project:view"] })).status).toBe(200);
    expect(await call("POST", `${base}/members/${member.id}/block`, admin, {})).toMatchObject({ status: 200, body: { status: "blocked" } });
    const update = { email: member.email, projectRoleId: member.roleId, status: "active" };
    expect(await call("PUT", `${base}/members`, admin, update)).toMatchObject({ status: 200, body: { id: member.id, status: "active" } });
    expect((await call("PATCH", `${base}/kanban`, admin, { columns: [{ key: "only", name: "Only" }] })).status).toBe(409);
  });
});

describe("saving what the agents suggest", () => {
  it("imports repaired sheets, but never treats an unreadable cell as blank", async () => {
    const rawSheetsJson: RawSheets = {
      "1_Milestones": [{ rowNumber: 2, cells: { milestone_code: "X-1", name: "Extra", planned_date: "2027-09-01", payment_amount: "#UNREADABLE" } }],
      "2_Waterfall_Tasks": [{ rowNumber: 5, cells: { waterfall_task_code: "X-2", name: "Extra", milestone_code: "X1", planned_start: "2027-08-01", planned_end: "2027-08-10" } }],
      "3_Release_Trains": [], "4_Sprints": [], "5_Agile_Work_Items": [],
    };
    const apply = (patches: object[], user = as("project_manager").id) =>
      call<ImportResult>("POST", `/api/projects/${projectId}/agents/excel/apply-repairs`, user, { rawSheetsJson, patches });
    const link = { sheet: "2_Waterfall_Tasks", rowNumber: 5, field: "milestone_code", suggestedValue: "X-1" };
    const amount = { sheet: "1_Milestones", rowNumber: 2, field: "payment_amount", suggestedValue: "900" };

    expect(await apply([link])).toMatchObject({ status: 422, body: { errors: [{ rowNumber: 2, field: "payment_amount" }] } });
    expect((await apply([{ ...link, rowNumber: 99 }])).status).toBe(400);
    expect((await apply([link, amount], as("product_owner").id)).status).toBe(403);
    expect(await apply([link, amount])).toMatchObject({ status: 201, body: { ok: true, imported: { milestones: 1, waterfallTasks: 1 } } });
    expect((await workspace()).milestones.find((m) => m.code === "X-1")!.paymentAmount).toBe(900);
  });

  it("saves a reviewed release train plan, unless its dates have moved", async () => {
    const plan = (startDate: string, endDate: string): ReleaseTrainPlan => ({
      releaseTrains: [{
        code: "ART-9", name: "Fast lane", customerValueObjective: "Value", milestoneCode: "MS-3",
        wsjfInputs: { businessValue: 9, timeCriticality: 9, riskReduction: 6, jobSize: 2 },
      }],
      sprints: [{ code: "SPR-9", name: "Sprint 9", releaseTrainCode: "ART-9", waterfallTaskCode: "WF-5", startDate, endDate }],
      assignments: [{ workItemCode: "US-6", releaseTrainCode: "ART-9", sprintCode: "SPR-9" }],
    });
    const apply = (body: ReleaseTrainPlan, role = "product_owner") =>
      call("POST", `/api/projects/${projectId}/agents/planning/apply-trains`, as(role).id, body);

    expect((await apply(plan("2027-03-11", "2027-03-24"), "developer")).status).toBe(403);
    expect(await apply(plan("2027-03-12", "2027-03-25"))).toMatchObject({ status: 409, body: { error: "plan_out_of_date" } });
    expect(await db.select().from(sprints).where(eq(sprints.externalCode, "SPR-9"))).toEqual([]);

    expect(await apply(plan("2027-03-11", "2027-03-24"))).toMatchObject({ status: 200, body: { releaseTrains: 1, sprints: 1, workItems: 1 } });
    const saved = await workspace();
    expect(saved.releaseTrains[0]).toMatchObject({ code: "ART-9", wsjfScore: 12, milestoneCode: "MS-3" });
    const [item] = await db.select().from(workItems).where(eq(workItems.externalCode, "US-6"));
    expect(item).toMatchObject({ derivedStartDate: "2027-03-11", derivedDueDate: "2027-03-24" });
    // Applying the same plan again changes nothing.
    expect((await apply(plan("2027-03-11", "2027-03-24"))).status).toBe(200);
  });
});

// Last, because it adds to the demo project.
describe("MCP server", () => {
  const rpc = async (user: string, method: string, params: object = {}) =>
    (await call<{ result?: any; error?: { code: number } }>("POST", "/api/mcp", user, { jsonrpc: "2.0", id: 1, method, params })).body;
  const use = async (role: string, name: string, args: object = {}) => {
    const { result } = await rpc(as(role).id, "tools/call", { name, arguments: args });
    const text: string = result.content[0].text;
    return { isError: result.isError as boolean, text, data: result.isError ? null : JSON.parse(text) };
  };
  const project = "portal";

  it("speaks the protocol", async () => {
    const admin = as("project_admin").id;
    expect((await rpc(admin, "initialize", { protocolVersion: "2025-06-18" })).result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} } });
    expect((await rpc(admin, "initialize", { protocolVersion: "1999-01-01" })).result.protocolVersion).toBe("2025-11-25");
    const { tools } = (await rpc(admin, "tools/list")).result;
    expect(tools.map((t: { name: string }) => t.name)).toEqual(["list_projects", "get_board", "get_work_item", "add_work_items", "update_work_item", "save_sprint", "schedule_sprints"]);
    expect(tools.every((t: any) => t.inputSchema.type === "object")).toBe(true);
    expect(JSON.stringify(tools)).not.toMatch(/end_date|due_date/);
    expect((await rpc(admin, "nope")).error).toMatchObject({ code: -32601 });
    expect((await rpc(admin, "tools/call", { name: "toString" })).error).toMatchObject({ code: -32602 });
    expect((await call("POST", "/api/mcp", admin, { jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    expect((await call("GET", "/api/mcp", admin)).status).toBe(405);
  });

  it("refuses strangers and other websites", async () => {
    const payload = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    expect((await app.inject({ method: "POST", url: "/api/mcp", payload })).statusCode).toBe(401);
    expect((await call("POST", "/api/mcp", "00000000-0000-4000-8000-000000000000", payload)).status).toBe(401);
    const headers = { "x-user-id": as("project_admin").id, origin: "https://evil.example" };
    expect((await app.inject({ method: "POST", url: "/api/mcp", headers, payload })).statusCode).toBe(403);
    expect(await use("developer", "get_board", { project: "OTHER" })).toMatchObject({ isError: true });
  });

  it("adds, edits and moves work items, and the engine sets their dates", async () => {
    const before = await workspace();
    const sprint = before.sprints[0]!;
    const { data } = await use("product_owner", "add_work_items", {
      project, items: [{ title: "First", sprint_code: sprint.code, story_points: 3 }, { title: "Second", type: "bug", assignee_email: people.find((p) => p.name === "Jonas Weber")!.email }],
    });
    const [first, second] = data.added as [string, string];
    expect(before.workItems.map((w) => w.code)).not.toContain(first);
    const items = (await workspace()).workItems;
    expect(items.find((w) => w.code === first)).toMatchObject({ title: "First", status: before.project.workflow.columns[0]!.key, derivedDueDate: sprint.endDate, releaseTrainCode: sprint.releaseTrainCode });
    expect(items.find((w) => w.code === second)!.assigneeMemberId).toBe(as("project_manager").memberships[0]!.memberId);

    const last = before.project.workflow.columns.at(-1)!.key;
    expect((await use("developer", "update_work_item", { project, code: first, changes: { status: last } })).isError).toBe(false);
    expect((await use("product_owner", "update_work_item", { project, code: first, changes: { title: "Renamed", sprint_code: null } })).isError).toBe(false);
    expect((await use("developer", "get_work_item", { project, code: first })).data).toMatchObject({ title: "Renamed", status: last, sprintCode: null, storyPoints: 3 });
  });

  it("adds a sprint and runs them all one after another", async () => {
    expect(await use("developer", "schedule_sprints", { project })).toMatchObject({ isError: true });
    expect(await use("product_owner", "schedule_sprints", { project, first_start_date: "2027-02-30" })).toMatchObject({ isError: true });
    const { data } = await use("product_owner", "save_sprint", { project, changes: { capacity_points: 16, release_train_code: "ART-1" } });
    expect((await use("product_owner", "save_sprint", { project, code: data.saved, changes: { name: "Last" } })).isError).toBe(false);
    const plan = (await use("product_owner", "schedule_sprints", { project, first_start_date: "2027-03-07" })).data.sprints;
    expect(plan[0]).toEqual({ code: "SPR-1", startDate: "2027-03-07", endDate: "2027-03-20" });
    expect(plan[1]).toEqual({ code: "SPR-2", startDate: "2027-03-21", endDate: "2027-04-03" });
    expect(plan.at(-1).code).toBe(data.saved);
    const after = await workspace();
    expect(after.sprints.at(-1)).toMatchObject({ name: "Last", capacityPoints: 16, releaseTrainCode: "ART-1", endDate: plan.at(-1).endDate });
    const placed = after.workItems.find((w) => w.sprintCode === "SPR-2")!;
    expect(placed.derivedDueDate).toBe("2027-04-03");
  });

  it("lets only a Project Admin write the vision", async () => {
    const save = (role: string) => call("PATCH", `/api/projects/${projectId}/description`, as(role).id, { description: " Serve customers online. " });
    expect((await save("product_owner")).status).toBe(403);
    expect((await save("project_admin")).body).toEqual({ description: "Serve customers online." });
    expect((await workspace()).project.description).toBe("Serve customers online.");
  });

  it("changes nothing when a request is not allowed or not valid", async () => {
    const { workItems: before } = await workspace();
    const code = before[0]!.code;
    const update = (role: string, changes: object) => use(role, "update_work_item", { project, code, changes });
    expect(await use("developer", "add_work_items", { project, items: [{ title: "No" }] })).toMatchObject({ isError: true });
    expect(await update("developer", { status: before[0]!.status, title: "No" })).toMatchObject({ isError: true });
    expect(await update("product_owner", { status: "nowhere" })).toMatchObject({ isError: true, text: expect.stringContaining("Use one of") });
    expect(await update("product_owner", { due_date: "2027-01-01" })).toMatchObject({ isError: true });
    expect(await update("product_owner", {})).toMatchObject({ isError: true });
    expect(await update("product_owner", { parent_code: code })).toMatchObject({ isError: true, text: expect.stringContaining("contain itself") });
    expect(await use("product_owner", "add_work_items", { project, items: [{ title: "Good" }, { title: "Bad", sprint_code: "SPR-99" }] })).toMatchObject({ isError: true });
    expect((await workspace()).workItems).toEqual(before);
  });
});
