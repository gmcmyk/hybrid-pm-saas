import { ApprovedPatchSchema, DraftWorkbookSchema, RawSheetsSchema, ReleaseTrainPlanSchema } from "@hybrid-pm/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { generateMemberDailyBriefing } from "../agents/dailyTriage.js";
import { ImportErrorsSchema, suggestExcelRepairs } from "../agents/excelNormalizer.js";
import {
  commitCoachDraftToProject,
  ConversationHistorySchema,
  runMethodologyCoachStep,
} from "../agents/methodologyCoach.js";
import { answerProjectQuestion, PageSchema } from "../agents/projectAssistant.js";
import { applyReleaseTrainPlan, proposeReleaseTrainsAndSprints } from "../agents/releaseTrainPlanner.js";
import { draftRetrospective } from "../agents/retrospective.js";
import { parseInput, ServiceError } from "../errors.js";
import { importRepairedSheets } from "../services/excelIngestion.js";
import { requireProjectPermission } from "../services/projectGovernance.js";
import { getWorkspace } from "../services/projectWorkspace.js";
import { getCeremonies } from "../services/sprintCeremonies.js";

const projectParams = z.object({ projectId: z.uuid() });
const memberParams = z.object({ projectId: z.uuid(), memberId: z.uuid() });
const stepBody = z.strictObject({
  conversationHistory: ConversationHistorySchema,
  currentDraftWorkbook: DraftWorkbookSchema.optional(),
});
const askBody = z.strictObject({ conversationHistory: ConversationHistorySchema, page: PageSchema.optional() });
const commitBody = z.strictObject({ draftWorkbook: DraftWorkbookSchema });
const repairBody = z.strictObject({ rawSheetsJson: RawSheetsSchema, validationErrors: ImportErrorsSchema });

const applyRepairsBody = z.strictObject({ rawSheetsJson: RawSheetsSchema, patches: z.array(ApprovedPatchSchema).max(5000) });

/** Drafts and uploaded sheets can be larger than Fastify's 1 MB default. */
const largeBody = { bodyLimit: 5 * 1024 * 1024 };

export async function agentsRouter(
  app: FastifyInstance,
  { authenticate }: { authenticate: (request: FastifyRequest) => string },
): Promise<void> {
  /** Planning agents need edit rights: they read the whole plan, and each call costs money. */
  const authorizePlanner = async (request: FastifyRequest, { allowBacklogEditors = false } = {}): Promise<string> => {
    const actingUserId = authenticate(request);
    const { projectId } = parseInput(projectParams, request.params);
    await requireProjectPermission({ actingUserId, projectId }, "plan:edit", ...(allowBacklogEditors ? (["backlog:edit"] as const) : []));
    return projectId;
  };

  app.post("/api/projects/:projectId/agents/coach/step", largeBody, async (request) => {
    const projectId = await authorizePlanner(request);
    return runMethodologyCoachStep({ projectId, ...parseInput(stepBody, request.body) });
  });

  app.post("/api/projects/:projectId/agents/coach/commit", largeBody, async (request, reply) => {
    const projectId = await authorizePlanner(request);
    const result = await commitCoachDraftToProject({ projectId, ...parseInput(commitBody, request.body) });
    return reply.status(result.ok ? 201 : 422).send(result);
  });

  app.post("/api/projects/:projectId/agents/excel/suggest-repairs", largeBody, async (request) => {
    const projectId = await authorizePlanner(request);
    return suggestExcelRepairs({ projectId, ...parseInput(repairBody, request.body) });
  });

  app.post("/api/projects/:projectId/agents/excel/apply-repairs", largeBody, async (request, reply) => {
    const projectId = await authorizePlanner(request);
    const { rawSheetsJson, patches } = parseInput(applyRepairsBody, request.body);
    const result = await importRepairedSheets({ projectId, rawSheets: rawSheetsJson, patches });
    return reply.status(result.ok ? 201 : 422).send(result);
  });

  // Product Owners plan release trains too, and they hold backlog:edit rather than plan:edit.
  app.post("/api/projects/:projectId/agents/planning/propose-trains", async (request) =>
    proposeReleaseTrainsAndSprints({ projectId: await authorizePlanner(request, { allowBacklogEditors: true }) }),
  );

  app.post("/api/projects/:projectId/agents/planning/apply-trains", largeBody, async (request) => {
    const projectId = await authorizePlanner(request, { allowBacklogEditors: true });
    return applyReleaseTrainPlan({ projectId, plan: parseInput(ReleaseTrainPlanSchema, request.body) });
  });

  /** Answers and prepares changes from what the member can see, so the plan is loaded with their own access. */
  app.post("/api/projects/:projectId/agents/assistant/ask", largeBody, async (request) => {
    const actingUserId = authenticate(request);
    const { projectId } = parseInput(projectParams, request.params);
    const access = await requireProjectPermission({ actingUserId, projectId }, "project:view");
    const { conversationHistory, page } = parseInput(askBody, request.body);
    return answerProjectQuestion({ workspace: await getWorkspace(access), actingUserId, conversationHistory, page });
  });

  /** For people who can save the notes, as each call costs money. The draft itself is not saved. */
  app.post("/api/projects/:projectId/sprints/:sprintCode/ceremonies/ai-draft", async (request) => {
    const actingUserId = authenticate(request);
    const { projectId, sprintCode } = parseInput(projectParams.extend({ sprintCode: z.string().min(1).max(100) }), request.params);
    const access = await requireProjectPermission({ actingUserId, projectId }, "backlog:edit", "plan:edit");
    const ceremonies = await getCeremonies(access, sprintCode);
    return draftRetrospective({ workspace: await getWorkspace(access), sprintCode, ceremonies });
  });

  /** Members see their own briefing; Project Admins see anyone's. */
  app.get("/api/projects/:projectId/members/:memberId/daily-triage", async (request) => {
    const actingUserId = authenticate(request);
    const { projectId, memberId } = parseInput(memberParams, request.params);
    const access = await requireProjectPermission({ actingUserId, projectId }, "project:view");
    if (access.memberId !== memberId && !access.isProjectAdmin) {
      throw new ServiceError(403, "forbidden", "You can only see your own briefing");
    }
    return generateMemberDailyBriefing({ projectId, projectMemberId: memberId });
  });
}
