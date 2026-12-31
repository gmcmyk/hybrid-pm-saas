import { z } from "zod";
import { isIsoDate } from "./engine/dates.js";

// ---------------------------------------------------------------------------
// Per-project AI configuration
// ---------------------------------------------------------------------------

export const ModelTierSchema = z.enum(["fast_tier", "reasoning_tier", "frontier_tier"]);
export type ModelTier = z.infer<typeof ModelTierSchema>;

export const ProjectAiConfigSchema = z.object({
  preset: z.enum(["balanced", "high_precision", "cost_optimized", "custom"]),
  routing: z.object({
    ingestion_validation: ModelTierSchema,
    project_architect: ModelTierSchema,
    planning_auditor: ModelTierSchema,
    daily_assistant: ModelTierSchema,
  }),
  guardrails: z.object({
    allowByok: z.boolean(),
    redactPiiBeforeLlm: z.boolean(),
  }),
});
export type ProjectAiConfig = z.infer<typeof ProjectAiConfigSchema>;

export const AiCapabilitySchema = ProjectAiConfigSchema.shape.routing.keyof();
export type AiCapability = z.infer<typeof AiCapabilitySchema>;

/** A partial change to a project's AI config. Omitted keys keep their current value. */
export const ProjectAiConfigPatchSchema = z.strictObject({
  preset: ProjectAiConfigSchema.shape.preset.optional(),
  routing: ProjectAiConfigSchema.shape.routing.partial().strict().optional(),
  guardrails: ProjectAiConfigSchema.shape.guardrails.partial().strict().optional(),
});
export type ProjectAiConfigPatch = z.infer<typeof ProjectAiConfigPatchSchema>;

// ---------------------------------------------------------------------------
// Governance: the shapes stored in system_templates.config_json and copied into projects
// ---------------------------------------------------------------------------

export const ProjectPermissionSchema = z.enum([
  "project:configure",
  "members:manage",
  "plan:edit",
  "backlog:edit",
  "project:view",
]);
export type ProjectPermission = z.infer<typeof ProjectPermissionSchema>;

export const WorkItemTypeSchema = z.enum([
  "epic",
  "function",
  "user_story",
  "spike",
  "bug",
  "task",
  "subtask",
]);
export type WorkItemType = z.infer<typeof WorkItemTypeSchema>;

export const TicketActionSchema = z.enum(["create", "edit", "change_status", "verify_dod", "close"]);
export type TicketAction = z.infer<typeof TicketActionSchema>;

const hasUniqueKeys = (items: { key: string }[]) => new Set(items.map((i) => i.key)).size === items.length;

export const KanbanConfigSchema = z.object({
  columns: z
    .array(z.object({ key: z.string().trim().min(1), name: z.string().trim().min(1) }))
    .min(1)
    .refine(hasUniqueKeys, "Column keys must be unique"),
});
export type KanbanConfig = z.infer<typeof KanbanConfigSchema>;

export const MethodologyConfigSchema = z.object({
  approach: z.enum(["waterfall", "agile", "hybrid"]),
  planningLayers: z.array(z.enum(["waterfall", "release_train", "sprint"])).min(1),
});
export type MethodologyConfig = z.infer<typeof MethodologyConfigSchema>;

export const DodRuleSchema = z.strictObject({
  id: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(300),
  required: z.boolean(),
  /** Key of the project role that has to tick it. Null means anyone who may verify. */
  requiredSignOffRole: z.string().trim().min(1).nullable(),
});
export type DodRule = z.infer<typeof DodRuleSchema>;

export const ProjectDodPolicySchema = z.strictObject({
  enforcementMode: z.enum(["strict", "warning_only", "disabled"]),
  baselineRulesByType: z.partialRecord(
    WorkItemTypeSchema,
    z.array(DodRuleSchema).max(50).refine((rules) => new Set(rules.map((r) => r.id)).size === rules.length, "Item ids must be unique"),
  ),
});
export type ProjectDodPolicy = z.infer<typeof ProjectDodPolicySchema>;

