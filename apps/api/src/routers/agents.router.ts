import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { generateMemberDailyBriefing } from "../agents/dailyTriage.js";
import { ImportErrorsSchema, RawSheetsSchema, suggestExcelRepairs } from "../agents/excelNormalizer.js";
import {
  commitCoachDraftToProject,
  ConversationHistorySchema,
  DraftWorkbookSchema,
  runMethodologyCoachStep,
} from "../agents/methodologyCoach.js";
import { proposeReleaseTrainsAndSprints } from "../agents/releaseTrainPlanner.js";
import { parseInput, ServiceError } from "../errors.js";
import { requireProjectPermission } from "../services/projectGovernance.js";

const projectParams = z.object({ projectId: z.uuid() });
const memberParams = z.object({ projectId: z.uuid(), memberId: z.uuid() });
const stepBody = z.strictObject({
  conversationHistory: ConversationHistorySchema,
  currentDraftWorkbook: DraftWorkbookSchema.optional(),
});
const commitBody = z.strictObject({ draftWorkbook: DraftWorkbookSchema });
const repairBody = z.strictObject({ rawSheetsJson: RawSheetsSchema, validationErrors: ImportErrorsSchema });

/** Drafts and uploaded sheets can be larger than Fastify's 1 MB default. */
const largeBody = { bodyLimit: 5 * 1024 * 1024 };

export async function agentsRouter(
  app: FastifyInstance,
  { authenticate }: { authenticate: (request: FastifyRequest) => string },
): Promise<void> {
  /** Planning agents need `plan:edit`: they read the whole plan, and each call costs money. */
  const authorizePlanner = async (request: FastifyRequest): Promise<string> => {
    const actingUserId = authenticate(request);
    const { projectId } = parseInput(projectParams, request.params);
    await requireProjectPermission({ actingUserId, projectId }, "plan:edit");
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

  app.post("/api/projects/:projectId/agents/planning/propose-trains", async (request) =>
    proposeReleaseTrainsAndSprints({ projectId: await authorizePlanner(request) }),
  );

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
