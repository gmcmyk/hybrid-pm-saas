/** Typed access to every API endpoint. Requests go through the /api/backend rewrite. */
import type {
  AgentMessage, ApiError, ApprovedPatch, AssistantAnswer, ChecklistChange, CoachResponse, CurrentUser, CustomFieldsByType, DailyBriefing, DraftWorkbook,
  ImportResult, ImportRowError, KanbanConfig, MeetingUpdate, ModelRegistryEntry, MoveResult, ProjectAiConfig, ProjectAiConfigPatch, ProjectChange,
  ProjectDodPolicy,
  ProjectPermission, ProjectSettings, RawSheets, ReleaseTrainPlan, RoleTicketPermissions, ReleaseTrainProposal, RepairSuggestions,
  RetroDraft, SprintCeremonies,
  ScheduleWarning, SysadminOverview, WorkflowConfig, Workspace,
} from "@hybrid-pm/shared";

const BASE = "/api/backend";
export const EXCEL_TEMPLATE_URL = `${BASE}/templates/excel`;

export class ApiRequestError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = "ApiRequestError";
  }
}

export const errorMessage = (error: unknown): string =>
  error instanceof ApiRequestError ? error.message : "Something went wrong. Reload the page and try again.";

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH";
  json?: unknown;
  form?: FormData;
  /** Statuses whose body is a normal answer, not an error. */
  accept?: number[];
}

async function send<T>(userId: string | null, path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (userId) headers["x-user-id"] = userId; // Replaced by a Clerk session once sign-in exists.
  if (options.json !== undefined) headers["content-type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.form ?? (options.json === undefined ? null : JSON.stringify(options.json)),
      cache: "no-store",
    });
  } catch {
    throw new ApiRequestError(0, "offline", "The server cannot be reached. Check your connection and try again.");
  }
  if (response.status === 204) return undefined as T;
  const body: unknown = await response.json().catch(() => null);
  if (response.ok || options.accept?.includes(response.status)) return body as T;
  const error = body as Partial<ApiError> | null;
  // The rewrite answers with a plain 500 when nothing listens on the API port.
  const message = error?.message ?? "The API is not answering. Start it with pnpm dev, then reload the page.";
  throw new ApiRequestError(response.status, error?.error ?? "unavailable", message);
}

/** Local development only. */
export const listDevUsers = () => send<CurrentUser[]>(null, "/dev/users");

export interface TriedRequest {
  status: number;
  milliseconds: number;
  body: unknown;
}
/** Sends a read and reports the raw answer, for the developer page. */
export async function tryRequest(userId: string, path: string): Promise<TriedRequest> {
  const started = performance.now();
  const response = await fetch(`${BASE}${path}`, { headers: { "x-user-id": userId }, cache: "no-store" }).catch(() => {
    throw new ApiRequestError(0, "offline", "The server cannot be reached. Check your connection and try again.");
  });
  const body: unknown = await response.json().catch(() => null);
  return { status: response.status, milliseconds: Math.round(performance.now() - started), body };
}

