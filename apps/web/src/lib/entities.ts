/** Finds what a project code stands for, and where it lives in the app. Pure. */
import type { Workspace } from "@hybrid-pm/shared";

export type EntityKind = "milestone" | "task" | "train" | "sprint" | "work_item";
export interface Entity {
  kind: EntityKind;
  code: string;
  name: string;
  href: string;
}

const PATHS = {
  milestone: "gantt?focus=", task: "gantt?focus=", train: "release-trains?focus=", sprint: "sprints/",
} as const;

export function entityHref(projectId: string, kind: keyof typeof PATHS, code: string): string {
  return `/projects/${projectId}/${PATHS[kind]}${encodeURIComponent(code)}`;
}

/** The board a work item is on, with its details open. */
export function workItemHref(projectId: string, item: { code: string; sprintCode: string | null }): string {
  const board = item.sprintCode === null ? `/projects/${projectId}/board` : entityHref(projectId, "sprint", item.sprintCode);
  return `${board}?item=${encodeURIComponent(item.code)}`;
}

const cache = new WeakMap<Workspace, ReadonlyMap<string, Entity>>();

/**
 * Every code in a project. Projects bring their own codes from Excel, so a code is looked up
 * rather than recognised by its prefix.
 */
export function entitiesOf(workspace: Workspace): ReadonlyMap<string, Entity> {
  const known = cache.get(workspace);
  if (known) return known;
  const { id } = workspace.project;
  const entity = (kind: keyof typeof PATHS) => ({ code, name }: { code: string; name: string }): Entity =>
    ({ kind, code, name, href: entityHref(id, kind, code) });
  const all: Entity[] = [
    ...workspace.workItems.map((w): Entity => ({ kind: "work_item", code: w.code, name: w.title, href: workItemHref(id, w) })),
    ...workspace.releaseTrains.map(entity("train")),
    ...workspace.sprints.map(entity("sprint")),
    ...workspace.tasks.map(entity("task")),
    ...workspace.milestones.map(entity("milestone")),
  ];
  const entities = new Map(all.map((e) => [e.code, e]));
  cache.set(workspace, entities);
  return entities;
}

/** Cuts a message into plain text and the codes in it. Codes are whole words, and the longest wins. */
export function splitCodes(text: string, codes: Iterable<string>): { text: string; isCode: boolean }[] {
  // A code without both a letter and a digit could be an ordinary word or number.
  const patterns = [...codes]
    .filter((c) => /\p{L}/u.test(c) && /\d/.test(c))
    .sort((a, b) => b.length - a.length)
    .map((c) => c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"));
  if (patterns.length === 0) return text ? [{ text, isCode: false }] : [];
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_-])(${patterns.join("|")})(?![\\p{L}\\p{N}_]|-[\\p{L}\\p{N}])`, "gu");
  return text
    .split(pattern)
    .map((part, i) => ({ text: part, isCode: i % 2 === 1 }))
    .filter((part) => part.text !== "");
}

/** Descriptions have one field, so acceptance criteria are written under their own heading in it. */
export function splitDescription(description: string | null): { about: string; criteria: string[] } {
  const [about = "", ...rest] = (description ?? "").split(/^[ \t#*]*acceptance criteria[ \t*]*:?[ \t*]*$|\bacceptance criteria:/im);
  const criteria = rest
    .join("\n")
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
  return { about: about.trim(), criteria };
}
