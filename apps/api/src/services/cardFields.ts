import {
  BUILT_IN_FIELDS, CardFieldError, type CardFieldValue, type CardFieldValues, changeFieldValues, type CustomFieldsByType, fieldsOf, RESERVED_FIELD_KEYS,
  type WorkflowConfig, type WorkItemType,
} from "@hybrid-pm/shared";
import { ServiceError } from "../errors.js";
import { type AdminAction, asProjectAdmin, updateProject } from "./projectGovernance.js";

/** The card's values after a change, checked against the fields of its type. */
export function withFieldChanges(
  workflow: WorkflowConfig, type: WorkItemType, stored: CardFieldValues, changes: Readonly<Record<string, CardFieldValue | null>>,
): CardFieldValues {
  try {
    return changeFieldValues(fieldsOf(workflow, type), stored, changes);
  } catch (error) {
    if (error instanceof CardFieldError) throw new ServiceError(400, "invalid_field", error.message);
    throw error;
  }
}

/** Replaces the project's own fields. Cards keep the values of a removed field, in case it comes back. */
export async function updateCustomFields(input: AdminAction & { customFieldsByType: CustomFieldsByType }): Promise<void> {
  for (const [type, fields] of Object.entries(input.customFieldsByType)) {
    const taken = [...RESERVED_FIELD_KEYS, ...(BUILT_IN_FIELDS[type as WorkItemType] ?? []).map((f) => f.key)];
    const clash = fields.find((f) => taken.includes(f.key));
    if (clash) throw new ServiceError(400, "field_key_taken", `The key "${clash.key}" is already used by a standard field`);
  }
  await asProjectAdmin(input, (tx, scope, project) =>
    updateProject(tx, scope, { workflowConfigJson: { ...project.workflowConfigJson, customFieldsByType: input.customFieldsByType } }));
}
