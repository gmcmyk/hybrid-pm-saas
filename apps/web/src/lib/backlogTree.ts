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
