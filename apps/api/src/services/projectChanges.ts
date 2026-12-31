import { db } from "@hybrid-pm/db";
import { permissionsFor, type ProjectChange, toIsoDate } from "@hybrid-pm/shared";
import { requireProjectPermission } from "./projectGovernance.js";
import { runSprintsInSequence, saveReleaseTrain, saveSprint } from "./sprintEditing.js";
import { createWorkItems, updateWorkItem } from "./workItemEditing.js";

class Rehearsed extends Error {}

/**
 * Makes all the changes in order, or none of them, as the acting user. A rehearsal checks the same
 * permissions and rules, then undoes everything. Returns warnings from the Definition of Done.
 */
export async function applyProjectChanges(
  action: { actingUserId: string; projectId: string }, changes: ProjectChange[], { rehearse = false } = {},
): Promise<string[]> {
  const scope = await requireProjectPermission(action, "project:view");
  for (const change of changes) {
    const anyOf = permissionsFor(change);
    if (anyOf) await requireProjectPermission(action, ...anyOf);
  }
  const warnings: string[] = [];
  try {
    await db.transaction(async (tx) => {
      for (const change of changes) {
        switch (change.action) {
          case "update_card": warnings.push(...(await updateWorkItem(scope, change.code, change.changes, tx))); break;
          case "add_card": warnings.push(...(await createWorkItems(scope, [change.card], tx)).warnings); break;
          case "update_sprint": await saveSprint(scope, change.code, change.changes, toIsoDate(new Date()), tx); break;
          case "add_sprint": await saveSprint(scope, undefined, change.changes, toIsoDate(new Date()), tx); break;
          case "schedule_sprints": await runSprintsInSequence(scope, change.first_start_date, tx); break;
          case "update_release_train": await saveReleaseTrain(scope, change.code, change.changes, tx); break;
        }
      }
      if (rehearse) throw new Rehearsed();
    });
  } catch (error) {
    if (!(error instanceof Rehearsed)) throw error;
  }
  return warnings;
}
