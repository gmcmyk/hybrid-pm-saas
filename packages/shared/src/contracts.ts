/** Request and response shapes shared by the API and the web app. */
import { z } from "zod";
import type { DependencyNodeType, DependencyRelationType } from "./engine/dependencyGraph.js";
import type { WsjfInputs } from "./engine/planner.js";
import type { ScheduleCollision } from "./engine/scheduler.js";
import type {
  CardFieldValues,
  DodItem,
  DodRule,
  ModelTier,
  ProjectAiConfig,
  ProjectPermission,
  RoleTicketPermissions,
  WorkflowConfig,
  WorkItemType,
} from "./schemas.js";

export interface ApiError {
  error: string;
  message: string;
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

export interface ProjectMembership {
  projectId: string;
  projectName: string;
  projectCode: string;
  organizationName: string;
  memberId: string;
  roleKey: string;
  roleName: string;
  isProjectAdmin: boolean;
  permissions: ProjectPermission[];
}

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  isSystemAdmin: boolean;
  /** Active memberships only. */
  memberships: ProjectMembership[];
}

// ---------------------------------------------------------------------------
// System administration
// ---------------------------------------------------------------------------

export interface ModelRegistryEntry {
  tierKey: ModelTier;
  provider: string;
  modelId: string;
  maxTokens: number;
}

export interface SysadminOverview {
  organizations: {
    id: string;
    name: string;
    slug: string;
    status: "active" | "suspended";
    projects: { id: string; code: string; name: string; admins: string[]; memberCount: number }[];
  }[];
  users: { id: string; name: string; email: string; isSystemAdmin: boolean }[];
  /** The default model of each tier. */
  models: ModelRegistryEntry[];
  supportedProviders: string[];
  templates: { id: string; type: string; key: string; name: string; isDefault: boolean; config: unknown }[];
}

// ---------------------------------------------------------------------------
// Excel import and repair
// ---------------------------------------------------------------------------

export interface ImportRowError {
  sheet: string;
  /** The row as numbered in Excel, or null if the problem is not in one row. */
  rowNumber: number | null;
  field: string | null;
  message: string;
}

/** A workbook's data rows by sheet name. Cells hold what Excel held. */
export const RawSheetsSchema = z.record(
  z.string(),
  z
    .array(
      z.object({
        rowNumber: z.int().min(1),
        cells: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
      }),
    )
    .max(5000),
);
export type RawSheets = z.infer<typeof RawSheetsSchema>;

/** Stands in for a cell that could not be read, such as #REF!, so that it is never taken for blank. */
export const UNREADABLE_CELL = "#UNREADABLE";

export type ImportFailure =
  | { ok: false; reason: "validation"; errors: ImportRowError[]; rawSheets?: RawSheets }
  | { ok: false; reason: "dependency_cycle"; cyclePath: string[]; message: string };

/** A collision described with the project's own codes instead of database ids. */
export type ScheduleWarning = Omit<ScheduleCollision, "entityId" | "limitId"> & {
  entityCode: string;
  limitCode: string;
};

export interface ImportSuccess {
  ok: true;
  imported: {
    milestones: number;
    waterfallTasks: number;
    releaseTrains: number;
    sprints: number;
    workItems: number;
    dependencies: number;
  };
  /** Codes of the critical tasks across the whole project, in execution order. */
  criticalPath: string[];
  projectDurationDays: number;
  scheduleWarnings: ScheduleWarning[];
  /** Rows that were imported without the assignee they named. */
  assigneeWarnings: ImportRowError[];
}

export type ImportResult = ImportSuccess | ImportFailure;

export interface RepairPatch {
  sheet: string;
  rowNumber: number;
  field: string;
  /** Read from the uploaded rows, never from the model. */
  currentValue: string | number | boolean | null;
  suggestedValue: string;
  reason: string;
}

export interface RepairSuggestions {
  /** For a person to approve. Nothing is applied automatically. */
  patches: RepairPatch[];
  /** Errors without a trustworthy suggestion, which need a person to fix. */
  unresolvedErrors: ImportRowError[];
}

