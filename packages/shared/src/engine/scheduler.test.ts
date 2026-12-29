import { describe, expect, it } from "vitest";
import { daysBetween, inclusiveDurationDays, isIsoDate, toIsoDate } from "./dates.js";
import {
  DependencyCycleError,
  detectDependencyCycles,
  traceUpstreamImpact,
  type DependencyEdge,
  type DependencyRelationType,
} from "./dependencyGraph.js";
import { calculateCriticalPath, deriveDatesFromWaterfall } from "./scheduler.js";

const edge = (
  sourceId: string,
  targetId: string,
  relationType: DependencyRelationType = "blocks",
): DependencyEdge => ({ sourceId, targetId, relationType });

describe("dates", () => {
  it("accepts only real YYYY-MM-DD dates", () => {
    expect(isIsoDate("2028-02-29")).toBe(true);
    for (const bad of ["2026-02-29", "2026-13-01", "2026-1-5", "01/05/2026", ""]) {
      expect(isIsoDate(bad)).toBe(false);
    }
  });

  it("counts days across leap days and DST changes", () => {
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
    expect(daysBetween("2026-03-01", "2026-04-01")).toBe(31);
    expect(daysBetween("2026-01-02", "2026-01-01")).toBe(-1);
  });

  it("counts both ends of an inclusive range and reads dates in UTC", () => {
    expect(inclusiveDurationDays("2026-03-01", "2026-03-01")).toBe(1);
    expect(inclusiveDurationDays("2026-03-01", "2026-03-28")).toBe(28);
    expect(toIsoDate(new Date("2026-03-01T23:30:00Z"))).toBe("2026-03-01");
  });
});

describe("calculateCriticalPath", () => {
  const diamond = [
    { id: "A", durationDays: 3 },
    { id: "B", durationDays: 4 },
    { id: "C", durationDays: 2 },
    { id: "D", durationDays: 2 },
  ];
  const diamondEdges = [edge("A", "B"), edge("A", "C"), edge("B", "D"), edge("C", "D")];

  it("computes early/late times, float and critical flags", () => {
    const result = calculateCriticalPath(diamond, diamondEdges);
    expect(result.projectDurationDays).toBe(9);
    expect(result.criticalPath).toEqual(["A", "B", "D"]);
    expect(result.tasks).toEqual([
      { id: "A", earlyStart: 0, earlyFinish: 3, lateStart: 0, lateFinish: 3, totalFloat: 0, isCriticalPath: true },
      { id: "B", earlyStart: 3, earlyFinish: 7, lateStart: 3, lateFinish: 7, totalFloat: 0, isCriticalPath: true },
      { id: "C", earlyStart: 3, earlyFinish: 5, lateStart: 5, lateFinish: 7, totalFloat: 2, isCriticalPath: false },
      { id: "D", earlyStart: 7, earlyFinish: 9, lateStart: 7, lateFinish: 9, totalFloat: 0, isCriticalPath: true },
    ]);
  });

  it("does not depend on input order and tolerates duplicate edges", () => {
    const result = calculateCriticalPath([...diamond].reverse(), [...diamondEdges, ...diamondEdges].reverse());
    expect(result.criticalPath).toEqual(["A", "B", "D"]);
    expect(result.projectDurationDays).toBe(9);
  });

  it("gives an unconnected task float up to the project end", () => {
    const result = calculateCriticalPath([...diamond, { id: "X", durationDays: 1 }], diamondEdges);
    expect(result.tasks.at(-1)).toMatchObject({ id: "X", totalFloat: 8, isCriticalPath: false });
  });

  it("ignores non-blocking edges and edges to other entities", () => {
    const result = calculateCriticalPath(diamond.slice(0, 2), [
      edge("A", "B", "relates_to"),
      edge("A", "B", "delivers_for"),
      edge("work-item", "B"),
    ]);
    expect(result.projectDurationDays).toBe(4);
  });

  it("rolls summary tasks up from their leaves and expands their dependencies", () => {
    const result = calculateCriticalPath(
      [
        { id: "phase", durationDays: 100 },
        { id: "p1", durationDays: 2, parentTaskId: "phase" },
        { id: "p2", durationDays: 5, parentTaskId: "phase" },
        { id: "after", durationDays: 1 },
      ],
      [edge("phase", "after")],
    );
    expect(result.projectDurationDays).toBe(6);
    expect(result.criticalPath).toEqual(["p2", "after"]);
    expect(result.tasks[0]).toMatchObject({ earlyStart: 0, earlyFinish: 5, totalFloat: 0, isCriticalPath: true });
    expect(result.tasks[1]).toMatchObject({ totalFloat: 3, isCriticalPath: false });
  });

  it("handles no tasks and zero-duration tasks", () => {
    expect(calculateCriticalPath([], [])).toEqual({ projectDurationDays: 0, tasks: [], criticalPath: [] });
    const result = calculateCriticalPath([{ id: "gate", durationDays: 0 }, ...diamond], [edge("D", "gate"), ...diamondEdges]);
    expect(result.tasks[0]).toMatchObject({ earlyStart: 9, earlyFinish: 9, isCriticalPath: true });
  });

  it("rejects cycles, circular hierarchies, bad durations and duplicate ids", () => {
    expect(() => calculateCriticalPath(diamond, [...diamondEdges, edge("D", "A")])).toThrow(DependencyCycleError);
    expect(() =>
      calculateCriticalPath(
        [
          { id: "A", durationDays: 1, parentTaskId: "B" },
          { id: "B", durationDays: 1, parentTaskId: "A" },
        ],
        [],
      ),
    ).toThrow(DependencyCycleError);
    expect(() => calculateCriticalPath([{ id: "A", durationDays: 1.5 }], [])).toThrow(/durationDays/);
    expect(() => calculateCriticalPath([{ id: "A", durationDays: -1 }], [])).toThrow(/durationDays/);
    expect(() => calculateCriticalPath([{ id: "A", durationDays: 1 }, { id: "A", durationDays: 1 }], [])).toThrow(/Duplicate/);
  });
});

