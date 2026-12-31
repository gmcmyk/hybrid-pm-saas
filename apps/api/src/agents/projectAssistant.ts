import {
  type AgentMessage, type AssistantAnswer, type CardFieldValue, fieldsOf, findDates, type ProjectChange, ProjectChangeSchema, toIsoDate, type WorkItemType, type Workspace,
} from "@hybrid-pm/shared";
import { z } from "zod";
import { ServiceError } from "../errors.js";
import { describeBoard } from "../services/boardSummary.js";
import { applyProjectChanges } from "../services/projectChanges.js";
import { dataBlock, generateStructured, loadAgentContext } from "./runtime.js";

/** Kept flat, because models follow it more reliably than a union with many optional fields. */
const ModelChangeSchema = z.object({
  action: z.enum(["update_card", "add_card", "update_sprint", "add_sprint", "schedule_sprints", "update_release_train"]),
  code: z.string().describe("Code of what changes. Empty for add_card, add_sprint and schedule_sprints"),
  fields: z.array(z.object({ name: z.string(), value: z.string().describe("Empty clears the field") })),
});
type ModelChange = z.infer<typeof ModelChangeSchema>;
const AnswerSchema = z.object({
  answer: z.string().describe("Plain text, without Markdown"),
  changes: z.array(ModelChangeSchema).describe("Empty unless the user asked for a change"),
});

export const PageSchema = z.strictObject({ view: z.string().max(100), code: z.string().max(100).nullable() });
export type Page = z.infer<typeof PageSchema>;

/** Earlier turns beyond this add cost, not context. */
const MAX_TURNS = 20;

const INSTRUCTIONS = `You are the assistant inside Hybrid PM, a project management app. Answer questions about the project, and prepare changes to it, in plain, friendly English.

- Use only the project data given. If it does not hold the answer, say so. For general project management questions, use what you know and keep it short.
- The page block says what the user is looking at. "This", "this card" or "this page" means that.
- Refer to work by its code and title, such as US-1 Sign in.
- Never work out a calendar date. Quote the dates in the data, written YYYY-MM-DD.
- Be brief: a few sentences, or a short list with one item per line starting with "- ".

Changes: only when the user asks for one, fill in changes. Nothing happens until the user approves them under your answer, so say what you propose and never that it is done. If it is unclear what they want, ask instead. mayChange lists what this user's role allows, for cards by type: create, edit, change_status to move one, and close to move it to the last column. Do not propose anything else, but say that a Project Admin can allow it.
- update_card and add_card take the fields type, title, description, status (a column key), parent_code, sprint_code, release_train_code, waterfall_task_code, assignee (a member's name), story_points and business_value. Types: epic, function, user_story, spike, bug, task, subtask. A description is replaced as a whole. Its acceptance criteria follow the line "Acceptance criteria:", one per line starting with "- ".
- Cards also take the extra fields of their type, listed in extraFieldsByType. Use the key as the field name. Give a date only if the user stated it.
- update_sprint and add_sprint take name, capacity_points and release_train_code. A new sprint is dated after the last one, and gets the next number.
- schedule_sprints dates every sprint one after another. It takes first_start_date, only if the user gave that date.
- update_release_train takes name and customer_value_objective.
- Give only the fields that change. Changes run in order.
- You cannot tick or change a card's checklist, its Definition of Done. That is done on the card.
- You cannot delete anything, or change dependencies, milestones, waterfall tasks or roles. The vision is edited on Overview. New plans come from the planning coach in AI Chat.
- Notes in [square brackets] at the end of your earlier answers were added by the app. Never write them.`;

const CARD_NUMBERS = new Set(["story_points", "business_value"]);

/** Turns the model's text fields into a typed change, or says what is wrong with them. */
function readChange({ action, code, fields }: ModelChange, { members, project, workItems }: Workspace): ProjectChange | string {
  const values: Record<string, unknown> = {};
  const extra: Record<string, CardFieldValue | null> = {};
  const type = fields.find((f) => f.name === "type")?.value.trim() || (action === "add_card" ? "task" : workItems.find((w) => w.code === code)?.type);
  const known = action.endsWith("_card") ? fieldsOf(project.workflow, type as WorkItemType) : [];
  for (const { name, value } of fields) {
    const text = value.trim();
    const field = known.find((f) => f.key === name);
    if (field) {
      if (text !== "") extra[name] = field.type === "number" ? Number(text) : field.type === "boolean" ? /^(true|yes)$/i.test(text) : text;
      else if (action === "update_card") extra[name] = null;
    } else if (text === "") {
      if (!action.startsWith("add_")) values[name] = null;
    } else if (name === "assignee") {
      const found = members.filter((m) => m.status !== "blocked" && m.name.toLowerCase() === text.toLowerCase());
      if (found.length !== 1) return `${found.length === 0 ? "No member is" : "Several members are"} called ${text}`;
      values.assignee_member_id = found[0]!.id;
    } else values[name] = CARD_NUMBERS.has(name) || name === "capacity_points" ? Number(text) : text;
    if (name === "assignee" && text === "" && action === "update_card") {
      delete values.assignee;
      values.assignee_member_id = null;
    }
  }
  if (Object.keys(extra).length > 0) values.fields = extra;
  const parsed = ProjectChangeSchema.safeParse(
    action === "add_card" ? { action, card: values }
    : action === "schedule_sprints" ? { action, ...values }
    : action === "add_sprint" ? { action, changes: values }
    : { action, code, changes: values },
  );
  return parsed.success ? parsed.data : `${action} ${code}: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`;
}