/** A change a person approved. Also covers values they typed themselves. */
export const ApprovedPatchSchema = z.object({
  sheet: z.string(),
  rowNumber: z.int(),
  field: z.string(),
  suggestedValue: z.string().max(5000),
});
export type ApprovedPatch = z.infer<typeof ApprovedPatchSchema>;

// ---------------------------------------------------------------------------
// Methodology coach
// ---------------------------------------------------------------------------

const draftCell = z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()]);
const draftSheet = z.array(z.record(z.string(), draftCell)).max(5000).optional();

/** A workbook in progress: the same sheets and columns as an import, but any cell may be missing. */
export const DraftWorkbookSchema = z.strictObject({
  milestones: draftSheet,
  waterfall_tasks: draftSheet,
  release_trains: draftSheet,
  sprints: draftSheet,
  work_items: draftSheet,
});
export type DraftWorkbook = z.infer<typeof DraftWorkbookSchema>;

export interface AgentMessage {
  role: "user" | "assistant";
  content: string;
}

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
// Release train planner
// ---------------------------------------------------------------------------

export interface ReleaseTrainProposal {
  summary: string;
  /** Highest WSJF first. */
  releaseTrains: {
    code: string;
    name: string;
    customerValueObjective: string;
    /** Null when the project has no milestones. */
    milestoneCode: string | null;
    wsjfScore: number;
    wsjfInputs: WsjfInputs;
    isNew: boolean;
  }[];
  sprints: {
    code: string;
    name: string;
    releaseTrainCode: string;
    /** Null when the project has no waterfall tasks. */
    waterfallTaskCode: string | null;
    milestoneCode: string | null;
    startDate: string;
    endDate: string;
    isNew: boolean;
  }[];
  assignments: {
    workItemCode: string;
    releaseTrainCode: string;
    sprintCode: string | null;
    derivedStartDate: string | null;
    derivedDueDate: string | null;
  }[];
  unassignedWorkItemCodes: string[];
  milestones: { code: string; plannedDate: string; derivedCompletionDate: string | null; isPaidDeliverable: boolean }[];
  /** Everything that would overrun its waterfall task or milestone. Ids are project codes. */
  scheduleWarnings: ScheduleCollision[];
  /** Items planned to start before something that blocks them. */
  sequenceWarnings: string[];
  /** A circular dependency among existing items, or among the proposed trains, as a path of codes. */
  dependencyCycle: string[] | null;
  releaseTrainCycle: string[] | null;
}

const wsjfScore = z.number().min(1).max(10);

/** The parts of a reviewed proposal that get saved. A whole proposal is accepted; the rest is ignored. */
export const ReleaseTrainPlanSchema = z.object({
  releaseTrains: z
    .array(
      z.object({
        code: z.string().trim().min(1),
        name: z.string().trim().min(1),
        customerValueObjective: z.string(),
        milestoneCode: z.string().nullable(),
        wsjfInputs: z.object({
          businessValue: wsjfScore,
          timeCriticality: wsjfScore,
          riskReduction: wsjfScore,
          jobSize: wsjfScore,
        }),
      }),
    )
    .min(1)
    .max(500),
  sprints: z
    .array(
      z.object({
        code: z.string().trim().min(1),
        name: z.string().trim().min(1),
        releaseTrainCode: z.string(),
        waterfallTaskCode: z.string().nullable(),
        /** The dates that were reviewed. Saving fails if they no longer match the engine's. */
        startDate: z.string(),
        endDate: z.string(),
      }),
    )
    .max(1000),
  assignments: z
    .array(z.object({ workItemCode: z.string(), releaseTrainCode: z.string(), sprintCode: z.string().nullable() }))
    .max(5000),
});
export type ReleaseTrainPlan = z.infer<typeof ReleaseTrainPlanSchema>;

// ---------------------------------------------------------------------------
// Daily briefing
// ---------------------------------------------------------------------------

export interface DailyBriefing {
  date: string;
  /** False when no AI model answered. Priorities, badges and alerts are still exact. */
  aiGenerated: boolean;
  currentSprint: { code: string; name: string; endDate: string } | null;
  /** Most urgent first. */
  topPriorities: {
    workItemCode: string;
    type: WorkItemType;
    title: string;
    status: string;
    dueDate: string | null;
    isOverdue: boolean;
    nextAction: string;
    /** For example "Blocks Paid Deliverable MS-2". */
    milestoneImpact: string[];
  }[];
  blockerAlerts: {
    workItemCode: string;
    blockedByCode: string;
    /** `stalled`: past its due date. `waiting`: not finished, but not late. */
    severity: "stalled" | "waiting";
    message: string;
  }[];
  standupSummary: { yesterday: string; today: string; blockers: string };
}

