/**
 * Seeds global defaults. Safe to re-run: existing rows are left alone, so changes a System
 * Admin has made to templates, models or accounts are never overwritten.
 */
import { type ProjectAiConfig, ProjectAiConfigSchema } from "@hybrid-pm/shared";
import { db, pool, systemModelRegistry, systemTemplates, users, type WorkflowConfig } from "./index.js";

const models: (typeof systemModelRegistry.$inferInsert)[] = [
  { tierKey: "fast_tier", provider: "anthropic", modelId: "claude-haiku-5-5", isDefault: true },
  { tierKey: "reasoning_tier", provider: "anthropic", modelId: "claude-sonnet-5-6", isDefault: true },
  { tierKey: "frontier_tier", provider: "anthropic", modelId: "claude-opus-5-6", isDefault: true },
];

const roles = [
  {
    key: "project_admin",
    name: "Project Admin",
    permissions: ["project:configure", "members:manage", "plan:edit", "backlog:edit", "work_items:edit", "project:view"],
  },
  {
    key: "project_manager",
    name: "Project Manager",
    permissions: ["plan:edit", "backlog:edit", "work_items:edit", "project:view"],
  },
  { key: "product_owner", name: "Product Owner", permissions: ["backlog:edit", "work_items:edit", "project:view"] },
  { key: "developer", name: "Developer", permissions: ["work_items:edit", "project:view"] },
];

const kanban: WorkflowConfig = {
  columns: [
    { key: "backlog", name: "Backlog" },
    { key: "todo", name: "To Do" },
    { key: "in_progress", name: "In Progress" },
    { key: "in_review", name: "In Review" },
    { key: "done", name: "Done" },
  ],
};

const guardrails = { allowByok: false, redactPiiBeforeLlm: true };
const aiPresets: { name: string; config: ProjectAiConfig }[] = [
  {
    name: "Balanced",
    config: {
      preset: "balanced",
      routing: {
        ingestion_validation: "fast_tier",
        project_architect: "frontier_tier",
        planning_auditor: "reasoning_tier",
        daily_assistant: "fast_tier",
      },
      guardrails,
    },
  },
  {
    name: "High Precision",
    config: {
      preset: "high_precision",
      routing: {
        ingestion_validation: "reasoning_tier",
        project_architect: "frontier_tier",
        planning_auditor: "frontier_tier",
        daily_assistant: "reasoning_tier",
      },
      guardrails,
    },
  },
  {
    name: "Cost Optimized",
    config: {
      preset: "cost_optimized",
      routing: {
        ingestion_validation: "fast_tier",
        project_architect: "reasoning_tier",
        planning_auditor: "reasoning_tier",
        daily_assistant: "fast_tier",
      },
      guardrails,
    },
  },
];

const templates: (typeof systemTemplates.$inferInsert)[] = [
  { type: "roles", key: "default", name: "Default project roles", configJson: { roles } },
  { type: "kanban", key: "default", name: "Default Kanban board", configJson: { ...kanban } },
  ...aiPresets.map(({ name, config }) => ({
    type: "ai_preset" as const,
    key: config.preset,
    name,
    configJson: ProjectAiConfigSchema.parse(config),
  })),
];

try {
  const inserted = await db.transaction(async (tx) => ({
    models: (await tx.insert(systemModelRegistry).values(models).onConflictDoNothing().returning()).length,
    templates: (await tx.insert(systemTemplates).values(templates).onConflictDoNothing().returning()).length,
    users: (
      await tx
        .insert(users)
        .values({ email: "admin@hybridpm.local", name: "System Admin", isSystemAdmin: true })
        .onConflictDoNothing()
        .returning()
    ).length,
  }));
  console.log("Seed complete. Rows inserted:", inserted);
} finally {
  await pool.end();
}