/** An item on one card. Standard items are stored only while ticked. */
export interface DodItem extends DodRule {
  source: "project_baseline" | "card_custom";
  completed: boolean;
  completedByUserId: string | null;
  completedAt: string | null;
}

export const ChecklistChangeSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("tick"), itemId: z.string(), completed: z.boolean() }),
  DodRuleSchema.omit({ id: true }).extend({ action: z.literal("add") }),
  z.strictObject({ action: z.literal("remove"), itemId: z.string() }),
]);
export type ChecklistChange = z.infer<typeof ChecklistChangeSchema>;

const optionList = z.array(z.string().trim().min(1).max(100)).max(50)
  .refine((options) => new Set(options.map((o) => o.toLowerCase())).size === options.length, "Options must be different");
export const CardFieldSchema = z
  .strictObject({
    /** Names the value on cards. It stays the same when the field is renamed. */
    key: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/, "Use lower-case letters, digits and underscores"),
    label: z.string().trim().min(1).max(100),
    type: z.enum(["text", "long_text", "number", "select", "date", "boolean", "url"]),
    /** Only for `select`. */
    options: optionList,
    /** Finishing a card without it gives a warning. It never stops anyone. */
    required: z.boolean(),
    showOnBoard: z.boolean(),
  })
  .refine((f) => f.type !== "select" || f.options.length > 0, "A list needs at least one option");
export type CardField = z.infer<typeof CardFieldSchema>;

export const CustomFieldsByTypeSchema = z.partialRecord(WorkItemTypeSchema, z.array(CardFieldSchema).max(30).refine(hasUniqueKeys, "Field keys must be unique"));
export type CustomFieldsByType = z.infer<typeof CustomFieldsByTypeSchema>;

export type CardFieldValue = string | number | boolean;
/** Values by field key. */
export type CardFieldValues = Record<string, CardFieldValue>;

/** A board to copy into new projects, with its Definition of Done and card fields. */
export const KanbanTemplateSchema = KanbanConfigSchema.extend({
  dodPolicy: ProjectDodPolicySchema.optional(),
  customFieldsByType: CustomFieldsByTypeSchema.optional(),
});

export const WorkflowConfigSchema = KanbanTemplateSchema.extend({ methodology: MethodologyConfigSchema });
export type WorkflowConfig = z.infer<typeof WorkflowConfigSchema>;

/** One role's row of the grid. A type that is left out allows nothing. */
export const RoleTicketPermissionsSchema = z.partialRecord(WorkItemTypeSchema, z.array(TicketActionSchema));
export type RoleTicketPermissions = z.infer<typeof RoleTicketPermissionsSchema>;

export const RolesTemplateConfigSchema = z.object({
  roles: z
    .array(
      z.object({
        key: z.string().trim().min(1),
        name: z.string().trim().min(1),
        permissions: z.array(ProjectPermissionSchema),
        ticketPermissions: RoleTicketPermissionsSchema.default({}),
        isProjectAdmin: z.boolean().default(false),
      }),
    )
    .refine(hasUniqueKeys, "Role keys must be unique")
    .refine((roles) => roles.some((r) => r.isProjectAdmin), "At least one role must have isProjectAdmin = true"),
});
export type RolesTemplateConfig = z.infer<typeof RolesTemplateConfigSchema>;

// ---------------------------------------------------------------------------
// Excel cells. Blank cells may arrive as "", null or a missing key.
// ---------------------------------------------------------------------------

const blankToUndefined = (value: unknown): unknown =>
  value === null || (typeof value === "string" && value.trim() === "") ? undefined : value;

/** Excel stores codes such as 101 as numbers, so accept those as text. */
const toText = (value: unknown): unknown =>
  typeof value === "number" ? String(value) : blankToUndefined(value);

const toNumber = (value: unknown): unknown => {
  const cell = blankToUndefined(value);
  return typeof cell === "string" ? Number(cell) : cell;
};

const toBoolean = (value: unknown): unknown => {
  const cell = blankToUndefined(value);
  const text = String(cell).trim().toLowerCase();
  if (["true", "yes", "y", "1"].includes(text)) return true;
  if (["false", "no", "n", "0"].includes(text)) return false;
  return cell;
};