describe("deriveDatesFromWaterfall", () => {
  const milestones = [{ id: "M1", plannedDate: "2026-03-31", name: "Go-live" }];
  const tasks = [{ id: "T1", milestoneId: "M1", plannedStart: "2026-03-01", plannedEnd: "2026-03-28" }];
  const sprint = (id: string, startDate: string, endDate: string, waterfallTaskId: string | null = "T1") => ({
    id, startDate, endDate, waterfallTaskId,
  });

  it("takes dates from the sprint first, then the waterfall task, else null", () => {
    const { workItems, collisions } = deriveDatesFromWaterfall(
      milestones,
      tasks,
      [sprint("S1", "2026-03-02", "2026-03-15")],
      [
        { id: "both", sprintId: "S1", waterfallTaskId: "T1" },
        { id: "task-only", waterfallTaskId: "T1" },
        { id: "neither" },
      ],
    );
    expect(workItems.map((w) => [w.id, w.derivedStartDate, w.derivedDueDate])).toEqual([
      ["both", "2026-03-02", "2026-03-15"],
      ["task-only", "2026-03-01", "2026-03-28"],
      ["neither", null, null],
    ]);
    expect(collisions).toEqual([]);
  });

  it("flags a sprint and its work item that overrun both task and milestone", () => {
    const result = deriveDatesFromWaterfall(
      milestones,
      tasks,
      [sprint("S2", "2026-03-23", "2026-04-05")],
      [{ id: "W1", sprintId: "S2" }],
    );
    expect(
      result.collisions.map((c) => [c.entityType, c.entityId, c.limitType, c.limitId, c.overrunDays]),
    ).toEqual([
      ["sprint", "S2", "waterfall_task", "T1", 8],
      ["sprint", "S2", "milestone", "M1", 5],
      ["work_item", "W1", "waterfall_task", "T1", 8],
      ["work_item", "W1", "milestone", "M1", 5],
    ]);
    expect(result.milestones).toEqual([{ ...milestones[0], derivedCompletionDate: "2026-04-05" }]);
  });

  it("does not flag dates that land exactly on the limit", () => {
    const { collisions } = deriveDatesFromWaterfall(milestones, tasks, [sprint("S", "2026-03-15", "2026-03-28")], []);
    expect(collisions).toEqual([]);
  });

  it("flags a task overrun within the milestone as a task collision only", () => {
    const { collisions } = deriveDatesFromWaterfall(milestones, tasks, [sprint("S", "2026-03-17", "2026-03-30")], []);
    expect(collisions.map((c) => c.limitType)).toEqual(["waterfall_task"]);
  });

  it("checks an item against its own task when its sprint has none", () => {
    const result = deriveDatesFromWaterfall(
      milestones,
      tasks,
      [sprint("S", "2026-04-01", "2026-04-14", null)],
      [{ id: "W", sprintId: "S", waterfallTaskId: "T1" }],
    );
    expect(result.collisions.map((c) => c.entityType)).toEqual(["work_item", "work_item"]);
    expect(result.milestones[0]?.derivedCompletionDate).toBe("2026-04-14");
  });

  it("flags a waterfall task planned past its milestone", () => {
    const { collisions } = deriveDatesFromWaterfall(
      milestones,
      [{ id: "T1", milestoneId: "M1", plannedStart: "2026-03-01", plannedEnd: "2026-04-02" }],
      [],
      [],
    );
    expect(collisions).toMatchObject([{ entityType: "waterfall_task", limitType: "milestone", overrunDays: 2 }]);
  });

  it("never forecasts earlier than the planned end, and returns null without tasks", () => {
    const early = deriveDatesFromWaterfall(milestones, tasks, [sprint("S", "2026-03-01", "2026-03-07")], []);
    expect(early.milestones[0]?.derivedCompletionDate).toBe("2026-03-28");
    expect(deriveDatesFromWaterfall(milestones, [], [], []).milestones[0]?.derivedCompletionDate).toBeNull();
  });

  it("does not mutate its inputs", () => {
    const items = [{ id: "W", waterfallTaskId: "T1" }];
    deriveDatesFromWaterfall(milestones, tasks, [], items);
    expect(items).toEqual([{ id: "W", waterfallTaskId: "T1" }]);
    expect(milestones[0]).not.toHaveProperty("derivedCompletionDate");
  });

  it("throws on unknown references, invalid dates and reversed ranges", () => {
    expect(() => deriveDatesFromWaterfall(milestones, tasks, [], [{ id: "W", sprintId: "nope" }])).toThrow(/unknown sprint/);
    expect(() => deriveDatesFromWaterfall([{ id: "M", plannedDate: "2026-02-30" }], [], [], [])).toThrow(/Invalid date/);
    expect(() => deriveDatesFromWaterfall([], [], [sprint("S", "2026-03-02", "2026-03-01", null)], [])).toThrow(/before it starts/);
  });
});

