import { and, db, eq, projectRoles, projects, type Transaction, workItems } from "@hybrid-pm/db";
import {
  canSignOff, cardChecklist, type CardFieldValues, type ChecklistChange, type DodItem, dodPolicyOf, fieldsOf, findDodProblem, missingRequiredFields,
  moveAction, type ProjectDodPolicy, signOffRolesIn,
  type WorkflowConfig, type WorkItemType,
} from "@hybrid-pm/shared";
import { randomUUID } from "node:crypto";
import { ServiceError } from "../errors.js";
import { type AdminAction, asProjectAdmin, type ProjectAccess, type ProjectScope, requireTicketActions, updateProject } from "./projectGovernance.js";

const MAX_OWN_ITEMS = 50;

/**
 * The one check of a move against the Definition of Done, whoever asks for it. Returns what to warn
 * about. In strict mode it refuses instead, except to a Project Admin in person. Empty required fields
 * only ever give a warning.
 */
export function checkDod(
  access: ProjectAccess, workflow: WorkflowConfig, card: { code: string; type: WorkItemType; checklist: DodItem[]; fields: CardFieldValues; from: string | null; to: string },
): string[] {
  const policy = dodPolicyOf(workflow);
  if (policy.enforcementMode === "disabled") return [];
  const problem = findDodProblem(cardChecklist(policy, card.type, card.checklist), card.from, card.to, workflow.columns);
  const finishes = card.from !== card.to && moveAction(card.to, workflow.columns) === "close";
  const empty = finishes ? missingRequiredFields(fieldsOf(workflow, card.type), card.fields) : [];
  const column = workflow.columns.find((c) => c.key === card.to)?.name ?? card.to;
  if (problem && policy.enforcementMode === "strict" && !access.isProjectAdmin) {
    throw new ServiceError(409, "definition_of_done", `${card.code} cannot move to ${column}: ${problem}. A Project Admin can still move it in the app`);
  }
  return [
    ...(problem ? [`${card.code} moved to ${column}, but ${problem}`] : []),
    ...(empty.length > 0 ? [`${card.code} moved to ${column} without these required fields: ${empty.join(", ")}`] : []),
  ];
}

async function loadRoleNames(tx: Transaction, scope: ProjectScope): Promise<Map<string, string>> {
  const roles = await tx
    .select({ key: projectRoles.key, name: projectRoles.name }).from(projectRoles)
    .where(and(eq(projectRoles.organizationId, scope.organizationId), eq(projectRoles.projectId, scope.projectId)));
  return new Map(roles.map((r) => [r.key, r.name]));
}

function requireKnownRoles(roles: ReadonlyMap<string, string>, wanted: readonly string[]): void {
  const unknown = wanted.find((key) => !roles.has(key));
  if (unknown !== undefined) throw new ServiceError(400, "unknown_role", `This project has no role "${unknown}" to sign off`);
}

export async function updateDodPolicy(input: AdminAction & { dodPolicy: ProjectDodPolicy }): Promise<void> {
  await asProjectAdmin(input, async (tx, scope, project) => {
    requireKnownRoles(await loadRoleNames(tx, scope), signOffRolesIn(input.dodPolicy));
    await updateProject(tx, scope, { workflowConfigJson: { ...project.workflowConfigJson, dodPolicy: input.dodPolicy } });
  });
}

/** Ticks an item, which needs the right to verify, or adds or removes one of the card's own, which needs the right to edit. */
export async function changeChecklist(access: ProjectAccess, userId: string, workItemId: string, change: ChecklistChange): Promise<void> {
  await db.transaction(async (tx) => {
    // The policy cannot change under the tick.
    const [project] = await tx.select().from(projects)
      .where(and(eq(projects.id, access.projectId), eq(projects.organizationId, access.organizationId))).for("share");
    const thisItem = and(eq(workItems.id, workItemId), eq(workItems.organizationId, access.organizationId), eq(workItems.projectId, access.projectId));
    const [card] = await tx.select().from(workItems).where(thisItem).for("update");
    if (!project || !card) throw new ServiceError(404, "work_item_not_found", "Work item not found in this project");
    const roles = await loadRoleNames(tx, access);
    const stored = card.dodChecklistJson;
    const save = (dodChecklistJson: DodItem[]) => tx.update(workItems).set({ dodChecklistJson }).where(thisItem);

    if (change.action === "add") {
      requireTicketActions(access, card.type, "edit");
      if (change.requiredSignOffRole) requireKnownRoles(roles, [change.requiredSignOffRole]);
      if (stored.filter((i) => i.source === "card_custom").length >= MAX_OWN_ITEMS) {
        throw new ServiceError(400, "too_many_items", `A card can have ${MAX_OWN_ITEMS} items of its own`);
      }
      const { label, required, requiredSignOffRole } = change;
      await save([...stored, {
        id: randomUUID(), label, required, requiredSignOffRole, source: "card_custom", completed: false, completedByUserId: null, completedAt: null,
      }]);
      return;
    }

    const item = cardChecklist(dodPolicyOf(project.workflowConfigJson), card.type, stored).find((i) => i.id === change.itemId);
    if (!item) throw new ServiceError(404, "checklist_item_not_found", "That item is no longer on this checklist. Reload the page");
    const others = stored.filter((i) => i.id !== item.id);
    if (change.action === "remove") {
      requireTicketActions(access, card.type, "edit");
      if (item.source !== "card_custom") throw new ServiceError(409, "standard_item", "Standard items are changed in Settings, by a Project Admin");
      await save(others);
      return;
    }
    requireTicketActions(access, card.type, "verify_dod");
    if (!canSignOff(access, item)) {
      throw new ServiceError(403, "forbidden", `Only a ${roles.get(item.requiredSignOffRole!) ?? item.requiredSignOffRole} or a Project Admin can sign this off`);
    }
    const now: DodItem = {
      ...item, completed: change.completed,
      completedByUserId: change.completed ? userId : null, completedAt: change.completed ? new Date().toISOString() : null,
    };
    // Keeps the card's own items in their order. A standard item is stored only while it is ticked.
    await save(item.source === "card_custom" ? stored.map((i) => (i.id === item.id ? now : i)) : change.completed ? [...others, now] : others);
  });
}