/** `onWarnings` hears about cards that moved although their Definition of Done was not met. */
export function createApiClient(userId: string, onWarnings: (warnings: string[]) => void) {
  const get = <T>(path: string) => send<T>(userId, path);
  const write = <T>(method: "POST" | "PUT" | "PATCH", path: string, json: unknown = {}, accept: number[] = []) =>
    send<T>(userId, path, { method, json, accept });

  const report = ({ warnings }: MoveResult) => onWarnings(warnings);

  const ceremonies = (projectId: string, sprintCode: string) => `/projects/${projectId}/sprints/${encodeURIComponent(sprintCode)}/ceremonies`;

  return {
    me: () => get<CurrentUser>("/me"),

    // System Admin
    overview: () => get<SysadminOverview>("/sysadmin/overview"),
    createUser: (input: { name: string; email: string }) => write<{ id: string }>("POST", "/sysadmin/users", input),
    createOrganization: (input: { name: string; slug: string }) => write<{ id: string }>("POST", "/sysadmin/organizations", input),
    provisionProject: (input: {
      organizationId: string; name: string; code: string; description?: string; initialProjectAdminUserId: string; sprintCadenceDays?: number;
    }) => write<{ project: { id: string } }>("POST", "/sysadmin/projects", input),
    setTierModel: ({ tierKey, ...model }: ModelRegistryEntry) => write<ModelRegistryEntry>("PUT", `/sysadmin/models/${tierKey}`, model),

    // Planning data
    workspace: (projectId: string) => get<Workspace>(`/projects/${projectId}/workspace`),
    moveWorkItem: (projectId: string, workItemId: string, status: string) =>
      write<MoveResult>("PATCH", `/projects/${projectId}/work-items/${workItemId}`, { status }).then(report),
    changeChecklist: (projectId: string, workItemId: string, change: ChecklistChange) =>
      write<void>("PATCH", `/projects/${projectId}/work-items/${workItemId}/checklist`, change),

    /** Makes all the changes or none. */
    applyChanges: (projectId: string, changes: ProjectChange[]) => 
      write<MoveResult>("POST", `/projects/${projectId}/changes`, { changes }).then(report),

    // Sprint meetings
    ceremonies: (projectId: string, sprintCode: string) => get<SprintCeremonies>(ceremonies(projectId, sprintCode)),
    saveMeeting: (projectId: string, sprintCode: string, update: MeetingUpdate) => write<void>("PATCH", ceremonies(projectId, sprintCode), update),
    convertAction: (projectId: string, sprintCode: string, actionId: string) =>
      write<{ code: string }>("POST", `${ceremonies(projectId, sprintCode)}/actions/${encodeURIComponent(actionId)}/convert`),
    /** A paid AI call. */
    draftRetro: (projectId: string, sprintCode: string) => write<RetroDraft>("POST", `${ceremonies(projectId, sprintCode)}/ai-draft`),

    // Project governance
    settings: (projectId: string) => get<ProjectSettings>(`/projects/${projectId}/settings`),
    saveMember: (projectId: string, input: { email: string; name?: string; projectRoleId: string; status?: "invited" | "active" }) =>
      write<{ id: string }>("PUT", `/projects/${projectId}/members`, input),
    blockMember: (projectId: string, memberId: string) => write<{ id: string }>("POST", `/projects/${projectId}/members/${memberId}/block`),
    saveRolePermissions: (projectId: string, roleId: string, permissions: ProjectPermission[]) =>
      write<{ id: string }>("PATCH", `/projects/${projectId}/roles/${roleId}`, { permissions }),
    saveTicketPermissions: (projectId: string, roles: { projectRoleId: string; ticketPermissions: RoleTicketPermissions }[]) =>
      write<void>("PATCH", `/projects/${projectId}/governance/ticket-permissions`, { roles }),
    saveDodPolicy: (projectId: string, policy: ProjectDodPolicy) => write<void>("PATCH", `/projects/${projectId}/governance/dod-policy`, policy),
    saveCustomFields: (projectId: string, fields: CustomFieldsByType) => write<void>("PATCH", `/projects/${projectId}/governance/custom-fields`, fields),
    saveKanban: (projectId: string, config: KanbanConfig) => write<WorkflowConfig>("PATCH", `/projects/${projectId}/kanban`, config),
    saveDescription: (projectId: string, description: string) =>
      write<{ description: string | null }>("PATCH", `/projects/${projectId}/description`, { description }),
    saveSprintCadence: (projectId: string, sprintCadenceDays: number) =>
      write<{ sprintCadenceDays: number }>("PATCH", `/projects/${projectId}/sprint-cadence`, { sprintCadenceDays }),
    saveAiConfig: (projectId: string, patch: ProjectAiConfigPatch) => write<ProjectAiConfig>("PATCH", `/projects/${projectId}/ai-config`, patch),

    // Excel
    importExcel: (projectId: string, file: File) => {
      const form = new FormData();
      form.append("file", file);
      return send<ImportResult>(userId, `/projects/${projectId}/import-excel`, { method: "POST", form, accept: [422] });
    },
    suggestRepairs: (projectId: string, rawSheetsJson: RawSheets, validationErrors: ImportRowError[]) =>
      write<RepairSuggestions>("POST", `/projects/${projectId}/agents/excel/suggest-repairs`, { rawSheetsJson, validationErrors }),
    applyRepairs: (projectId: string, rawSheetsJson: RawSheets, patches: ApprovedPatch[]) =>
      write<ImportResult>("POST", `/projects/${projectId}/agents/excel/apply-repairs`, { rawSheetsJson, patches }, [422]),

    // AI agents
    askAssistant: (projectId: string, conversationHistory: AgentMessage[], page?: { view: string; code: string | null }) =>
      write<AssistantAnswer>("POST", `/projects/${projectId}/agents/assistant/ask`, { conversationHistory, page }),
    coachStep: (projectId: string, conversationHistory: AgentMessage[], currentDraftWorkbook: DraftWorkbook) =>
      write<CoachResponse>("POST", `/projects/${projectId}/agents/coach/step`, { conversationHistory, currentDraftWorkbook }),
    coachCommit: (projectId: string, draftWorkbook: DraftWorkbook) =>
      write<ImportResult>("POST", `/projects/${projectId}/agents/coach/commit`, { draftWorkbook }, [422]),
    proposeTrains: (projectId: string) => write<ReleaseTrainProposal>("POST", `/projects/${projectId}/agents/planning/propose-trains`),
    applyTrains: (projectId: string, plan: ReleaseTrainPlan) =>
      write<{ releaseTrains: number; sprints: number; workItems: number; scheduleWarnings: ScheduleWarning[] }>(
        "POST", `/projects/${projectId}/agents/planning/apply-trains`, plan,
      ),
    dailyTriage: (projectId: string, memberId: string) => get<DailyBriefing>(`/projects/${projectId}/members/${memberId}/daily-triage`),
  };
}
export type ApiClient = ReturnType<typeof createApiClient>;
