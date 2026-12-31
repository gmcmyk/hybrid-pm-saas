import type { CardFieldValues, DodItem, ProjectAiConfig, ProjectPermission, RoleTicketPermissions, SprintCeremonies, WorkflowConfig } from "@hybrid-pm/shared";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const templateTypeEnum = pgEnum("template_type", ["roles", "kanban", "methodology", "ai_preset"]);
export const modelTierEnum = pgEnum("model_tier", ["fast_tier", "reasoning_tier", "frontier_tier"]);
export const organizationStatusEnum = pgEnum("organization_status", ["active", "suspended"]);
export const memberStatusEnum = pgEnum("member_status", ["invited", "active", "blocked"]);
export const workItemTypeEnum = pgEnum("work_item_type", [
  "epic",
  "function",
  "user_story",
  "spike",
  "bug",
  "task",
  "subtask",
]);
export const dependencyNodeTypeEnum = pgEnum("dependency_node_type", ["milestone", "waterfall_task", "work_item"]);
export const dependencyRelationTypeEnum = pgEnum("dependency_relation_type", ["blocks", "relates_to", "delivers_for"]);

const id = () => uuid("id").primaryKey().defaultRandom();
const timestamps = () => ({
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

// ---------------------------------------------------------------------------
// Governance and Copy-on-Create
// ---------------------------------------------------------------------------

export const users = pgTable("users", {
  id: id(),
  /** Null until the person first signs in through Clerk. */
  clerkUserId: text("clerk_user_id").unique(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  isSystemAdmin: boolean("is_system_admin").notNull().default(false),
  ...timestamps(),
});

/** Global templates. Projects receive copies, so editing one never changes existing projects. */
export const systemTemplates = pgTable(
  "system_templates",
  {
    id: id(),
    type: templateTypeEnum("type").notNull(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    configJson: jsonb("config_json").$type<Record<string, unknown>>().notNull(),
    /** Used when a project is created without naming a template of this type. */
    isDefault: boolean("is_default").notNull().default(false),
    ...timestamps(),
  },
  (t) => [
    unique("system_templates_type_key_unique").on(t.type, t.key),
    uniqueIndex("system_templates_one_default_per_type").on(t.type).where(sql`${t.isDefault}`),
  ],
);

/** Maps abstract tiers to concrete models. The router uses each tier's default row. */
export const systemModelRegistry = pgTable(
  "system_model_registry",
  {
    id: id(),
    tierKey: modelTierEnum("tier_key").notNull(),
    provider: text("provider").notNull(),
    modelId: text("model_id").notNull(),
    /** Output token cap for a single call. */
    maxTokens: integer("max_tokens").notNull().default(8192),
    isDefault: boolean("is_default").notNull().default(false),
    ...timestamps(),
  },
  (t) => [
    unique("system_model_registry_tier_provider_model_unique").on(t.tierKey, t.provider, t.modelId),
    uniqueIndex("system_model_registry_one_default_per_tier").on(t.tierKey).where(sql`${t.isDefault}`),
    check("system_model_registry_max_tokens_positive", sql`${t.maxTokens} > 0`),
  ],
);

export const organizations = pgTable("organizations", {
  id: id(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  status: organizationStatusEnum("status").notNull().default("active"),
  ...timestamps(),
});

export const projects = pgTable(
  "projects",
  {
    id: id(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    sprintCadenceDays: integer("sprint_cadence_days").notNull().default(14),
    /** Copied from system_templates at creation, then owned by the project. */
    workflowConfigJson: jsonb("workflow_config_json").$type<WorkflowConfig>().notNull(),
    aiConfigJson: jsonb("ai_config_json").$type<ProjectAiConfig>().notNull(),
    ...timestamps(),
  },
  (t) => [
    unique("projects_organization_code_unique").on(t.organizationId, t.code),
    // Target of the tenant foreign key on every project-owned table.
    unique("projects_id_organization_unique").on(t.id, t.organizationId),
    check("projects_sprint_cadence_positive", sql`${t.sprintCadenceDays} > 0`),
  ],
);

const tenantColumns = () => ({
  organizationId: uuid("organization_id").notNull(),
  projectId: uuid("project_id").notNull(),
});

/**
 * Guarantees a row's organization_id is the organization that owns its project.
 * drizzle-kit 0.31 misreads composite keys, so every `push` harmlessly re-creates these.
 */
const tenantForeignKey = (table: string, t: { projectId: AnyPgColumn; organizationId: AnyPgColumn }) =>
  foreignKey({
    name: `${table}_tenant_fk`,
    columns: [t.projectId, t.organizationId],
    foreignColumns: [projects.id, projects.organizationId],
  }).onDelete("cascade");

export const projectRoles = pgTable(
  "project_roles",
  {
    id: id(),
    ...tenantColumns(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    permissions: jsonb("permissions").$type<ProjectPermission[]>().notNull().default([]),
    ticketPermissions: jsonb("ticket_permissions").$type<RoleTicketPermissions>().notNull().default({}),
    /** Members with this role administer the project. */
    isProjectAdmin: boolean("is_project_admin").notNull().default(false),
    ...timestamps(),
  },
  (t) => [
    tenantForeignKey("project_roles", t),
    unique("project_roles_project_key_unique").on(t.projectId, t.key),
  ],
);

export const projectMembers = pgTable(
  "project_members",
  {
    id: id(),
    ...tenantColumns(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    projectRoleId: uuid("project_role_id").notNull().references(() => projectRoles.id),
    status: memberStatusEnum("status").notNull().default("invited"),
    ...timestamps(),
  },
  (t) => [
    tenantForeignKey("project_members", t),
    unique("project_members_project_user_unique").on(t.projectId, t.userId),
    index("project_members_user_idx").on(t.userId),
  ],
);

// ---------------------------------------------------------------------------
// Waterfall (PMI)
// ---------------------------------------------------------------------------

export const milestones = pgTable(
  "milestones",
  {
    id: id(),
    ...tenantColumns(),
    externalCode: text("external_code").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    isPaidDeliverable: boolean("is_paid_deliverable").notNull().default(false),
    paymentAmount: numeric("payment_amount", { precision: 14, scale: 2 }),
    plannedDate: date("planned_date").notNull(),
    /** Written only by the scheduling engine. */
    derivedCompletionDate: date("derived_completion_date"),
    ...timestamps(),
  },
  (t) => [
    tenantForeignKey("milestones", t),
    unique("milestones_project_code_unique").on(t.projectId, t.externalCode),
  ],
);

export const waterfallTasks = pgTable(
  "waterfall_tasks",
  {
    id: id(),
    ...tenantColumns(),
    milestoneId: uuid("milestone_id").notNull().references(() => milestones.id),
    parentTaskId: uuid("parent_task_id").references((): AnyPgColumn => waterfallTasks.id, { onDelete: "set null" }),
    externalCode: text("external_code").notNull(),
    name: text("name").notNull(),
    plannedStart: date("planned_start").notNull(),
    plannedEnd: date("planned_end").notNull(),
    durationDays: integer("duration_days").notNull(),
    /** Written only by the scheduling engine. */
    isCriticalPath: boolean("is_critical_path").notNull().default(false),
    ...timestamps(),
  },
  (t) => [
    tenantForeignKey("waterfall_tasks", t),
    unique("waterfall_tasks_project_code_unique").on(t.projectId, t.externalCode),
    index("waterfall_tasks_milestone_idx").on(t.milestoneId),
    check("waterfall_tasks_dates_ordered", sql`${t.plannedEnd} >= ${t.plannedStart}`),
    check("waterfall_tasks_duration_valid", sql`${t.durationDays} >= 0`),
  ],
);

// ---------------------------------------------------------------------------
// SAFe and Scrum
// ---------------------------------------------------------------------------

export const releaseTrains = pgTable(
  "release_trains",
  {
    id: id(),
    ...tenantColumns(),
    externalCode: text("external_code").notNull(),
    name: text("name").notNull(),
    customerValueObjective: text("customer_value_objective"),
    wsjfScore: numeric("wsjf_score", { precision: 8, scale: 2 }),
    targetMilestoneId: uuid("target_milestone_id").references(() => milestones.id, { onDelete: "set null" }),
    ...timestamps(),
  },
  (t) => [
    tenantForeignKey("release_trains", t),
    unique("release_trains_project_code_unique").on(t.projectId, t.externalCode),
  ],
);

export const sprints = pgTable(
  "sprints",
  {
    id: id(),
    ...tenantColumns(),
    releaseTrainId: uuid("release_train_id").references(() => releaseTrains.id, { onDelete: "set null" }),
    waterfallTaskId: uuid("waterfall_task_id").references(() => waterfallTasks.id, { onDelete: "set null" }),
    externalCode: text("external_code").notNull(),
    name: text("name").notNull(),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    capacityPoints: numeric("capacity_points", { precision: 8, scale: 2, mode: "number" }),
    /** Notes of its planning, review and retrospective. A meeting nobody saved is left out. */
    ceremoniesJson: jsonb("ceremonies_json").$type<Partial<SprintCeremonies>>().notNull().default({}),
    ...timestamps(),
  },
  (t) => [
    tenantForeignKey("sprints", t),
    unique("sprints_project_code_unique").on(t.projectId, t.externalCode),
    check("sprints_dates_ordered", sql`${t.endDate} >= ${t.startDate}`),
  ],
);

// ---------------------------------------------------------------------------
// Agile work items and dependency graph
// ---------------------------------------------------------------------------

export const workItems = pgTable(
  "work_items",
  {
    id: id(),
    ...tenantColumns(),
    externalCode: text("external_code").notNull(),
    type: workItemTypeEnum("type").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    parentId: uuid("parent_id").references((): AnyPgColumn => workItems.id, { onDelete: "set null" }),
    waterfallTaskId: uuid("waterfall_task_id").references(() => waterfallTasks.id, { onDelete: "set null" }),
    releaseTrainId: uuid("release_train_id").references(() => releaseTrains.id, { onDelete: "set null" }),
    sprintId: uuid("sprint_id").references(() => sprints.id, { onDelete: "set null" }),
    assigneeId: uuid("assignee_id").references(() => users.id, { onDelete: "set null" }),
    businessValue: numeric("business_value", { precision: 8, scale: 2, mode: "number" }),
    storyPoints: numeric("story_points", { precision: 8, scale: 2, mode: "number" }),
    /** A column key from the project's workflow config. Text, because projects customize columns. */
    status: text("status").notNull().default("backlog"),
    /** Extra fields of the card type, by key. Dates in here never reach the scheduling engine. */
    cardFieldsJson: jsonb("card_fields_json").$type<CardFieldValues>().notNull().default({}),
    /** Ticks on the project's standard items, and the card's own items. */
    dodChecklistJson: jsonb("dod_checklist_json").$type<DodItem[]>().notNull().default([]),
    /** Written only by the scheduling engine. */
    derivedStartDate: date("derived_start_date"),
    derivedDueDate: date("derived_due_date"),
    ...timestamps(),
  },
  (t) => [
    tenantForeignKey("work_items", t),
    unique("work_items_project_code_unique").on(t.projectId, t.externalCode),
    index("work_items_project_status_idx").on(t.projectId, t.status),
    index("work_items_sprint_idx").on(t.sprintId),
    index("work_items_waterfall_task_idx").on(t.waterfallTaskId),
    index("work_items_assignee_idx").on(t.assigneeId),
  ],
);

/**
 * "source <relation> target": the target depends on the source. The ids point at different
 * tables depending on type, so Postgres cannot enforce them; the application must.
 */
export const dependencies = pgTable(
  "dependencies",
  {
    id: id(),
    ...tenantColumns(),
    sourceType: dependencyNodeTypeEnum("source_type").notNull(),
    sourceId: uuid("source_id").notNull(),
    targetType: dependencyNodeTypeEnum("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    relationType: dependencyRelationTypeEnum("relation_type").notNull(),
    ...timestamps(),
  },
  (t) => [
    tenantForeignKey("dependencies", t),
    unique("dependencies_edge_unique").on(t.projectId, t.sourceId, t.targetId, t.relationType),
    index("dependencies_target_idx").on(t.projectId, t.targetId),
    check("dependencies_no_self_reference", sql`${t.sourceId} <> ${t.targetId}`),
  ],
);
