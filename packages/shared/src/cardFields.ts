/** The extra fields of each card type: the ones every project has, and those a Project Admin adds. Pure. */
import { isIsoDate } from "./engine/dates.js";
import type { CardField, CardFieldValue, CardFieldValues, WorkflowConfig, WorkItemType } from "./schemas.js";

const field = (key: string, label: string, type: CardField["type"], more: Partial<CardField> = {}): CardField =>
  ({ key, label, type, options: [], required: false, showOnBoard: false, ...more });

export const BUILT_IN_FIELDS: Partial<Record<WorkItemType, readonly CardField[]>> = {
  spike: [
    field("time_limit_hours", "Time limit in hours", "number"),
    field("research_question", "Research question", "long_text"),
    field("expected_outcome", "Expected outcome", "long_text"),
  ],
  bug: [
    field("severity", "Severity", "select", { options: ["Critical", "High", "Medium", "Low"], showOnBoard: true }),
    field("environment", "Environment", "text"),
    field("steps_to_reproduce", "Steps to reproduce", "long_text"),
    field("root_cause", "Root cause", "long_text"),
  ],
  task: [field("estimated_hours", "Estimated hours", "number"), field("remaining_hours", "Remaining hours", "number")],
};
const HOURS = new Set(["time_limit_hours", "estimated_hours", "remaining_hours"]);

/** The fields of a type, in the order they are shown. */
export const fieldsOf = (workflow: Pick<WorkflowConfig, "customFieldsByType">, type: WorkItemType): CardField[] =>
  [...(BUILT_IN_FIELDS[type] ?? []), ...(workflow.customFieldsByType?.[type] ?? [])];

/** Only web addresses, so that a link can never run a script. */
const isWebAddress = (value: string): boolean => /^https?:\/\/[^\s/?#]+\S*$/i.test(value);

/** Says what is wrong with a value, or null. Options are left out: removing one must not hide older values. */
function findKindProblem({ type, key }: CardField, value: unknown): string | null {
  switch (type) {
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) return "has to be a number";
      return HOURS.has(key) && value < 0 ? "cannot be negative" : null;
    case "boolean": return typeof value === "boolean" ? null : "has to be yes or no (true or false)";
    case "date": return typeof value === "string" && isIsoDate(value) ? null : "has to be a real date, written YYYY-MM-DD";
    case "url": return typeof value === "string" && value.length <= 2000 && isWebAddress(value) ? null : "has to be a web address that starts with https:// or http://";
    case "text": case "select": return typeof value === "string" && value.length <= 500 ? null : "has to be text of at most 500 characters";
    case "long_text": return typeof value === "string" && value.length <= 20_000 ? null : "has to be text of at most 20,000 characters";
  }
}

/** The values to show. A card keeps those of other types and of removed fields, but they stay hidden. */
export const visibleFieldValues = (fields: readonly CardField[], stored: CardFieldValues): CardFieldValues =>
  Object.fromEntries(fields.flatMap((f) => {
    const value = Object.hasOwn(stored, f.key) ? stored[f.key]! : undefined;
    return value !== undefined && findKindProblem(f, value) === null ? [[f.key, value]] : [];
  }));

export class CardFieldError extends Error {}

/**
 * Applies changes to a card's values, where null or blank text clears one. Throws a CardFieldError, in
 * words for the user. Values that were not given are not checked, so older ones never block an edit.
 */
export function changeFieldValues(
  fields: readonly CardField[], stored: CardFieldValues, changes: Readonly<Record<string, CardFieldValue | null>>,
): CardFieldValues {
  const next = { ...stored };
  const visible = visibleFieldValues(fields, stored);
  for (const [key, given] of Object.entries(changes)) {
    const f = fields.find((x) => x.key === key);
    if (!f) {
      throw new CardFieldError(`This type of card has no field "${key}". ${fields.length > 0 ? `It has: ${fields.map((x) => x.key).join(", ")}` : "It has no extra fields"}`);
    }
    let value = typeof given === "string" ? given.trim() : given;
    if (value === null || value === "") {
      if (f.required && Object.hasOwn(visible, key)) throw new CardFieldError(`${f.label} is required, so it cannot be cleared`);
      delete next[key];
      continue;
    }
    if (f.type === "select") {
      const option = f.options.find((o) => o.toLowerCase() === String(value).toLowerCase());
      if (option === undefined) throw new CardFieldError(`${f.label} has to be one of: ${f.options.join(", ")}`);
      value = option;
    }
    const problem = findKindProblem(f, value);
    if (problem) throw new CardFieldError(`${f.label} ${problem}`);
    next[key] = value;
  }
  return next;
}

export const missingRequiredFields = (fields: readonly CardField[], stored: CardFieldValues): string[] => {
  const visible = visibleFieldValues(fields, stored);
  return fields.filter((f) => f.required && !Object.hasOwn(visible, f.key)).map((f) => f.label);
};

/** Names the assistant uses for the ordinary parts of a card. */
export const RESERVED_FIELD_KEYS: readonly string[] = [
  "type", "title", "description", "status", "parent_code", "sprint_code", "release_train_code", "waterfall_task_code",
  "assignee", "assignee_member_id", "assignee_email", "story_points", "business_value", "fields",
];

/** A key for a new field, from its name. It never changes afterwards, so a field can be renamed. */
export function newFieldKey(label: string, taken: readonly string[]): string {
  const words = label.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "").slice(0, 50).replace(/_+$/, "");
  const base = words || "field";
  const used = new Set([...taken, ...RESERVED_FIELD_KEYS]);
  let key = base;
  for (let n = 2; used.has(key); n++) key = `${base}_${n}`;
  return key;
}

/** One field in a line, for a model that may fill it in. */
export const describeField = ({ key, label, type, options, required }: CardField): string =>
  `${key}: ${label}, ${type === "select" ? `one of ${options.join(" | ")}` : type === "boolean" ? "true or false" : type}${required ? ", required" : ""}`;
