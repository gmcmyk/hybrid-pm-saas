import { and, db, eq, projectMembers, projects, sprints, type Transaction } from "@hybrid-pm/db";
import { applyMeetingUpdate, ceremoniesOf, type MeetingUpdate, type SprintCeremonies } from "@hybrid-pm/shared";
import { ServiceError } from "../errors.js";
import type { ProjectAccess, ProjectScope } from "./projectGovernance.js";
import { createWorkItems } from "./workItemEditing.js";

const oneSprint = (scope: ProjectScope, code: string) =>
  and(eq(sprints.organizationId, scope.organizationId), eq(sprints.projectId, scope.projectId), eq(sprints.externalCode, code));
const notFound = (code: string) => new ServiceError(404, "sprint_not_found", `This project has no sprint ${code}`);

export async function getCeremonies(scope: ProjectScope, code: string): Promise<SprintCeremonies> {
  const [sprint] = await db.select().from(sprints).where(oneSprint(scope, code));
  if (!sprint) throw notFound(code);
  return ceremoniesOf(sprint.ceremoniesJson);
}

async function lockSprint(tx: Transaction, scope: ProjectScope, code: string) {
  const [sprint] = await tx.select().from(sprints).where(oneSprint(scope, code)).for("update");
  if (!sprint) throw notFound(code);
  return { sprint, ceremonies: ceremoniesOf(sprint.ceremoniesJson) };
}

/** Saves the notes of one meeting. Callers must authorize the user first. */
export async function saveMeeting(scope: ProjectScope, code: string, update: MeetingUpdate): Promise<void> {
  await db.transaction(async (tx) => {
    const { ceremonies } = await lockSprint(tx, scope, code);
    const next = applyMeetingUpdate(ceremonies, update);
    if (!next) {
      throw new ServiceError(409, "notes_changed", "Someone else saved these notes while you were editing. Copy what you wrote, reload the page and add it again");
    }
    if (update.meeting === "retro") {
      const members = await tx.select({ id: projectMembers.id }).from(projectMembers)
        .where(and(eq(projectMembers.organizationId, scope.organizationId), eq(projectMembers.projectId, scope.projectId)));
      const known = new Set(members.map((m) => m.id));
      if (update.notes.actionItems.some((a) => a.ownerMemberId !== null && !known.has(a.ownerMemberId))) {
        throw new ServiceError(400, "unknown_owner", "The owner of an action is not a member of this project");
      }
    }
    await tx.update(sprints).set({ ceremoniesJson: next }).where(oneSprint(scope, code));
  });
}

/**
 * Makes a task in the first column from an action of the retrospective, once. It joins no sprint, so
 * no capacity changes. The role must be allowed to create tasks.
 */
export function convertActionItem(access: ProjectAccess, code: string, actionId: string): Promise<string> {
  return db.transaction(async (tx) => {
    // The project is locked before the sprint, as everywhere else, so two changes cannot wait for each other.
    await tx.select({ id: projects.id }).from(projects)
      .where(and(eq(projects.id, access.projectId), eq(projects.organizationId, access.organizationId))).for("update");
    const { sprint, ceremonies } = await lockSprint(tx, access, code);
    const action = ceremonies.retro.actionItems.find((a) => a.id === actionId);
    if (!action) throw new ServiceError(404, "action_not_found", "That action is no longer in the retrospective. Reload the page");
    if (action.convertedWorkItemCode) throw new ServiceError(409, "already_converted", `That action is already ${action.convertedWorkItemCode}`);
    const { codes } = await createWorkItems(access, [{
      type: "task", title: action.title, description: `From the retrospective of ${code} ${sprint.name}.`, assignee_member_id: action.ownerMemberId,
    }], tx);
    const actionItems = ceremonies.retro.actionItems.map((a) => (a.id === actionId ? { ...a, convertedWorkItemCode: codes[0]! } : a));
    await tx.update(sprints).set({ ceremoniesJson: { ...ceremonies, retro: { ...ceremonies.retro, actionItems } } }).where(oneSprint(access, code));
    return codes[0]!;
  });
}
