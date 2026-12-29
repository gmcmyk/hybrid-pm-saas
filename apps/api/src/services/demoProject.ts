import { db, eq, organizations, users } from "@hybrid-pm/db";
import { addDays, type DraftWorkbook, type WorkItemType } from "@hybrid-pm/shared";
import { commitCoachDraftToProject } from "../agents/methodologyCoach.js";
import { inviteOrUpdateProjectMember, updateProjectKanbanConfig } from "./projectGovernance.js";
import { provisionProject } from "./projectProvisioner.js";

const SLUG = "demo-northwind";
const PM = "pm@demo.hybridpm.local";
const DEVELOPER = "developer@demo.hybridpm.local";
const DEVELOPER_2 = "developer2@demo.hybridpm.local";
const TEAM = [
  { email: "manager@demo.hybridpm.local", name: "Jonas Weber", role: "project_manager" },
  { email: "owner@demo.hybridpm.local", name: "Priya Nair", role: "product_owner" },
  { email: DEVELOPER, name: "Tomás Rivera", role: "developer" },
  { email: DEVELOPER_2, name: "Ingrid Solberg", role: "developer" },
];

/**
 * Creates a sample organization and project through the real services, so it obeys the same rules
 * as any other. Dates are placed around `today`. Does nothing if the sample already exists.
 */
export async function seedDemoProject(today: string): Promise<"created" | "exists"> {
  const [existing] = await db.select().from(organizations).where(eq(organizations.slug, SLUG));
  if (existing) return "exists";
  const [sysadmin] = await db.select().from(users).where(eq(users.isSystemAdmin, true)).limit(1);
  if (!sysadmin) throw new Error("Run the base seed first: no System Admin exists");

  await db.insert(users).values({ email: PM, name: "Maya Okafor" }).onConflictDoNothing();
  const [admin] = await db.select().from(users).where(eq(users.email, PM));
  const [organization] = await db.insert(organizations).values({ name: "Northwind Utilities", slug: SLUG }).returning();
  if (!admin || !organization) throw new Error("Demo organization was not created");

  try {
    const { project, roles } = await provisionProject({
      sysadminUserId: sysadmin.id,
      organizationId: organization.id,
      name: "Customer portal",
      code: "PORTAL",
      description: "Replace the phone-only service desk with an online customer portal.",
      initialProjectAdminUserId: admin.id,
    });
    const action = { actingUserId: admin.id, projectId: project.id };
    await updateProjectKanbanConfig({
      ...action,
      kanbanConfig: {
        columns: [
          { key: "backlog", name: "Backlog" },
          { key: "ready", name: "Ready" },
          { key: "in_progress", name: "In Progress" },
          { key: "in_review", name: "In Review" },
          { key: "blocked", name: "Blocked" },
          { key: "done", name: "Done" },
        ],
      },
    });
    for (const { email, name, role } of TEAM) {
      const projectRoleId = roles.find((r) => r.key === role)?.id;
      if (!projectRoleId) throw new Error(`The default roles template has no "${role}" role`);
      await inviteOrUpdateProjectMember({ ...action, email, name, projectRoleId, status: "active" });
    }
    const result = await commitCoachDraftToProject({ projectId: project.id, draftWorkbook: demoPlan(today) });
    if (!result.ok) throw new Error(`The demo plan is invalid: ${JSON.stringify(result)}`);
    return "created";
  } catch (error) {
    // Removes the half-made sample, so the next run starts over.
    await db.delete(organizations).where(eq(organizations.id, organization.id));
    throw error;
  }
}

