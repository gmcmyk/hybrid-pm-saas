import {
  type DependencyEdge,
  deriveDatesFromWaterfall,
  findDates,
  type ProjectExcelWorkbook,
  type ScheduleCollision,
  scheduleSprints,
  scheduleTasks,
  WorkItemTypeSchema,
} from "@hybrid-pm/shared";
import { z } from "zod";
import { parseInput } from "../errors.js";
import {
  findWorkbookCycle,
  type ImportResult,
  importWorkbook,
  type ImportRowError,
  type RawWorkbook,
  SHEETS,
  validateWorkbook,
} from "../services/excelIngestion.js";
import { type AgentMessage, dataBlock, generateStructured, loadAgentContext } from "./runtime.js";

// ---------------------------------------------------------------------------
// Public shapes
// ---------------------------------------------------------------------------

const cell = z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()]);
const draftSheet = z.array(z.record(z.string(), cell)).max(5000).optional();

/** A workbook in progress: the same sheets and columns as an import, but any cell may be missing. */
export const DraftWorkbookSchema = z.strictObject({
  milestones: draftSheet,
  waterfall_tasks: draftSheet,
  release_trains: draftSheet,
  sprints: draftSheet,
  work_items: draftSheet,
});
export type DraftWorkbook = z.infer<typeof DraftWorkbookSchema>;

export const ConversationHistorySchema = z
  .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(20_000) }))
  .min(1)
  .max(200)
  .refine((messages) => messages.at(-1)?.role === "user", "The last message must be from the user");

export interface CoachResponse {
  assistantMessage: string;
  updatedDraftWorkbook: DraftWorkbook;
  /** Worked out by the backend from the draft, not claimed by the model. */
  completenessChecklist: {
    hasMilestones: boolean;
    hasWaterfallTasks: boolean;
    hasEpicsAndStories: boolean;
    hasDependencies: boolean;
    readyToCommit: boolean;
  };
  /** What still stops the draft from being committed. `rowNumber` counts from 1 within a sheet. */
  draftIssues: ImportRowError[];
  scheduleWarnings: ScheduleCollision[];
}

// ---------------------------------------------------------------------------
// What the model returns. It has no calculated dates: the engine derives those.
// Optional values are nullable instead, because some providers require every key.
// ---------------------------------------------------------------------------

const text = z.string();
const optional = z.string().nullable();
const amount = z.number().nullable();
const statedDate = z.string().nullable().describe("YYYY-MM-DD, only if the PM wrote this full date. Otherwise null.");

const CoachModelSchema = z.object({
  assistant_message: text,
  project_start_date: statedDate,
  milestones: z.array(z.object({
    milestone_code: text, name: text, description: optional, is_paid_deliverable: z.boolean(),
    payment_amount: amount, stated_date: statedDate,
  })),
  waterfall_tasks: z.array(z.object({
    waterfall_task_code: text, name: text, milestone_code: text, parent_code: optional,
    duration_days: z.number().describe("Whole calendar days"), stated_start_date: statedDate,
    blocked_by_codes: z.array(z.string()),
  })),
  release_trains: z.array(z.object({
    release_train_code: text, name: text, customer_value_objective: optional, milestone_code: optional,
  })),
  sprints: z.array(z.object({
    sprint_code: text, name: text, release_train_code: optional, waterfall_task_code: optional, capacity_points: amount,
  })).describe("In the order they run"),
  work_items: z.array(z.object({
    work_item_code: text, type: WorkItemTypeSchema, title: text, description: optional, parent_code: optional,
    waterfall_task_code: optional, release_train_code: optional, sprint_code: optional,
    business_value: amount, story_points: amount, blocked_by_codes: z.array(z.string()),
  })),
});
type CoachModelOutput = z.infer<typeof CoachModelSchema>;