// ---------------------------------------------------------------------------
// Project workspace and settings
// ---------------------------------------------------------------------------

export interface WorkspaceLink {
  sourceCode: string;
  sourceType: DependencyNodeType;
  targetCode: string;
  targetType: DependencyNodeType;
  relationType: DependencyRelationType;
}

export interface ChecklistItem extends DodRule {
  source: DodItem["source"];
  completed: boolean;
  /** A name, or null if it is not ticked or the person has left. */
  completedBy: string | null;
  completedAt: string | null;
}

/** What went ahead although the Definition of Done was not met. */
export interface MoveResult {
  warnings: string[];
}

export interface Workspace {
  project: {
    id: string;
    code: string;
    name: string;
    description: string | null;
    organizationName: string;
    sprintCadenceDays: number;
    workflow: WorkflowConfig;
  };
  me: { memberId: string; roleKey: string | null; isProjectAdmin: boolean; permissions: ProjectPermission[]; ticketPermissions: RoleTicketPermissions };
  members: { id: string; name: string; roleKey: string; roleName: string; status: "invited" | "active" | "blocked" }[];
  milestones: {
    code: string;
    name: string;
    description: string | null;
    isPaidDeliverable: boolean;
    /** Null for members who cannot edit the plan. */
    paymentAmount: number | null;
    plannedDate: string;
    derivedCompletionDate: string | null;
  }[];
  tasks: {
    code: string;
    name: string;
    milestoneCode: string;
    parentCode: string | null;
    plannedStart: string;
    plannedEnd: string;
    durationDays: number;
    isCriticalPath: boolean;
  }[];
  /** Highest WSJF first. */
  releaseTrains: {
    code: string;
    name: string;
    customerValueObjective: string | null;
    wsjfScore: number | null;
    milestoneCode: string | null;
  }[];
  sprints: {
    code: string;
    name: string;
    releaseTrainCode: string | null;
    waterfallTaskCode: string | null;
    startDate: string;
    endDate: string;
    capacityPoints: number | null;
  }[];
  workItems: {
    id: string;
    code: string;
    type: WorkItemType;
    title: string;
    description: string | null;
    status: string;
    parentCode: string | null;
    waterfallTaskCode: string | null;
    releaseTrainCode: string | null;
    sprintCode: string | null;
    assigneeMemberId: string | null;
    businessValue: number | null;
    storyPoints: number | null;
    derivedStartDate: string | null;
    derivedDueDate: string | null;
    /** Empty for finished items. */
    milestoneImpact: string[];
    /** The Definition of Done: the project's standard items, then the card's own. */
    checklist: ChecklistItem[];
    /** Values of the extra fields of its type, by key. Empty ones are left out. */
    fields: CardFieldValues;
  }[];
  /** Stored dependencies, plus the `delivers_for` links implied by parents, tasks and milestones. */
  links: WorkspaceLink[];
  scheduleWarnings: ScheduleWarning[];
}

export interface ProjectSettings {
  roles: { id: string; key: string; name: string; isProjectAdmin: boolean; permissions: ProjectPermission[]; ticketPermissions: RoleTicketPermissions }[];
  members: { id: string; name: string; email: string; roleId: string; status: "invited" | "active" | "blocked" }[];
  workflow: WorkflowConfig;
  sprintCadenceDays: number;
  aiConfig: ProjectAiConfig;
  aiPresets: { key: string; name: string; config: ProjectAiConfig }[];
}

/** A draft can be saved once nothing in it is wrong and it holds work items, or a dated plan. */
export const isDraftReady = (draft: DraftWorkbook, issues: readonly ImportRowError[]): boolean =>
  issues.length === 0 && ((draft.work_items ?? []).length > 0 || ((draft.milestones ?? []).length > 0 && (draft.waterfall_tasks ?? []).length > 0));
