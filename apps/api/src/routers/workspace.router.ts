import {
  ChecklistChangeSchema, CustomFieldsByTypeSchema, KanbanConfigSchema, MeetingUpdateSchema, type MoveResult, ProjectChangesSchema, ProjectDodPolicySchema,
  ProjectPermissionSchema,
} from "@hybrid-pm/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { parseInput } from "../errors.js";
import { getCurrentUser } from "../services/currentUser.js";
import { updateCustomFields } from "../services/cardFields.js";
import { changeChecklist, updateDodPolicy } from "../services/definitionOfDone.js";
import { applyProjectChanges } from "../services/projectChanges.js";
import {
  blockProjectMember,
  inviteOrUpdateProjectMember,
  requireProjectPermission,
  TicketPermissionsUpdateSchema,
  updateProjectDescription,
  updateProjectKanbanConfig,
  updateProjectRolePermissions,
  updateProjectSprintCadence,
  updateTicketPermissions,
} from "../services/projectGovernance.js";
import { getProjectSettings, getWorkspace, updateWorkItemStatus } from "../services/projectWorkspace.js";
import { convertActionItem, getCeremonies, saveMeeting } from "../services/sprintCeremonies.js";

const params = z.object({ projectId: z.uuid() });
const sprintParams = z.object({ sprintCode: z.string().trim().min(1).max(100) });
const memberBody = z.strictObject({
  email: z.string(),
  name: z.string().trim().min(1).max(200).optional(),
  projectRoleId: z.uuid(),
  status: z.enum(["invited", "active"]).optional(),
});

/** Reading and running a project. Project Admin rights are checked inside the governance services. */
export async function workspaceRouter(
  app: FastifyInstance,
  { authenticate }: { authenticate: (request: FastifyRequest) => string },
): Promise<void> {
  const actionOf = (request: FastifyRequest) => ({
    actingUserId: authenticate(request),
    projectId: parseInput(params, request.params).projectId,
  });

  app.get("/api/me", (request) => getCurrentUser(authenticate(request)));

  app.get("/api/projects/:projectId/workspace", async (request) =>
    getWorkspace(await requireProjectPermission(actionOf(request), "project:view")),
  );

  app.get("/api/projects/:projectId/settings", async (request) =>
    getProjectSettings(await requireProjectPermission(actionOf(request), "project:configure")),
  );

  app.patch("/api/projects/:projectId/work-items/:workItemId", async (request): Promise<MoveResult> => {
    const scope = await requireProjectPermission(actionOf(request), "project:view");
    const { workItemId } = parseInput(z.object({ workItemId: z.uuid() }), request.params);
    const { status } = parseInput(z.strictObject({ status: z.string() }), request.body);
    return { warnings: await updateWorkItemStatus(scope, workItemId, status) };
  });

  app.patch("/api/projects/:projectId/work-items/:workItemId/checklist", async (request, reply) => {
    const action = actionOf(request);
    const access = await requireProjectPermission(action, "project:view");
    const { workItemId } = parseInput(z.object({ workItemId: z.uuid() }), request.params);
    await changeChecklist(access, action.actingUserId, workItemId, parseInput(ChecklistChangeSchema, request.body));
    return reply.status(204).send();
  });

  /** Card edits, and changes the assistant proposed. Each kind of change checks its own permission. */
  app.post("/api/projects/:projectId/changes", async (request): Promise<MoveResult> => {
    const action = actionOf(request);
    const { changes } = parseInput(z.strictObject({ changes: ProjectChangesSchema }), request.body);
    return { warnings: await applyProjectChanges(action, changes) };
  });

  app.get("/api/projects/:projectId/sprints/:sprintCode/ceremonies", async (request) =>
    getCeremonies(await requireProjectPermission(actionOf(request), "project:view"), parseInput(sprintParams, request.params).sprintCode),
  );

  app.patch("/api/projects/:projectId/sprints/:sprintCode/ceremonies", async (request, reply) => {
    const access = await requireProjectPermission(actionOf(request), "backlog:edit", "plan:edit");
    await saveMeeting(access, parseInput(sprintParams, request.params).sprintCode, parseInput(MeetingUpdateSchema, request.body));
    return reply.status(204).send();
  });

  app.post("/api/projects/:projectId/sprints/:sprintCode/ceremonies/actions/:actionId/convert", async (request, reply) => {
    const access = await requireProjectPermission(actionOf(request), "backlog:edit", "plan:edit");
    const { sprintCode, actionId } = parseInput(sprintParams.extend({ actionId: z.string().min(1).max(64) }), request.params);
    return reply.status(201).send({ code: await convertActionItem(access, sprintCode, actionId) });
  });

  app.put("/api/projects/:projectId/members", async (request) =>
    inviteOrUpdateProjectMember({ ...actionOf(request), ...parseInput(memberBody, request.body) }),
  );

  app.post("/api/projects/:projectId/members/:memberId/block", async (request) => {
    const { memberId } = parseInput(z.object({ memberId: z.uuid() }), request.params);
    return blockProjectMember({ ...actionOf(request), memberId });
  });

  app.patch("/api/projects/:projectId/roles/:projectRoleId", async (request) => {
    const { projectRoleId } = parseInput(z.object({ projectRoleId: z.uuid() }), request.params);
    const { permissions } = parseInput(z.strictObject({ permissions: z.array(ProjectPermissionSchema) }), request.body);
    return updateProjectRolePermissions({ ...actionOf(request), projectRoleId, permissions });
  });

  app.patch("/api/projects/:projectId/governance/ticket-permissions", async (request, reply) => {
    const { roles } = parseInput(z.strictObject({ roles: TicketPermissionsUpdateSchema }), request.body);
    await updateTicketPermissions({ ...actionOf(request), roles });
    return reply.status(204).send();
  });

  app.patch("/api/projects/:projectId/governance/dod-policy", async (request, reply) => {
    await updateDodPolicy({ ...actionOf(request), dodPolicy: parseInput(ProjectDodPolicySchema, request.body) });
    return reply.status(204).send();
  });

  app.patch("/api/projects/:projectId/governance/custom-fields", async (request, reply) => {
    await updateCustomFields({ ...actionOf(request), customFieldsByType: parseInput(CustomFieldsByTypeSchema, request.body) });
    return reply.status(204).send();
  });

  app.patch("/api/projects/:projectId/kanban", async (request) =>
    updateProjectKanbanConfig({ ...actionOf(request), kanbanConfig: parseInput(KanbanConfigSchema, request.body) }),
  );

  app.patch("/api/projects/:projectId/description", async (request) => {
    const { description } = parseInput(z.strictObject({ description: z.string() }), request.body);
    return { description: await updateProjectDescription({ ...actionOf(request), description }) };
  });

  app.patch("/api/projects/:projectId/sprint-cadence", async (request) => {
    const { sprintCadenceDays } = parseInput(z.strictObject({ sprintCadenceDays: z.int() }), request.body);
    return { sprintCadenceDays: await updateProjectSprintCadence({ ...actionOf(request), sprintCadenceDays }) };
  });
}