const INSTRUCTIONS = `You are a project planning coach. You help a project manager build a hybrid plan, one step at a time, in plain English.

Ground your advice in:
- PMI: a work breakdown structure of waterfall tasks, paid milestones, and stage gates.
- Scrum: a steady sprint cadence and a clear Definition of Done.
- SAFe: Agile Release Trains that deliver customer value, broken down into epics, functions, user stories, spikes, bugs, tasks and subtasks.

In assistant_message, briefly say what you changed or advise, then ask one or two targeted questions about the most important gap. Do not describe methodology the PM did not need.

The other fields are the complete updated draft. Start from the current draft and keep every row and code unless the PM wants it changed. Only add what the PM described or agreed to; never invent payment amounts.

Codes: milestones MS-1, waterfall tasks WF-1, release trains ART-1, sprints SPR-1, epics EP-1, functions FN-1, user stories US-1, spikes SPK-1, bugs BUG-1, tasks TSK-1, subtasks SUB-1. Codes are unique, and every reference must name a code in the draft. blocked_by_codes may name milestones, waterfall tasks or work items. Avoid circular links.

Never work out a calendar date, in the draft or in your message. The system calculates all dates from durations, dependencies and the sprint cadence; the dates in the current draft came from it. Fill a stated date only when the PM wrote that full date with day, month and year. If a needed date is vague ("end of Q1"), leave it null and ask for the exact date. Suggest a duration when the PM has not given one, and say that it is an estimate.`;

// ---------------------------------------------------------------------------
// Coaching step
// ---------------------------------------------------------------------------

/** One turn of the conversation. Callers keep the state and must authorize the user first. */
export async function runMethodologyCoachStep(input: {
  projectId: string;
  conversationHistory: AgentMessage[];
  currentDraftWorkbook?: DraftWorkbook | undefined;
}): Promise<CoachResponse> {
  const history = parseInput(ConversationHistorySchema, input.conversationHistory);
  const currentDraft = parseInput(DraftWorkbookSchema, input.currentDraftWorkbook ?? {});
  const context = await loadAgentContext(input.projectId, "project_architect");
  const { sprintCadenceDays, name } = context.project;

  const knownDates = new Set([
    ...history.filter((m) => m.role === "user").flatMap((m) => findDates(m.content)),
    ...findDates(JSON.stringify(currentDraft)),
  ]);
  const messages: AgentMessage[] = history.map((message, i) =>
    i < history.length - 1
      ? message
      : {
          role: "user",
          content: [
            message.content,
            dataBlock("project", { name, sprint_cadence_days: sprintCadenceDays }),
            dataBlock("current_draft", currentDraft),
          ].join("\n\n"),
        },
  );

  const { output, problems } = await generateStructured(context, {
    schema: CoachModelSchema,
    schemaName: "coach_response",
    instructions: INSTRUCTIONS,
    messages,
    check: (candidate) => [...unstatedDates(candidate, knownDates), ...structuralProblems(candidate)],
  });

  // A date nobody wrote is dropped, whatever the model claims.
  const draft = datedDraft(keepOnly(output, knownDates), sprintCadenceDays, structuralProblems(output).length === 0);
  return { assistantMessage: output.assistant_message, ...assessDraft(draft, problems) };
}

function statedDates(output: CoachModelOutput): string[] {
  return [
    output.project_start_date,
    ...output.milestones.map((m) => m.stated_date),
    ...output.waterfall_tasks.map((t) => t.stated_start_date),
  ].filter((d) => d !== null);
}

const unstatedDates = (output: CoachModelOutput, known: ReadonlySet<string>): string[] =>
  [...new Set(statedDates(output))]
    .filter((date) => !known.has(date))
    .map((date) => `The PM never wrote the date ${date}. Use null, and ask for the exact date if it is needed`);

