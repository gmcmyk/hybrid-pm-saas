import type { Workspace } from "@hybrid-pm/shared";

type WorkItem = Workspace["workItems"][number];
export interface BacklogNode {
  item: WorkItem;
  children: BacklogNode[];
}

/** Nests items under their parents. An item whose parent is not in the list becomes a root. */
export function buildBacklogTree(items: readonly WorkItem[]): BacklogNode[] {
  const nodes = new Map(items.map((item) => [item.code, { item, children: [] as BacklogNode[] }]));
  const roots: BacklogNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.item.parentCode === null ? undefined : nodes.get(node.item.parentCode);
    (parent?.children ?? roots).push(node);
  }
  return roots;
}

/** The closest epic above an item. */
export function epicOf(item: WorkItem, byCode: ReadonlyMap<string, WorkItem>): WorkItem | undefined {
  const seen = new Set<string>();
  for (let code = item.parentCode; code !== null && !seen.has(code); ) {
    seen.add(code);
    const parent = byCode.get(code);
    if (!parent) return undefined;
    if (parent.type === "epic") return parent;
    code = parent.parentCode;
  }
  return undefined;
}