const toCodeList = (value: unknown): unknown => {
  const cell = toText(value);
  if (cell === undefined) return [];
  if (typeof cell !== "string") return cell;
  return cell.split(",").map((code) => code.trim()).filter(Boolean);
};

const requiredText = z.preprocess(toText, z.string().trim().min(1));
const optionalText = z.preprocess(toText, z.string().trim().optional()).optional();
// Upper limits match the database columns: numeric(14,2), numeric(8,2) and integer.
const optionalNumber = (max: number) =>
  z.preprocess(toNumber, z.number("Enter a number").nonnegative().max(max).optional()).optional();
const optionalAmount = optionalNumber(999_999_999_999.99);
const optionalScore = optionalNumber(999_999.99);
const optionalDays = z.preprocess(toNumber, z.number("Enter a number").int("Enter a whole number").nonnegative().max(2_147_483_647).optional()).optional();
const flag = z.preprocess(toBoolean, z.boolean("Enter yes or no").optional()).optional().transform((v) => v ?? false);
const codeList = z.preprocess(toCodeList, z.array(z.string())).optional().transform((v) => v ?? []);
const isoDate = z.preprocess(
  blankToUndefined,
  z.string().trim().refine(isIsoDate, "Expected a real date in YYYY-MM-DD format"),
);

// ---------------------------------------------------------------------------
// The five sheets
// ---------------------------------------------------------------------------

export const ExcelMilestoneRowSchema = z.object({
  milestone_code: requiredText,
  name: requiredText,
  description: optionalText,
  is_paid_deliverable: flag,
  payment_amount: optionalAmount,
  planned_date: isoDate,
});
export type ExcelMilestoneRow = z.infer<typeof ExcelMilestoneRowSchema>;

export const ExcelWaterfallTaskRowSchema = z
  .object({
    waterfall_task_code: requiredText,
    name: requiredText,
    milestone_code: requiredText,
    /** Another waterfall task. */
    parent_code: optionalText,
    planned_start: isoDate,
    planned_end: isoDate,
    duration_days: optionalDays,
    blocked_by_codes: codeList,
  })
  .superRefine((row, ctx) => {
    if (row.planned_end < row.planned_start) {
      ctx.addIssue({
        code: "custom",
        path: ["planned_end"],
        message: "planned_end must be on or after planned_start",
      });
    }
  });
export type ExcelWaterfallTaskRow = z.infer<typeof ExcelWaterfallTaskRowSchema>;

export const ExcelReleaseTrainRowSchema = z.object({
  release_train_code: requiredText,
  name: requiredText,
  customer_value_objective: optionalText,
  wsjf_score: optionalScore,
  /** Target milestone. */
  milestone_code: optionalText,
});
export type ExcelReleaseTrainRow = z.infer<typeof ExcelReleaseTrainRowSchema>;

export const ExcelSprintRowSchema = z
  .object({
    sprint_code: requiredText,
    name: requiredText,
    release_train_code: optionalText,
    waterfall_task_code: optionalText,
    start_date: isoDate,
    end_date: isoDate,
    capacity_points: optionalScore,
  })
  .superRefine((row, ctx) => {
    if (row.end_date < row.start_date) {
      ctx.addIssue({
        code: "custom",
        path: ["end_date"],
        message: "end_date must be on or after start_date",
      });
    }
  });
export type ExcelSprintRow = z.infer<typeof ExcelSprintRowSchema>;


export const ExcelWorkItemRowSchema = z.object({
  work_item_code: requiredText,
  type: WorkItemTypeSchema,
  title: requiredText,
  description: optionalText,
  /** Another work item. */
  parent_code: optionalText,
  waterfall_task_code: optionalText,
  release_train_code: optionalText,
  sprint_code: optionalText,
  assignee_email: z.preprocess(toText, z.email().optional()).optional(),
  business_value: optionalScore,
  story_points: optionalScore,
  /** A Kanban column key. Free text, because each project customizes its columns. */
  status: optionalText,
  blocked_by_codes: codeList,
});
export type ExcelWorkItemRow = z.infer<typeof ExcelWorkItemRowSchema>;

