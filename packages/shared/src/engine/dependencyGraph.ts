/** Pure dependency-graph functions. No I/O and no LLM calls. */

export type DependencyNodeType = "milestone" | "waterfall_task" | "work_item";
export type DependencyRelationType = "blocks" | "relates_to" | "delivers_for";

/**
 * Reads as "source <relation> target": the target depends on the source.
 * `relates_to` is informational and never affects scheduling, cycles or impact.
 * Ids must be unique across node types.
 */
export interface DependencyEdge {
  sourceId: string;
  targetId: string;
  relationType: DependencyRelationType;
  sourceType?: DependencyNodeType;
  targetType?: DependencyNodeType;
}

export interface CycleDetectionResult {
  hasCycle: boolean;
  /** The first cycle found, closed on itself (e.g. ["A", "B", "A"]); empty if there is none. */
  cyclePath: string[];
}

export class DependencyCycleError extends Error {
  constructor(readonly cyclePath: string[]) {
    super(`Dependency cycle detected: ${cyclePath.join(" -> ")}`);
    this.name = "DependencyCycleError";
  }
}

function buildAdjacency(edges: readonly DependencyEdge[]): Map<string, string[]> {
  const adjacency = new Map<string, string[]>();
  for (const { sourceId, targetId, relationType } of edges) {
    if (relationType === "relates_to") continue;
    const targets = adjacency.get(sourceId);
    if (targets) targets.push(targetId);
    else adjacency.set(sourceId, [targetId]);
  }
  return adjacency;
}

/** Iterative depth-first search, so long chains cannot overflow the call stack. */
export function detectDependencyCycles(edges: readonly DependencyEdge[]): CycleDetectionResult {
  const adjacency = buildAdjacency(edges);
  const finished = new Set<string>();

  for (const root of adjacency.keys()) {
    if (finished.has(root)) continue;
    const stack = [{ id: root, next: 0 }];
    const onPath = new Set([root]);

    for (let frame = stack.at(-1); frame; frame = stack.at(-1)) {
      const target = adjacency.get(frame.id)?.[frame.next++];
      if (target === undefined) {
        finished.add(frame.id);
        onPath.delete(frame.id);
        stack.pop();
      } else if (onPath.has(target)) {
        const path = stack.map((f) => f.id);
        return { hasCycle: true, cyclePath: [...path.slice(path.indexOf(target)), target] };
      } else if (!finished.has(target)) {
        stack.push({ id: target, next: 0 });
        onPath.add(target);
      }
    }
  }
  return { hasCycle: false, cyclePath: [] };
}

export interface ImpactMilestone {
  id: string;
  isPaidDeliverable: boolean;
  paymentAmount?: number | null;
}

export interface ThreatenedMilestone {
  milestoneId: string;
  isPaidDeliverable: boolean;
  paymentAmount: number | null;
  /** Shortest chain from the starting node to this milestone, both included. */
  path: string[];
}

export interface UpstreamImpact {
  nodeId: string;
  /** Every node that directly or transitively depends on the starting node, nearest first. */
  impactedNodeIds: string[];
  threatenedMilestones: ThreatenedMilestone[];
  threatenedPaidMilestones: ThreatenedMilestone[];
  totalPaymentAtRisk: number;
}

/**
 * Finds the milestones threatened if `nodeId` slips, by following `blocks` and `delivers_for`
 * from source to target. Only `edges` are followed: links stored as foreign keys (work item to
 * waterfall task, waterfall task to milestone) must be passed in as `delivers_for` edges.
 * Safe on cyclic graphs.
 */
export function traceUpstreamImpact(
  nodeId: string,
  edges: readonly DependencyEdge[],
  milestones: readonly ImpactMilestone[],
): UpstreamImpact {
  const adjacency = buildAdjacency(edges);
  const previous = new Map<string, string | null>([[nodeId, null]]);
  const queue = [nodeId];
  for (const current of queue) {
    for (const target of adjacency.get(current) ?? []) {
      if (previous.has(target)) continue;
      previous.set(target, current);
      queue.push(target);
    }
  }

  const milestoneById = new Map(milestones.map((m) => [m.id, m]));
  const impactedNodeIds = queue.slice(1);
  const threatenedMilestones: ThreatenedMilestone[] = [];
  for (const id of impactedNodeIds) {
    const milestone = milestoneById.get(id);
    if (!milestone) continue;
    const path: string[] = [];
    for (let step: string | null | undefined = id; step != null; step = previous.get(step)) {
      path.push(step);
    }
    threatenedMilestones.push({
      milestoneId: id,
      isPaidDeliverable: milestone.isPaidDeliverable,
      paymentAmount: milestone.paymentAmount ?? null,
      path: path.reverse(),
    });
  }

  const threatenedPaidMilestones = threatenedMilestones.filter((m) => m.isPaidDeliverable);
  // Sum in cents to avoid floating-point drift.
  const cents = threatenedPaidMilestones.reduce(
    (sum, m) => sum + Math.round((m.paymentAmount ?? 0) * 100),
    0,
  );
  return {
    nodeId,
    impactedNodeIds,
    threatenedMilestones,
    threatenedPaidMilestones,
    totalPaymentAtRisk: cents / 100,
  };
}
