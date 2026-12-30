import { describe, expect, it } from "vitest";
import { evenBurndown } from "./burndown.js";

describe("evenBurndown", () => {
  it("reaches zero on the last day, across a month end", () => {
    expect(evenBurndown("2027-01-30", "2027-02-02", 10)).toEqual([
      { date: "2027-01-30", remaining: 7.5 }, { date: "2027-01-31", remaining: 5 },
      { date: "2027-02-01", remaining: 2.5 }, { date: "2027-02-02", remaining: 0 },
    ]);
  });
  it("handles one-day sprints, empty sprints and reversed dates", () => {
    expect(evenBurndown("2027-01-01", "2027-01-01", 8)).toEqual([{ date: "2027-01-01", remaining: 0 }]);
    expect(evenBurndown("2027-01-01", "2027-01-02", 0).map((p) => p.remaining)).toEqual([0, 0]);
    expect(evenBurndown("2027-01-05", "2027-01-01", 8)).toEqual([]);
  });
});