// ---------------------------------------------------------------------------
// Workbook
// ---------------------------------------------------------------------------

/**
 * Validates the whole workbook. Cross-references are only checked once every row is valid on
 * its own. `blocked_by_codes` may name any milestone, waterfall task or work item, so codes
 * must be unique across those three sheets.
 */
export const ProjectExcelWorkbookSchema = z
  .object({
    milestones: z.array(ExcelMilestoneRowSchema),
    waterfall_tasks: z.array(ExcelWaterfallTaskRowSchema),
    release_trains: z.array(ExcelReleaseTrainRowSchema),
    sprints: z.array(ExcelSprintRowSchema),
    work_items: z.array(ExcelWorkItemRowSchema),
  })
  .superRefine((book, ctx) => {
    type Path = [sheet: string, row: number, column: string];
    const fail = (path: Path, message: string) => ctx.addIssue({ code: "custom", path, message });

    /** Collects a sheet's codes, reporting any already present in `seen`. */
    const collect = (sheet: string, column: string, codes: string[], seen: Set<string>) => {
      codes.forEach((code, row) => {
        if (seen.has(code)) fail([sheet, row, column], `Duplicate code "${code}"`);
        seen.add(code);
      });
      return new Set(codes);
    };

    const nodeCodes = new Set<string>();
    const milestoneCodes = collect(
      "milestones", "milestone_code", book.milestones.map((r) => r.milestone_code), nodeCodes);
    const taskCodes = collect(
      "waterfall_tasks", "waterfall_task_code", book.waterfall_tasks.map((r) => r.waterfall_task_code), nodeCodes);
    const workItemCodes = collect(
      "work_items", "work_item_code", book.work_items.map((r) => r.work_item_code), nodeCodes);
    const trainCodes = collect(
      "release_trains", "release_train_code", book.release_trains.map((r) => r.release_train_code), new Set());
    const sprintCodes = collect(
      "sprints", "sprint_code", book.sprints.map((r) => r.sprint_code), new Set());

    const check = (path: Path, code: string | undefined, known: Set<string>, label: string, self?: string) => {
      if (code === undefined) return;
      if (code === self) fail(path, `"${code}" cannot reference itself`);
      else if (!known.has(code)) fail(path, `Unknown ${label} "${code}"`);
    };

    book.waterfall_tasks.forEach((r, i) => {
      const sheet = "waterfall_tasks";
      const self = r.waterfall_task_code;
      check([sheet, i, "milestone_code"], r.milestone_code, milestoneCodes, "milestone_code");
      check([sheet, i, "parent_code"], r.parent_code, taskCodes, "parent waterfall task", self);
      for (const code of r.blocked_by_codes) {
        check([sheet, i, "blocked_by_codes"], code, nodeCodes, "blocked_by code", self);
      }
    });
    book.release_trains.forEach((r, i) => {
      check(["release_trains", i, "milestone_code"], r.milestone_code, milestoneCodes, "milestone_code");
    });
    book.sprints.forEach((r, i) => {
      check(["sprints", i, "release_train_code"], r.release_train_code, trainCodes, "release_train_code");
      check(["sprints", i, "waterfall_task_code"], r.waterfall_task_code, taskCodes, "waterfall_task_code");
    });
    book.work_items.forEach((r, i) => {
      const sheet = "work_items";
      const self = r.work_item_code;
      check([sheet, i, "parent_code"], r.parent_code, workItemCodes, "parent work item", self);
      check([sheet, i, "waterfall_task_code"], r.waterfall_task_code, taskCodes, "waterfall_task_code");
      check([sheet, i, "release_train_code"], r.release_train_code, trainCodes, "release_train_code");
      check([sheet, i, "sprint_code"], r.sprint_code, sprintCodes, "sprint_code");
      for (const code of r.blocked_by_codes) {
        check([sheet, i, "blocked_by_codes"], code, nodeCodes, "blocked_by code", self);
      }
    });
  });
export type ProjectExcelWorkbook = z.infer<typeof ProjectExcelWorkbookSchema>;
