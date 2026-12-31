/** Card edits and proposed changes, in words. Pure. */
import { type AgentMessage, type CardChanges, type CardField, type CardFieldValue, fieldsOf, type ProjectChange, type Workspace } from "@hybrid-pm/shared";
import { ITEM_TYPES, points, readableDates, shortDate, showFieldValue } from "./format";
import type { Turn } from "./thread";

type Card = Workspace["workItems"][number];

/** The card editor's fields, as text. Empty means none. */
export interface CardForm {
  title: string; type: Card["type"]; description: string; status: string; assignee: string; storyPoints: string;
  businessValue: string; sprint: string; releaseTrain: string; parent: string; waterfallTask: string;
}

export const toForm = (card: Card): CardForm => ({
  title: card.title, type: card.type, description: card.description ?? "", status: card.status, assignee: card.assigneeMemberId ?? "",
  storyPoints: card.storyPoints?.toString() ?? "", businessValue: card.businessValue?.toString() ?? "", sprint: card.sprintCode ?? "",
  releaseTrain: card.releaseTrainCode ?? "", parent: card.parentCode ?? "", waterfallTask: card.waterfallTaskCode ?? "",
});

/** Only what was edited, so a colleague's change to another field is not undone. */
export function changedFields(before: CardForm, after: CardForm): CardChanges {
  const edited = <T>(key: keyof CardForm, change: (value: string) => T) => (before[key].trim() === after[key].trim() ? null : change(after[key].trim()));
  const number = (value: string) => (value === "" ? null : Number(value));
  return {
    ...edited("title", (title) => ({ title })),
    ...edited("type", () => ({ type: after.type })),
    ...edited("description", (v) => ({ description: v || null })),
    ...edited("status", (status) => ({ status })),
    ...edited("assignee", (v) => ({ assignee_member_id: v || null })),
    ...edited("storyPoints", (v) => ({ story_points: number(v) })),
    ...edited("businessValue", (v) => ({ business_value: number(v) })),
    ...edited("sprint", (v) => ({ sprint_code: v || null })),
    ...edited("releaseTrain", (v) => ({ release_train_code: v || null })),
    ...edited("parent", (v) => ({ parent_code: v || null })),
    ...edited("waterfallTask", (v) => ({ waterfall_task_code: v || null })),
  };
}

/** The extra fields that were edited, as typed values. Null clears one. */
export function changedCardFields(fields: readonly CardField[], before: Record<string, string>, after: Record<string, string>): Record<string, CardFieldValue | null> {
  return Object.fromEntries(fields.flatMap(({ key, type }) => {
    const value = (after[key] ?? "").trim();
    if (value === (before[key] ?? "").trim()) return [];
    return [[key, value === "" ? null : type === "number" ? Number(value) : type === "boolean" ? value === "true" : value]];
  }));
}

export interface ChangeSummary {
  title: string;
  /** `from` is left out when nothing is replaced. */
  details: { label: string; from?: string; to: string }[];
}

/** What a proposed change does, next to how things are now. */
export function describeChange(change: ProjectChange, workspace: Workspace): ChangeSummary {
  const { members, project, workItems, sprints, releaseTrains } = workspace;
  const text = (value: unknown) => (value === null || value === undefined || value === "" ? "none" : String(value));
  const member = (id: unknown) => members.find((m) => m.id === id)?.name ?? "nobody";
  const column = (key: unknown) => project.workflow.columns.find((c) => c.key === key)?.name ?? text(key);
  const size = (value: unknown) => (typeof value === "number" ? points(value) : "none");
  const type = (value: unknown) => ITEM_TYPES[value as Card["type"]] ?? text(value);
  const rows = (fields: object, known: Record<string, [label: string, show: (value: unknown) => string, now?: unknown]>, isNew: boolean) =>
    Object.entries(fields).flatMap(([key, value]) => {
      const field = known[key];
      return !field || value === undefined ? [] : [{ label: field[0], ...(!isNew && { from: field[1](field[2]) }), to: field[1](value) }];
    });
  const extraRows = (values: CardChanges["fields"], kind: Card["type"] | undefined, now?: Card) =>
    kind === undefined ? [] : fieldsOf(project.workflow, kind).flatMap((f) => {
      const show = (value: CardFieldValue | null | undefined) => (value === null || value === undefined ? "none" : showFieldValue(f, value));
      const value = values?.[f.key];
      return value === undefined ? [] : [{ label: f.label, ...(now && { from: show(now.fields[f.key]) }), to: show(value) }];
    });
  const cardRows = (fields: object, now?: Card) => rows(fields, {
    title: ["Title", text, now?.title], type: ["Type", type, now?.type], description: ["Description", text, now?.description], status: ["Column", column, now?.status],
    assignee_member_id: ["Assigned to", member, now?.assigneeMemberId], story_points: ["Size", size, now?.storyPoints], business_value: ["Business value", text, now?.businessValue],
    sprint_code: ["Sprint", text, now?.sprintCode], release_train_code: ["Release train", text, now?.releaseTrainCode],
    parent_code: ["Part of", text, now?.parentCode], waterfall_task_code: ["Waterfall task", text, now?.waterfallTaskCode],
  }, !now);
  const sprintRows = (fields: object, now?: Workspace["sprints"][number]) => rows(fields, {
    name: ["Name", text, now?.name], capacity_points: ["Capacity", size, now?.capacityPoints], release_train_code: ["Release train", text, now?.releaseTrainCode],
  }, !now);
  switch (change.action) {
    case "update_card": {
      const card = workItems.find((c) => c.code === change.code);
      return { title: `Change ${change.code}${card ? ` ${card.title}` : ""}`, details: [...cardRows(change.changes, card), ...extraRows(change.changes.fields, change.changes.type ?? card?.type, card)] };
    }
    case "add_card": {
      const { title, type: kind, ...rest } = change.card;
      return { title: `Add a ${ITEM_TYPES[kind].toLowerCase()}: ${title}`, details: [...cardRows(rest), ...extraRows(rest.fields, kind)] };
    }
    case "update_sprint": return { title: `Change ${change.code}`, details: sprintRows(change.changes, sprints.find((s) => s.code === change.code)) };
    case "add_sprint": return { title: "Add a sprint after the last one", details: sprintRows(change.changes) };
    case "schedule_sprints": {
      const start = change.first_start_date ?? sprints.map((s) => s.startDate).sort()[0];
      return { title: `Run every sprint one after another${start ? `, starting ${shortDate(start)}` : ""}`, details: [] };
    }
    case "update_release_train": {
      const train = releaseTrains.find((t) => t.code === change.code);
      return {
        title: `Change ${change.code}${train ? ` ${train.name}` : ""}`,
        details: rows(change.changes, { name: ["Name", text, train?.name], customer_value_objective: ["Objective", text, train?.customerValueObjective] }, !train),
      };
    }
  }
}

/** The conversation as the assistant should remember it, with what became of each proposal. */
export function toHistory(turns: Turn[], workspace: Workspace): AgentMessage[] {
  return turns.filter((t) => !t.failed).map(({ role, text, changes, decision }) => ({
    role,
    content: changes ? `${text}\n\n[${decision === "approved" ? "Approved and made" : decision === "discarded" ? "Discarded by the user" : "Waiting for approval"}: ${changes.map((c) => describeChange(c, workspace).title).join("; ")}]` : text,
  }));
}

export const answerTurn = ({ answer, changes }: { answer: string; changes: ProjectChange[] }): Omit<Turn, "role"> =>
  ({ text: readableDates(answer), ...(changes.length > 0 && { changes }) });
