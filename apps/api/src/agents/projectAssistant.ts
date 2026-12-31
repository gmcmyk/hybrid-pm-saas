import { type AgentMessage, findDates, toIsoDate, type Workspace } from "@hybrid-pm/shared";
import { z } from "zod";
import { ServiceError } from "../errors.js";
import { describeBoard } from "../services/boardSummary.js";
import { dataBlock, generateStructured, loadAgentContext } from "./runtime.js";

const AnswerSchema = z.object({ answer: z.string().describe("Plain text, without Markdown") });

/** Earlier turns beyond this add cost, not context. */
const MAX_TURNS = 20;

const INSTRUCTIONS = `You are the assistant inside Hybrid PM, a project management app. Answer questions about the project in plain, friendly English.

- Use only the project data given. If it does not hold the answer, say so. For general project management questions, use what you know and keep it short.
- Refer to work by its code and title, such as US-1 Sign in.
- Never work out a calendar date. Quote the dates in the data, written YYYY-MM-DD.
- You can only read. If asked to change something, say where to do it: move cards on Kanban, edit the vision on Overview, regroup work with "Plan trains and sprints with AI" on Release Train, draft new work with the planning coach by typing "Build a plan", or connect Claude Code under Developer Access to add and edit work items.
- Be brief: a few sentences, or a short list with one item per line starting with "- ".`;

/** Answers a question about a project. The workspace must be the one the asking user may see. */
export async function answerProjectQuestion(input: {
  workspace: Workspace; conversationHistory: AgentMessage[]; today?: string;
}): Promise<{ answer: string }> {
  const { workspace } = input;
  const context = await loadAgentContext(workspace.project.id, "daily_assistant");
  const recent = input.conversationHistory.slice(-MAX_TURNS);
  const history = recent.slice(recent.findIndex((m) => m.role === "user"));
  const data = { today: input.today ?? toIsoDate(new Date()), ...describeBoard(workspace) };
  const known = new Set([...findDates(JSON.stringify(data)), ...history.flatMap((m) => findDates(m.content))]);

  const { output, problems } = await generateStructured(context, {
    schema: AnswerSchema,
    schemaName: "project_answer",
    instructions: INSTRUCTIONS,
    messages: history.map((m, i) => (i < history.length - 1 ? m : { role: m.role, content: `${m.content}\n\n${dataBlock("project", data)}` })),
    check: ({ answer }) => [
      ...(answer.trim() ? [] : ["The answer is empty"]),
      ...findDates(answer).filter((d) => !known.has(d)).map((d) => `${d} is not in the project data. Only quote dates from it`),
    ],
  });
  if (problems.length > 0) throw new ServiceError(502, "ai_unreliable_answer", "The answer contained details that are not in your project, so it was not shown. Try asking in another way.");
  return { answer: output.answer.trim() };
}
