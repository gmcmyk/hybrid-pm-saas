import { findDates, type RetroDraft, type SprintCeremonies, type Workspace } from "@hybrid-pm/shared";
import { z } from "zod";
import { ServiceError } from "../errors.js";
import { dataBlock, generateStructured, loadAgentContext } from "./runtime.js";

const MAX_ACTIONS = 5;
const DraftSchema = z.object({
  went_well: z.array(z.string()).describe("One short sentence each"),
  needs_improvement: z.array(z.string()).describe("One short sentence each"),
  action_items: z.array(z.string()).describe("One small, concrete step each, starting with a verb"),
});

const INSTRUCTIONS = `You prepare a first draft of a sprint retrospective in Hybrid PM, a project management app. The team will correct it.

- Use only the sprint data given: its goal, its cards by column, its points, and the notes the team has written.
- Say what the data shows. Do not guess at feelings, causes or people, and never blame anyone.
- Give two to four points under each heading, and at most ${MAX_ACTIONS} actions. Give fewer if there is little to go on.
- Do not repeat what the team has already written.
- Refer to cards by code and title, such as US-1 Sign in. Never work out a calendar date.
- Write plain, friendly English, without Markdown.`;

const CARD_CODE = /\b(?:EP|FN|US|SPK|BUG|TSK|SUB)-\d+\b/g;

/** Drafts a retrospective from what the sprint holds. Saves nothing. */
export async function draftRetrospective({ workspace, sprintCode, ceremonies }: {
  workspace: Workspace; sprintCode: string; ceremonies: SprintCeremonies;
}): Promise<RetroDraft> {
  const { project, sprints, workItems } = workspace;
  const sprint = sprints.find((s) => s.code === sprintCode);
  if (!sprint) throw new ServiceError(404, "sprint_not_found", `This project has no sprint ${sprintCode}`);
  const cards = workItems.filter((w) => w.sprintCode === sprintCode);
  if (cards.length === 0) throw new ServiceError(409, "nothing_to_review", "This sprint has no cards yet, so there is nothing to draft from");

  const context = await loadAgentContext(project.id, "daily_assistant");
  const { planning, review, retro } = ceremonies;
  const done = project.workflow.columns.at(-1)!.key;
  const sum = (items: typeof cards) => items.reduce((total, w) => total + (w.storyPoints ?? 0), 0);
  const material = dataBlock("sprint", {
    code: sprint.code, name: sprint.name, startDate: sprint.startDate, endDate: sprint.endDate, goal: planning.sprintGoal,
    capacityPoints: sprint.capacityPoints, plannedPoints: sum(cards), finishedPoints: sum(cards.filter((w) => w.status === done)),
    columns: project.workflow.columns.map((c) => ({
      name: c.name, isDone: c.key === done,
      cards: cards.filter((w) => w.status === c.key).map((w) => ({
        code: w.code, type: w.type, title: w.title, storyPoints: w.storyPoints,
        openRequiredChecks: w.checklist.filter((i) => i.required && !i.completed).length,
      })),
    })),
    reviewNotes: { demoSummary: review.demoSummary, stakeholderFeedback: review.stakeholderFeedback },
    teamNotes: { wentWell: retro.wentWell, needsImprovement: retro.needsImprovement, actions: retro.actionItems.map((a) => a.title) },
  });
  const knownDates = new Set(findDates(material));
  const knownCodes = new Set(material.match(CARD_CODE));

  const { output, problems } = await generateStructured(context, {
    schema: DraftSchema,
    schemaName: "retrospective_draft",
    instructions: INSTRUCTIONS,
    messages: [{ role: "user", content: `Draft the retrospective of this sprint.\n\n${material}` }],
    check: (draft) => {
      const written = JSON.stringify(draft);
      return [
        ...(draft.went_well.length + draft.needs_improvement.length + draft.action_items.length === 0 ? ["The draft is empty"] : []),
        ...(draft.action_items.length > MAX_ACTIONS ? [`Give at most ${MAX_ACTIONS} actions`] : []),
        ...(draft.action_items.some((a) => a.trim() === "" || a.length > 500) ? ["Every action needs 1 to 500 characters"] : []),
        ...findDates(written).filter((d) => !knownDates.has(d)).map((d) => `${d} is not in the sprint data`),
        ...(written.match(CARD_CODE) ?? []).filter((c) => !knownCodes.has(c)).map((c) => `${c} is not a card of this sprint`),
      ];
    },
  });
  if (problems.length > 0) {
    throw new ServiceError(502, "ai_unreliable_answer", "The draft named cards or dates that are not in this sprint, so it was not shown. Try again.");
  }
  const lines = (points: string[]) => points.map((p) => p.trim()).filter(Boolean).map((p) => `- ${p}`).join("\n");
  return { wentWell: lines(output.went_well), needsImprovement: lines(output.needs_improvement), actionItems: output.action_items.map((a) => a.trim()) };
}
