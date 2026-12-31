/** Changes to an existing project, made in the card editor or proposed by the assistant and approved by a person. */
import { z } from "zod";
import { isIsoDate } from "./engine/dates.js";
import { type ProjectPermission, WorkItemTypeSchema } from "./schemas.js";

const code = z.string().trim().min(1).max(100);
const amount = z.number().nonnegative().max(999_999.99);
const title = z.string().trim().min(1).max(500);
const description = z.string().trim().max(20_000);

/** There are no dates here: the engine derives them from the sprint or the waterfall task. */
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

/** What a role needs for a change: one permission from each group. */
export function permissionsFor(change: ProjectChange): AnyOf[] {
  switch (change.action) {
    case "add_card": return [["cards:edit"]];
    case "update_card": {
      const { status, ...content } = change.changes;
      // Moving a card is part of doing the work. Rewriting it is not.
      const moves = status !== undefined;
      const rewrites = !moves || Object.keys(content).length > 0;
      return [...(moves ? [["work_items:edit"] satisfies AnyOf] : []), ...(rewrites ? [["cards:edit"] satisfies AnyOf] : [])];
    }
    default: return [["backlog:edit", "plan:edit"]];
  }
}