function demoPlan(today: string): DraftWorkbook {
  const day = (offset: number) => addDays(today, offset);
  const task = (code: string, name: string, milestone: string, start: number, end: number, blockedBy: string[] = []) => ({
    waterfall_task_code: code, name, milestone_code: milestone, planned_start: day(start), planned_end: day(end),
    blocked_by_codes: blockedBy,
  });
  const sprint = (code: string, name: string, train: string, waterfallTask: string, start: number) => ({
    sprint_code: code, name, release_train_code: train, waterfall_task_code: waterfallTask,
    start_date: day(start), end_date: day(start + 13), capacity_points: 30,
  });
  const item = (
    code: string, type: WorkItemType, title: string, status: string, train: string,
    more: { parent?: string; sprint?: string; task?: string; who?: string; points?: number; value?: number; after?: string[]; about?: string } = {},
  ) => ({
    work_item_code: code, type, title, status, release_train_code: train, description: more.about ?? null,
    parent_code: more.parent ?? null, sprint_code: more.sprint ?? null, waterfall_task_code: more.task ?? null,
    assignee_email: more.who ?? null, story_points: more.points ?? null, business_value: more.value ?? null,
    blocked_by_codes: more.after ?? [],
  });

  return {
    milestones: [
      { milestone_code: "MS-1", name: "Requirements approved", planned_date: day(-10) },
      { milestone_code: "MS-2", name: "Beta open to 500 customers", is_paid_deliverable: true, payment_amount: 40_000, planned_date: day(29) },
      { milestone_code: "MS-3", name: "Portal live for everyone", is_paid_deliverable: true, payment_amount: 120_000, planned_date: day(64) },
    ],
    waterfall_tasks: [
      task("WF-1", "Discovery and requirements", "MS-1", -45, -12),
      task("WF-2", "Build the portal", "MS-2", -11, 28, ["WF-1"]),
      task("WF-3", "Migrate customer data", "MS-2", -5, 15, ["WF-1"]),
      task("WF-4", "Acceptance testing and launch", "MS-3", 29, 60, ["WF-2", "WF-3"]),
      task("WF-5", "Train the service desk", "MS-3", 10, 40),
    ],
    release_trains: [
      { release_train_code: "ART-1", name: "Self-service accounts", customer_value_objective: "Customers sign in and manage their account without calling", wsjf_score: 8.5, milestone_code: "MS-2" },
      { release_train_code: "ART-2", name: "Trusted data", customer_value_objective: "Customers see correct bills and meter readings from day one", wsjf_score: 6.25, milestone_code: "MS-2" },
      { release_train_code: "ART-3", name: "Confident support", customer_value_objective: "The service desk can answer any portal question", wsjf_score: 3.4, milestone_code: "MS-3" },
    ],
    sprints: [
      sprint("SPR-1", "Sprint 1", "ART-1", "WF-1", -25),
      sprint("SPR-2", "Sprint 2", "ART-1", "WF-2", -11),
      sprint("SPR-3", "Sprint 3", "ART-1", "WF-2", 3),
      sprint("SPR-4", "Sprint 4", "ART-1", "WF-2", 17),
      sprint("SPR-5", "Data sprint 1", "ART-2", "WF-3", -5),
    ],
    work_items: [
      item("EP-1", "epic", "Customer accounts", "in_progress", "ART-1", { task: "WF-2", value: 13 }),
      item("EP-2", "epic", "Billing history", "in_progress", "ART-2", { task: "WF-3", value: 8 }),
      item("EP-3", "epic", "Service desk readiness", "backlog", "ART-3", { task: "WF-5", value: 5 }),
      item("FN-1", "function", "Sign-in and security", "in_progress", "ART-1", { parent: "EP-1", task: "WF-2" }),
      item("SPK-1", "spike", "Compare sign-in providers", "done", "ART-1", { parent: "FN-1", sprint: "SPR-1", who: DEVELOPER, points: 3 }),
      item("TSK-1", "task", "Get the security review signed off", "in_review", "ART-1", { parent: "FN-1", sprint: "SPR-1", who: DEVELOPER_2, points: 2 }),
      item("US-1", "user_story", "Sign in with an email link", "in_progress", "ART-1", { parent: "FN-1", sprint: "SPR-2", who: DEVELOPER, points: 5, value: 8, after: ["TSK-1"], about: "As a customer, I can sign in from a link in my email, so I do not need a password." }),
      item("US-2", "user_story", "Recover a locked account", "ready", "ART-1", { parent: "FN-1", sprint: "SPR-2", who: DEVELOPER, points: 3, value: 5, after: ["US-1"] }),
      item("BUG-1", "bug", "Sign-in link opens twice on iPhone", "blocked", "ART-1", { parent: "FN-1", sprint: "SPR-2", who: DEVELOPER, points: 2, after: ["US-1"] }),
      item("US-3", "user_story", "Update contact details", "ready", "ART-1", { parent: "EP-1", sprint: "SPR-3", who: DEVELOPER_2, points: 5, value: 5 }),
      item("SUB-1", "subtask", "Validate phone numbers", "backlog", "ART-1", { parent: "US-3", sprint: "SPR-3", who: DEVELOPER, points: 1 }),
      item("US-4", "user_story", "Close an account", "backlog", "ART-1", { parent: "EP-1", sprint: "SPR-4", points: 5, value: 3, after: ["US-3"] }),
      item("TSK-2", "task", "Match customer records", "in_progress", "ART-2", { parent: "EP-2", sprint: "SPR-5", who: DEVELOPER_2, points: 8 }),
      item("US-5", "user_story", "See the last 24 bills", "ready", "ART-2", { parent: "EP-2", sprint: "SPR-5", who: DEVELOPER, points: 5, value: 8, after: ["TSK-2"] }),
      item("BUG-2", "bug", "Old meter readings show the wrong year", "backlog", "ART-2", { parent: "EP-2", task: "WF-3", points: 3 }),
      item("US-6", "user_story", "Look up a customer's portal view", "backlog", "ART-3", { parent: "EP-3", points: 8, value: 5 }),
      item("TSK-3", "task", "Tidy the developer notes", "ready", "ART-3", { who: DEVELOPER, points: 1 }),
    ],
  };
}
