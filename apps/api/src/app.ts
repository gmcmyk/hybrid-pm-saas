import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import { ProjectAiConfigPatchSchema } from "@hybrid-pm/shared";
import Fastify, { type FastifyRequest } from "fastify";
import { z } from "zod";
import { parseInput, ServiceError } from "./errors.js";
import { agentsRouter } from "./routers/agents.router.js";
import { devRouter } from "./routers/dev.router.js";
import { mcpRouter } from "./routers/mcp.router.js";
import { sysadminRouter } from "./routers/sysadmin.router.js";
import { workspaceRouter } from "./routers/workspace.router.js";
import { generateExcelTemplateBuffer, parseAndImportExcelWorkbook, TEMPLATE_FILE_NAME } from "./services/excelIngestion.js";
import { requireProjectPermission, updateProjectAiConfig } from "./services/projectGovernance.js";
import { provisionProject } from "./services/projectProvisioner.js";
import { createOrganization } from "./services/systemAdmin.js";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const text = z.string().trim().min(1).max(200);
const organizationBody = z.strictObject({
  name: text,
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lower-case letters, digits and single hyphens").max(100),
});
const projectBody = z.strictObject({
  organizationId: z.uuid(),
  name: text,
  code: z.string().trim().min(1).max(50),
  description: z.string().trim().optional(),
  initialProjectAdminUserId: z.uuid(),
  sprintCadenceDays: z.int().min(1).max(365).optional(),
  templateIds: z
    .strictObject({
      roles: z.uuid().optional(),
      kanban: z.uuid().optional(),
      methodology: z.uuid().optional(),
      aiPreset: z.uuid().optional(),
    })
    .optional(),
});
const projectParams = z.object({ projectId: z.uuid() });

export interface AppOptions {
  /**
   * Trusts the `x-user-id` header as the signed-in user. A stand-in for local development and
   * tests until Clerk sign-in exists. When false, every protected route answers 401.
   */
  allowDevAuth: boolean;
  webOrigin?: string | undefined;
  logger?: boolean;
}

export async function buildApp({ allowDevAuth, webOrigin, logger = false }: AppOptions) {
  const app = Fastify({ logger });
  await app.register(cors, { origin: webOrigin ?? false, methods: ["GET", "POST", "PUT", "PATCH"] });
  await app.register(multipart, { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

  const authenticate = (request: FastifyRequest): string => {
    const userId = z.uuid().safeParse(request.headers["x-user-id"]);
    if (!allowDevAuth || !userId.success) throw new ServiceError(401, "unauthenticated", "Sign-in required");
    return userId.data;
  };

  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) request.log.error(error);
    if (status < 500 || error instanceof ServiceError) return reply.status(status).send({ error: error.code ?? "bad_request", message: error.message });
    return reply.status(500).send({ error: "internal_error", message: "Something went wrong" });
  });

  app.get("/health", async () => ({ status: "ok" }));

  app.get("/api/templates/excel", async (_request, reply) =>
    reply
      .type(XLSX_TYPE)
      .header("content-disposition", `attachment; filename="${TEMPLATE_FILE_NAME}"`)
      .send(await generateExcelTemplateBuffer()),
  );

  app.post("/api/sysadmin/organizations", async (request, reply) => {
    const sysadminUserId = authenticate(request);
    const body = parseInput(organizationBody, request.body);
    return reply.status(201).send(await createOrganization({ sysadminUserId, ...body }));
  });

  app.post("/api/sysadmin/projects", async (request, reply) => {
    const sysadminUserId = authenticate(request);
    const body = parseInput(projectBody, request.body);
    return reply.status(201).send(await provisionProject({ sysadminUserId, ...body }));
  });

  app.post("/api/projects/:projectId/import-excel", async (request, reply) => {
    const actingUserId = authenticate(request);
    const { projectId } = parseInput(projectParams, request.params);
    await requireProjectPermission({ actingUserId, projectId }, "plan:edit");
    const file = await request.file();
    if (!file) throw new ServiceError(400, "file_required", "Upload an .xlsx file as multipart form data");
    const result = await parseAndImportExcelWorkbook({ projectId, fileBuffer: await file.toBuffer() });
    return reply.status(result.ok ? 201 : 422).send(result);
  });

  app.patch("/api/projects/:projectId/ai-config", async (request) => {
    const actingUserId = authenticate(request);
    const { projectId } = parseInput(projectParams, request.params);
    const aiConfig = parseInput(ProjectAiConfigPatchSchema, request.body);
    return updateProjectAiConfig({ actingUserId, projectId, aiConfig });
  });

  await app.register(agentsRouter, { authenticate });
  await app.register(mcpRouter, { authenticate, webOrigin });
  await app.register(sysadminRouter, { authenticate });
  await app.register(workspaceRouter, { authenticate });
  if (allowDevAuth) await app.register(devRouter);

  return app;
}
