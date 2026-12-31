/** Changes to an existing project, made in the card editor or proposed by the assistant and approved by a person. */
import { z } from "zod";
import { isIsoDate } from "./engine/dates.js";
import { type ProjectPermission, WorkItemTypeSchema } from "./schemas.js";

const code = z.string().trim().min(1).max(100);
const amount = z.number().nonnegative().max(999_999.99);
const title = z.string().trim().min(1).max(500);
const description = z.string().trim().max(20_000);

const fieldValue = z.union([z.string().max(20_000), z.number(), z.boolean()]);
const fieldKey = z.string().max(64);
const FIELDS = "Values of the extra fields of this card type, by key. A date is only for information, and only if the user stated it";

/** There are no planning dates here: the engine derives them from the sprint or the waterfall task. */
export const NewWorkItemSchema = z.strictObject({
  type: WorkItemTypeSchema.default("task"),
  title,
  description: description.optional(),
  status: code.optional().describe("Key of a board column. The first column if left out"),
  parent_code: code.optional().describe("Code of an existing work item"),
  waterfall_task_code: code.optional(),
  sprint_code: code.optional().describe("Code of an existing sprint"),
  release_train_code: code.optional().describe("The train of the sprint if left out"),
  assignee_email: z.email().optional().describe("Email of a project member"),
  business_value: amount.optional(),
  story_points: amount.optional(),
  fields: z.record(fieldKey, fieldValue).optional().describe(FIELDS),
});
export type NewWorkItem = z.infer<typeof NewWorkItemSchema>;

/** Only the given fields change. Null clears one. */
export const WorkItemChangesSchema = z.strictObject({
  type: WorkItemTypeSchema.optional(),
  title: title.optional(),
  description: description.nullable().optional(),
  status: code.optional().describe("Key of a board column"),
  parent_code: code.nullable().optional(),
  waterfall_task_code: code.nullable().optional(),
  sprint_code: code.nullable().optional(),
  release_train_code: code.nullable().optional(),
  assignee_email: z.email().nullable().optional(),
  business_value: amount.nullable().optional(),
  story_points: amount.nullable().optional(),
  fields: z.record(fieldKey, fieldValue.nullable()).optional().describe(`${FIELDS}. Only the given ones change`),
});
export type WorkItemChanges = z.infer<typeof WorkItemChangesSchema>;

export const SprintChangesSchema = z.strictObject({
  name: z.string().trim().min(1).max(200).optional(),
  capacity_points: amount.nullable().optional(),
  release_train_code: code.nullable().optional().describe("The train most of the sprint works for"),
});
export type SprintChanges = z.infer<typeof SprintChangesSchema>;

export const ReleaseTrainChangesSchema = z.strictObject({
  name: z.string().trim().min(1).max(200).optional(),
  customer_value_objective: z.string().trim().max(5000).nullable().optional(),
});
export type ReleaseTrainChanges = z.infer<typeof ReleaseTrainChangesSchema>;

export const FirstStartSchema = z.string().refine(isIsoDate, "Expected a real date in YYYY-MM-DD format");

/** The app knows members by id: it never shows their email addresses to other members. */
const CardChangesSchema = WorkItemChangesSchema.omit({ assignee_email: true }).extend({ assignee_member_id: z.uuid().nullable().optional() });
export type CardChanges = z.infer<typeof CardChangesSchema>;
const NewCardSchema = NewWorkItemSchema.omit({ assignee_email: true }).extend({ assignee_member_id: z.uuid().optional() });

export const ProjectChangeSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("update_card"), code, changes: CardChangesSchema }),
  z.strictObject({ action: z.literal("add_card"), card: NewCardSchema }),
  z.strictObject({ action: z.literal("update_sprint"), code, changes: SprintChangesSchema }),
  z.strictObject({ action: z.literal("add_sprint"), changes: SprintChangesSchema }),
  z.strictObject({ action: z.literal("schedule_sprints"), first_start_date: FirstStartSchema.optional() }),
  z.strictObject({ action: z.literal("update_release_train"), code, changes: ReleaseTrainChangesSchema }),
]);
export type ProjectChange = z.infer<typeof ProjectChangeSchema>;

export const ProjectChangesSchema = z.array(ProjectChangeSchema).min(1).max(50);

export interface AssistantAnswer {
  answer: string;
  /** Checked against the project, but not made until someone approves them. */
  changes: ProjectChange[];
}

type AnyOf = [ProjectPermission, ...ProjectPermission[]];

/** The planning permission a change needs. Cards follow the ticket grid instead, checked against each card. */
export const permissionsFor = (change: ProjectChange): AnyOf | null =>
  change.action === "add_card" || change.action === "update_card" ? null : ["backlog:edit", "plan:edit"];