function keepOnly(output: CoachModelOutput, known: ReadonlySet<string>): CoachModelOutput {
  const keep = (date: string | null) => (date !== null && known.has(date) ? date : null);
  return {
    ...output,
    project_start_date: keep(output.project_start_date),
    milestones: output.milestones.map((m) => ({ ...m, stated_date: keep(m.stated_date) })),
    waterfall_tasks: output.waterfall_tasks.map((t) => ({ ...t, stated_start_date: keep(t.stated_start_date) })),
  };
}

/** Bad values, broken references, duplicate codes and cycles: everything except missing dates. */
function structuralProblems(output: CoachModelOutput): string[] {
  const anyDate = "2000-01-01";
  const result = validateDraft({
    ...withoutModelFields(output),
    milestones: withoutModelFields(output).milestones.map((r) => ({ ...r, planned_date: anyDate })),
    waterfall_tasks: withoutModelFields(output).waterfall_tasks.map((r) => ({ ...r, planned_start: anyDate, planned_end: anyDate })),
    sprints: output.sprints.map((r) => ({ ...r, start_date: anyDate, end_date: anyDate })),
  });
  if ("ok" in result) return result.errors.map((e) => `${e.sheet} row ${e.rowNumber}, ${e.field}: ${e.message}`);
  const cycle = findWorkbookCycle(result.book);
  return cycle ? [`Circular link: ${cycle.join(" -> ")}`] : [];
}

function withoutModelFields(output: CoachModelOutput) {
  return {
    milestones: output.milestones.map(({ stated_date: _, ...row }) => row),
    waterfall_tasks: output.waterfall_tasks.map(({ stated_start_date: _, ...row }) => row),
    release_trains: output.release_trains,
    sprints: output.sprints,
    work_items: output.work_items,
  };
}

/** Adds engine-calculated dates. A draft with structural problems gets stated dates only. */
function datedDraft(output: CoachModelOutput, cadenceDays: number, canSchedule: boolean) {
  const edges: DependencyEdge[] = output.waterfall_tasks.flatMap((t) =>
    t.blocked_by_codes.map((code) => ({ sourceId: code, targetId: t.waterfall_task_code, relationType: "blocks" as const })),
  );
  const taskRanges = canSchedule
    ? scheduleTasks(
        output.waterfall_tasks.map((t) => ({
          id: t.waterfall_task_code,
          durationDays: t.duration_days,
          parentTaskId: t.parent_code,
          earliestStart: t.stated_start_date,
        })),
        edges,
        output.project_start_date,
      )
    : new Map<string, { start: string; end: string }>();
  const sprintRanges = canSchedule
    ? scheduleSprints(
        output.sprints.map((s) => ({
          id: s.sprint_code,
          releaseTrainId: s.release_train_code,
          earliestStart: (s.waterfall_task_code && taskRanges.get(s.waterfall_task_code)?.start) || output.project_start_date,
        })),
        cadenceDays,
      )
    : new Map<string, { start: string; end: string }>();
  const lastTaskEnd = (milestoneCode: string) =>
    output.waterfall_tasks
      .filter((t) => t.milestone_code === milestoneCode)
      .flatMap((t) => taskRanges.get(t.waterfall_task_code)?.end ?? [])
      .sort()
      .at(-1);

  const rows = withoutModelFields(output);
  return {
    ...rows,
    milestones: rows.milestones.map((row, i) => ({
      ...row,
      planned_date: output.milestones[i]?.stated_date ?? lastTaskEnd(row.milestone_code) ?? null,
    })),
    waterfall_tasks: rows.waterfall_tasks.map((row) => {
      const range = taskRanges.get(row.waterfall_task_code);
      return { ...row, planned_start: range?.start ?? null, planned_end: range?.end ?? null };
    }),
    sprints: rows.sprints.map((row) => {
      const range = sprintRanges.get(row.sprint_code);
      return { ...row, start_date: range?.start ?? null, end_date: range?.end ?? null };
    }),
  };
}

