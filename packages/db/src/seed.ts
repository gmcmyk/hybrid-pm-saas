/**
 * Seeds global defaults. Safe to re-run: existing rows are left alone, so changes a System
 * Admin has made to templates, models or accounts are never overwritten.
 */
import {
  type KanbanConfig,
  type MethodologyConfig,
  type ProjectAiConfig,
  ProjectAiConfigSchema,
  type RolesTemplateConfig,
  RolesTemplateConfigSchema,
} from "@hybrid-pm/shared";
import { and, db, eq, pool, sql, systemModelRegistry, systemTemplates, type Transaction, users } from "./index.js";

const models: (typeof systemModelRegistry.$inferInsert)[] = [
  { tierKey: "fast_tier", provider: "anthropic", modelId: "claude-haiku-5-5", maxTokens: 8_192, isDefault: true },
  { tierKey: "reasoning_tier", provider: "anthropic", modelId: "claude-sonnet-5-6", maxTokens: 16_384, isDefault: true },
  { tierKey: "frontier_tier", provider: "anthropic", modelId: "claude-opus-5-6", maxTokens: 32_768, isDefault: true },
];

const roles: RolesTemplateConfig["roles"] = [
  {
    key: "project_admin",
    name: "Project Admin",
    permissions: ["project:configure", "members:manage", "plan:edit", "backlog:edit", "work_items:edit", "project:view"],
    isProjectAdmin: true,
  },
  {
    key: "project_manager",
    name: "Project Manager",
    permissions: ["plan:edit", "backlog:edit", "work_items:edit", "project:view"],
    isProjectAdmin: false,
  },
  {
    key: "product_owner",
    name: "Product Owner",
    permissions: ["backlog:edit", "work_items:edit", "project:view"],
    isProjectAdmin: false,
  },
  { key: "developer", name: "Developer", permissions: ["work_items:edit", "project:view"], isProjectAdmin: false },
];

const kanban: KanbanConfig = {
  columns: [
    { key: "backlog", name: "Backlog" },
    { key: "todo", name: "To Do" },
    { key: "in_progress", name: "In Progress" },
    { key: "in_review", name: "In Review" },
    { key: "done", name: "Done" },
  ],
};

const methodology: MethodologyConfig = {
  approach: "hybrid",
  planningLayers: ["waterfall", "release_train", "sprint"],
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
  {
    type: "roles",
    key: "default",
    name: "Default project roles",
    configJson: RolesTemplateConfigSchema.parse({ roles }),
    isDefault: true,
  },
  { type: "kanban", key: "default", name: "Default Kanban board", configJson: { ...kanban }, isDefault: true },
  {
    type: "methodology",
    key: "default",
    name: "Hybrid waterfall and SAFe",
    configJson: { ...methodology },
    isDefault: true,
  },
  ...aiPresets.map(({ name, config }) => ({
    type: "ai_preset" as const,
    key: config.preset,
    name,
    configJson: ProjectAiConfigSchema.parse(config),
    isDefault: config.preset === "balanced",
  })),
];

/**
 * Upgrades templates seeded before `isDefault` and `isProjectAdmin` existed. Only fills gaps:
 * a type that already has a default, or a roles template that already sets the flag, is untouched.
 */
async function upgradeOlderTemplates(tx: Transaction): Promise<void> {
  for (const { type, key } of templates.filter((t) => t.isDefault)) {
    await tx
      .update(systemTemplates)
      .set({ isDefault: true })
      .where(
        and(
          eq(systemTemplates.type, type),
          eq(systemTemplates.key, key),
          sql`not exists (select 1 from system_templates d where d.type = ${type} and d.is_default)`,
        ),
      );
  }
  const [row] = await tx
    .select()
    .from(systemTemplates)
    .where(and(eq(systemTemplates.type, "roles"), eq(systemTemplates.key, "default")));
  const stored = row?.configJson.roles;
  if (!row || !Array.isArray(stored) || stored.some((r) => "isProjectAdmin" in r)) return;
  const upgraded = stored.map((r) => ({ ...r, isProjectAdmin: r.key === "project_admin" }));
  await tx
    .update(systemTemplates)
    .set({ configJson: { ...row.configJson, roles: upgraded } })
    .where(eq(systemTemplates.id, row.id));
}

try {
  await db.transaction(upgradeOlderTemplates);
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