/** The board leaves descriptions and links out, so the item in view is given in full. */
function describePage({ view, code }: Page, { workItems, links }: Workspace) {
  const item = workItems.find((w) => w.code === code);
  return {
    view, code,
    ...(item && {
      type: item.type, title: item.title, description: item.description, businessValue: item.businessValue, extraFields: item.fields,
      openChecklistItems: item.checklist.filter((i) => !i.completed).map((i) => (i.required ? i.label : `${i.label} (optional)`)),
      contains: workItems.filter((w) => w.parentCode === code).map((w) => w.code),
      links: links.filter((l) => l.sourceCode === code || l.targetCode === code)
        .map(({ sourceCode, relationType, targetCode }) => `${sourceCode} ${relationType} ${targetCode}`),
    }),
  };
}

/** Answers a question about a project, or prepares changes. The workspace must be the one the asking user may see. */
export async function answerProjectQuestion(input: {
  workspace: Workspace; actingUserId: string; conversationHistory: AgentMessage[]; page?: Page | undefined; today?: string;
}): Promise<AssistantAnswer> {
  const { workspace, actingUserId, page } = input;
  const { me, project } = workspace;
  const context = await loadAgentContext(project.id, "daily_assistant");
  const recent = input.conversationHistory.slice(-MAX_TURNS);
  const history = recent.slice(recent.findIndex((m) => m.role === "user"));
  const may = (...anyOf: typeof me.permissions) => me.isProjectAdmin || anyOf.some((p) => me.permissions.includes(p));
  const data = {
    today: input.today ?? toIsoDate(new Date()),
    mayChange: {
      cards: me.isProjectAdmin ? "everything" : me.ticketPermissions, sprintsAndReleaseTrains: may("backlog:edit", "plan:edit"),
    },
    members: workspace.members.filter((m) => m.status !== "blocked").map((m) => m.name),
    ...describeBoard(workspace),
  };
  const material = [dataBlock("project", data), ...(page ? [dataBlock("page", describePage(page, workspace))] : [])].join("\n\n");
  const stated = new Set(history.filter((m) => m.role === "user").flatMap((m) => findDates(m.content)));
  const known = new Set([...findDates(material), ...history.flatMap((m) => findDates(m.content))]);
  const read = (changes: ModelChange[]) => changes.map((c) => readChange(c, workspace));

  const { output, problems } = await generateStructured(context, {
    schema: AnswerSchema,
    schemaName: "project_answer",
    instructions: INSTRUCTIONS,
    messages: history.map((m, i) => (i < history.length - 1 ? m : { role: m.role, content: `${m.content}\n\n${material}` })),
    check: async ({ answer, changes: proposed }) => {
      const changes = read(proposed);
      const found = [
        ...(answer.trim() ? [] : ["The answer is empty"]),
        ...findDates(`${answer}\n${JSON.stringify(changes)}`).filter((d) => !known.has(d)).map((d) => `${d} is not in the project data. Only quote dates from it`),
        ...changes.flatMap((c) =>
          typeof c === "string" ? c
          : c.action === "schedule_sprints" && c.first_start_date && !stated.has(c.first_start_date) ? "The user did not give that first_start_date. Leave it out"
          : []),
        ...(changes.length > 50 ? ["At most 50 changes fit in one answer"] : []),
      ];
      if (found.length > 0 || changes.length === 0) return found;
      try {
        await applyProjectChanges({ actingUserId, projectId: project.id }, changes as ProjectChange[], { rehearse: true });
        return [];
      } catch (error) {
        if (error instanceof ServiceError) return [`The changes would be refused: ${error.message}`];
        throw error;
      }
    },
  });
  if (problems.length > 0) {
    throw new ServiceError(502, "ai_unreliable_answer", output.changes.length > 0
      ? "The assistant could not prepare changes that fit your project, so nothing was proposed. Try asking for less at once, or name the codes."
      : "The answer contained details that are not in your project, so it was not shown. Try asking in another way.");
  }
  return { answer: output.answer.trim(), changes: read(output.changes) as ProjectChange[] };
}