describe("detectDependencyCycles", () => {
  it("returns no cycle for an acyclic graph with shared descendants", () => {
    expect(detectDependencyCycles([edge("A", "B"), edge("A", "C"), edge("B", "D"), edge("C", "D")])).toEqual({
      hasCycle: false,
      cyclePath: [],
    });
  });

  it("returns the exact path across milestones, tasks and work items, without the lead-in", () => {
    const result = detectDependencyCycles([
      edge("lead-in", "work-item"),
      edge("work-item", "task", "delivers_for"),
      edge("task", "milestone", "delivers_for"),
      edge("milestone", "work-item"),
    ]);
    expect(result).toEqual({ hasCycle: true, cyclePath: ["work-item", "task", "milestone", "work-item"] });
  });

  it("detects self-references and ignores relates_to", () => {
    expect(detectDependencyCycles([edge("A", "A")]).cyclePath).toEqual(["A", "A"]);
    expect(detectDependencyCycles([edge("A", "B"), edge("B", "A", "relates_to")]).hasCycle).toBe(false);
  });

  it("handles very long chains", () => {
    const chain = Array.from({ length: 20_000 }, (_, i) => edge(`n${i}`, `n${i + 1}`));
    expect(detectDependencyCycles(chain).hasCycle).toBe(false);
    expect(detectDependencyCycles([...chain, edge("n20000", "n0")]).cyclePath).toHaveLength(20_002);
  });
});

describe("traceUpstreamImpact", () => {
  const milestones = [
    { id: "M-paid", isPaidDeliverable: true, paymentAmount: 50_000.1 },
    { id: "M-paid-2", isPaidDeliverable: true, paymentAmount: 25_000.2 },
    { id: "M-free", isPaidDeliverable: false, paymentAmount: null },
    { id: "M-safe", isPaidDeliverable: true, paymentAmount: 99 },
  ];
  const edges = [
    edge("W1", "W2"),
    edge("W2", "T1", "delivers_for"),
    edge("T1", "M-paid", "delivers_for"),
    edge("T1", "M-free", "delivers_for"),
    edge("M-paid", "M-paid-2"),
    edge("W1", "M-safe", "relates_to"),
    edge("W9", "M-safe", "delivers_for"),
  ];

  it("finds every threatened milestone with its path and the payment at risk", () => {
    const impact = traceUpstreamImpact("W1", edges, milestones);
    expect(impact.impactedNodeIds).toEqual(["W2", "T1", "M-paid", "M-free", "M-paid-2"]);
    expect(impact.threatenedMilestones.map((m) => m.milestoneId)).toEqual(["M-paid", "M-free", "M-paid-2"]);
    expect(impact.threatenedPaidMilestones.map((m) => m.path)).toEqual([
      ["W1", "W2", "T1", "M-paid"],
      ["W1", "W2", "T1", "M-paid", "M-paid-2"],
    ]);
    expect(impact.totalPaymentAtRisk).toBe(75_000.3);
  });

  it("only follows edges away from the starting node", () => {
    expect(traceUpstreamImpact("M-paid-2", edges, milestones).impactedNodeIds).toEqual([]);
  });

  it("terminates on cyclic graphs", () => {
    const impact = traceUpstreamImpact("A", [edge("A", "B"), edge("B", "A"), edge("B", "M-paid")], milestones);
    expect(impact.impactedNodeIds).toEqual(["B", "M-paid"]);
  });
});
