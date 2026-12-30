import type { Workspace } from "@hybrid-pm/shared";
import { describe, expect, it } from "vitest";
import { buildBacklogTree } from "./backlogTree";
import { readableDates } from "./format";
import { createTimeline } from "./timeline";

describe("createTimeline", () => {
  it("places days, inclusive ranges and month starts", () => {
    const scale = createTimeline(["2027-02-08", "2027-01-30"], 0)!;
    expect(scale).toMatchObject({ start: "2027-01-30", end: "2027-02-08", totalDays: 10 });
    expect(scale.at("2027-02-04")).toBe(50);
    expect(scale.span("2027-01-30", "2027-01-30")).toEqual({ left: "0%", width: "10%" });
    expect(scale.months).toEqual([{ date: "2027-02-01", left: 20 }]);
    expect(createTimeline([])).toBeNull();
  });
});

it("rewrites ISO dates inside messages", () => {
  expect(readableDates("US-1 was due 2026-12-17 and is late")).toBe("US-1 was due 17 Dec and is late");
});

describe("backlog tree", () => {
  const item = (code: string, type: string, parentCode: string | null) =>
    ({ code, type, parentCode }) as Workspace["workItems"][number];
  const items = [item("US-1", "user_story", "FN-1"), item("FN-1", "function", "EP-1"), item("EP-1", "epic", null), item("BUG-1", "bug", "elsewhere")];

  it("nests children whatever the order, and keeps orphans", () => {
    const tree = buildBacklogTree(items);
    expect(tree.map((n) => n.item.code)).toEqual(["EP-1", "BUG-1"]);
    expect(tree[0]!.children[0]!.children[0]!.item.code).toBe("US-1");
  });
});
