/** Finds what a project code stands for, and where it lives in the app. Pure. */
import type { Workspace } from "@hybrid-pm/shared";

/** An issue is any work item. Epics are issues too, named apart because links often mean them. */
export type EntityType = "project" | "milestone" | "task" | "train" | "sprint" | "epic" | "issue";
export interface Entity {
  type: EntityType;
  code: string;
  name: string;
  href: string;
}

const PATHS: Record<Exclude<EntityType, "project">, string> = {
  milestone: "gantt?focus=", task: "gantt?focus=", train: "release-trains?focus=", sprint: "sprints/", epic: "issues/", issue: "issues/",
};

/** The canonical page of anything in a project. */
export function entityHref(projectId: string, type: EntityType, id: string): string {
  return type === "project" ? `/projects/${id}` : `/projects/${projectId}/${PATHS[type]}${encodeURIComponent(id)}`;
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
  const entity = (type: EntityType) => ({ code, name }: { code: string; name: string }): Entity =>
    ({ type, code, name, href: entityHref(id, type, code) });
  const all: Entity[] = [
    ...workspace.workItems.map((w) => entity(w.type === "epic" ? "epic" : "issue")({ code: w.code, name: w.title })),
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

/** What an item belongs to: milestone first, closest parent last. */
export function parentChain({ workItems, tasks }: Workspace, item: Workspace["workItems"][number]): string[] {
  const byCode = new Map(workItems.map((w) => [w.code, w]));
  const parents: string[] = [];
  for (let parent = byCode.get(item.parentCode ?? ""); parent && !parents.includes(parent.code); parent = byCode.get(parent.parentCode ?? "")) {
    parents.push(parent.code);
  }
  const task = tasks.find((t) => t.code === item.waterfallTaskCode);
  return [...(task ? [task.milestoneCode, task.code] : []), ...parents.reverse()];
}
