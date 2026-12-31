/** Which role may do what with which type of ticket. Pure. */
import { type RoleTicketPermissions, type TicketAction, TicketActionSchema, type WorkItemType, WorkItemTypeSchema } from "./schemas.js";

export interface TicketAccess {
  isProjectAdmin: boolean;
  ticketPermissions: RoleTicketPermissions;
}

const ALL = [...TicketActionSchema.options];
const everyType = (actions: TicketAction[]): RoleTicketPermissions =>
  Object.fromEntries(WorkItemTypeSchema.options.map((type) => [type, [...actions]]));

/** For new projects, and for a Project Admin who resets the grid. Keyed by role key, as roles can be renamed. */
export const DEFAULT_TICKET_PERMISSIONS: Record<string, RoleTicketPermissions> = {
  project_admin: everyType(ALL),
  project_manager: everyType(ALL),
  product_owner: {
    ...everyType(ALL), spike: ["create", "edit", "change_status", "close"],
    task: ["create", "edit", "change_status"], subtask: ["create", "edit", "change_status"],
  },
  scrum_master: {
    ...everyType(["create", "edit", "change_status"]), epic: ["change_status"], function: ["change_status"],
    spike: ["create", "edit", "change_status", "close"], task: ["create", "edit", "change_status", "close"], subtask: ["create", "edit", "change_status", "close"],
  },
  developer: {
    epic: [], function: [], user_story: ["change_status"], bug: ["create", "edit", "change_status"],
    spike: ["create", "edit", "change_status", "close"], task: ["create", "edit", "change_status", "close"], subtask: ["create", "edit", "change_status", "close"],
  },
  qa_engineer: { ...everyType(["change_status", "verify_dod", "close"]), epic: [], function: [], bug: ALL },
  tech_lead: { ...everyType(ALL), epic: ["edit", "change_status"], function: ["edit", "change_status"], user_story: ["create", "edit", "change_status", "verify_dod"] },
  stakeholder: {},
};

/** The rights a role had before the grid: moving any card, finishing included, and writing any card. Those who write cards also verify them. */
export const fromLegacyPermissions = ({ canMove, canEdit }: { canMove: boolean; canEdit: boolean }): RoleTicketPermissions =>
  everyType([...(canEdit ? (["create", "edit", "verify_dod"] as const) : []), ...(canMove ? (["change_status", "close"] as const) : [])]);

/** Project Admins may always do everything. */
export const canMutateTicket = (access: TicketAccess, type: WorkItemType, action: TicketAction): boolean =>
  access.isProjectAdmin || (access.ticketPermissions[type]?.includes(action) ?? false);

/** Reaching the last column closes a ticket. Any other move, reopening included, changes its status. */
export const moveAction = (to: string, columns: readonly { key: string }[]): TicketAction =>
  columns.length > 1 && to === columns.at(-1)?.key ? "close" : "change_status";

export class TicketPermissionError extends Error {}

const TYPES: Record<WorkItemType, string> = {
  epic: "epics", function: "functions", user_story: "stories", spike: "spikes", bug: "bugs", task: "tasks", subtask: "subtasks",
};
const VERBS: Record<TicketAction, string> = {
  create: "create", edit: "edit", change_status: "move", verify_dod: "verify", close: "close",
};

/** Throws a TicketPermissionError, in words for the user, unless the role may do all of `actions`. */
export function assertRoleCanMutateTicket(access: TicketAccess, type: WorkItemType, ...actions: TicketAction[]): void {
  for (const action of actions) {
    if (!canMutateTicket(access, type, action)) {
      throw new TicketPermissionError(`Your role cannot ${VERBS[action]} ${TYPES[type]}. A Project Admin can allow it in Settings`);
    }
  }
}