function assessDraft(draft: ReturnType<typeof datedDraft>, problems: string[]): Omit<CoachResponse, "assistantMessage"> {
  const result = validateDraft(draft);
  const draftIssues: ImportRowError[] = "ok" in result ? result.errors : [];
  let scheduleWarnings: ScheduleCollision[] = [];
  if (!("ok" in result)) {
    const cycle = findWorkbookCycle(result.book);
    if (cycle) draftIssues.push(wholeDraft(`Circular dependency: ${cycle.join(" -> ")}`));
    scheduleWarnings = collisionsIn(result.book);
  } else {
    // Links are only checked once every row is complete, so pass on what was already found.
    draftIssues.push(...problems.map(wholeDraft));
  }

  const types = new Set(draft.work_items.map((w) => w.type));
  const checklist = {
    hasMilestones: draft.milestones.length > 0,
    hasWaterfallTasks: draft.waterfall_tasks.length > 0,
    hasEpicsAndStories: types.has("epic") && types.has("user_story"),
    hasDependencies: [...draft.waterfall_tasks, ...draft.work_items].some((r) => r.blocked_by_codes.length > 0),
  };
  return {
    updatedDraftWorkbook: draft,
    completenessChecklist: {
      ...checklist,
      // Dependencies are encouraged, but a valid plan can have none.
      readyToCommit:
        draftIssues.length === 0 && checklist.hasMilestones && checklist.hasWaterfallTasks && checklist.hasEpicsAndStories,
    },
    draftIssues,
    scheduleWarnings,
  };
}

const wholeDraft = (message: string): ImportRowError => ({ sheet: "draft", rowNumber: null, field: null, message });

function collisionsIn(book: ProjectExcelWorkbook): ScheduleCollision[] {
  return deriveDatesFromWaterfall(
    book.milestones.map((m) => ({ id: m.milestone_code, plannedDate: m.planned_date })),
    book.waterfall_tasks.map((t) => ({
      id: t.waterfall_task_code, milestoneId: t.milestone_code, plannedStart: t.planned_start, plannedEnd: t.planned_end,
    })),
    book.sprints.map((s) => ({
      id: s.sprint_code, waterfallTaskId: s.waterfall_task_code ?? null, startDate: s.start_date, endDate: s.end_date,
    })),
    book.work_items.map((w) => ({
      id: w.work_item_code, sprintId: w.sprint_code ?? null, waterfallTaskId: w.waterfall_task_code ?? null,
    })),
  ).collisions;
}

// ---------------------------------------------------------------------------
// Commit
// ---------------------------------------------------------------------------

function validateDraft(draft: DraftWorkbook) {
  const raw: RawWorkbook = {
    milestones: draft.milestones ?? [],
    waterfall_tasks: draft.waterfall_tasks ?? [],
    release_trains: draft.release_trains ?? [],
    sprints: draft.sprints ?? [],
    work_items: draft.work_items ?? [],
  };
  const positions = (rows: unknown[]) => rows.map((_, i) => i + 1);
  return validateWorkbook(raw, {
    milestones: positions(raw.milestones),
    waterfall_tasks: positions(raw.waterfall_tasks),
    release_trains: positions(raw.release_trains),
    sprints: positions(raw.sprints),
    work_items: positions(raw.work_items),
  });
}

/**
 * Validates a finished draft and writes it to the project, exactly as an Excel import would: one
 * transaction, then critical path and derived dates. Callers must authorize the user first.
 */
export async function commitCoachDraftToProject(input: {
  projectId: string;
  draftWorkbook: DraftWorkbook;
}): Promise<ImportResult> {
  const draft = parseInput(DraftWorkbookSchema, input.draftWorkbook);
  if (SHEETS.every(({ key }) => !draft[key]?.length)) {
    return { ok: false, reason: "validation", errors: [wholeDraft("The draft is empty")] };
  }
  const result = validateDraft(draft);
  return "ok" in result ? result : importWorkbook(input.projectId, result);
}
