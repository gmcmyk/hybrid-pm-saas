import { describe, expect, it } from "vitest";
import { addDays, findDates } from "./dates.js";
import { DependencyCycleError, type DependencyEdge } from "./dependencyGraph.js";
import { calculateWsjf, scheduleSprints, scheduleTasks } from "./planner.js";

const blocks = (sourceId: string, targetId: string): DependencyEdge => ({ sourceId, targetId, relationType: "blocks" });

describe("findDates", () => {
  it.each([
    ["by 2027-03-31 please", ["2027-03-31"]],
    ["31 March 2027 or Apr 5th, 2027", ["2027-03-31", "2027-04-05"]],
    ["the 1st of May 2027", ["2027-05-01"]],
    ["31/03/2027", ["2027-03-31"]],
    ["03/04/2027", ["2027-04-03", "2027-03-04"]],
    ["end of Q1 2027, March 2027, 31/03/27, 2027-02-30", []],
  ])("reads %j", (text, expected) => expect(findDates(text)).toEqual(expected));
});

describe("scheduleTasks", () => {
  it("chains dependencies with inclusive durations and rolls up parents", () => {
    const tasks = [
      { id: "P", durationDays: 0 },
      { id: "A", durationDays: 10, parentTaskId: "P" },
      { id: "B", durationDays: 5, parentTaskId: "P" },
      { id: "C", durationDays: 0 },
    ];
    const plan = scheduleTasks(tasks, [blocks("A", "B"), blocks("P", "C")], "2027-02-25");
    expect(Object.fromEntries(plan)).toEqual({
      A: { start: "2027-02-25", end: "2027-03-06" },
      B: { start: "2027-03-07", end: "2027-03-11" },
      P: { start: "2027-02-25", end: "2027-03-11" },
      C: { start: "2027-03-12", end: "2027-03-12" },
    });
  });

  it("honours earliest starts, even before the project start", () => {
    const tasks = [
      { id: "early", durationDays: 1, earliestStart: "2027-01-01" },
      { id: "free", durationDays: 1 },
      { id: "late", durationDays: 1, earliestStart: "2027-01-20" },
    ];
    const plan = scheduleTasks(tasks, [blocks("early", "late")], "2027-01-10");
    expect([...plan.values()].map((r) => r.start)).toEqual(["2027-01-01", "2027-01-10", "2027-01-20"]);
  });

  it("gives no dates when none is known, and still rejects cycles", () => {
    const tasks = [{ id: "A", durationDays: 1 }, { id: "B", durationDays: 1 }];
    expect(scheduleTasks(tasks, []).size).toBe(0);
    expect(() => scheduleTasks(tasks, [blocks("A", "B"), blocks("B", "A")])).toThrow(DependencyCycleError);
  });
});

describe("scheduleSprints", () => {
  it("runs each train's sprints back to back", () => {
    const plan = scheduleSprints(
      [
        { id: "1", releaseTrainId: "X", earliestStart: "2027-02-01" },
        { id: "2", releaseTrainId: "X", earliestStart: "2027-02-01" },
        { id: "3", releaseTrainId: "Y" },
        { id: "4" },
      ],
      14,
      new Map([["Y", "2027-02-28"]]),
    );
    expect(Object.fromEntries(plan)).toEqual({
      1: { start: "2027-02-01", end: "2027-02-14" },
      2: { start: "2027-02-15", end: "2027-02-28" },
      3: { start: "2027-03-01", end: "2027-03-14" },
    });
  });
});

it("adds days across month ends and calculates WSJF", () => {
  expect(addDays("2028-02-28", 2)).toBe("2028-03-01");
  expect(calculateWsjf({ businessValue: 8, timeCriticality: 5, riskReduction: 3, jobSize: 3 })).toBe(5.33);
  expect(() => calculateWsjf({ businessValue: 1, timeCriticality: 1, riskReduction: 1, jobSize: 0 })).toThrow();
});
