import type { Workspace } from "@hybrid-pm/shared";
import { describe, expect, it } from "vitest";
import { describeSprintLoad, detectIntent, sprintLoad, summarizeRisks } from "./assistant";
import { entitiesOf, splitCodes, splitDescription } from "./entities";
import { parsePins, type Pin, togglePin } from "./pins";
import { topPriorities } from "./priorities";

const item = (code: string, more: Partial<Workspace["workItems"][number]> = {}) => ({
  id: code, code, type: "task", title: code, description: null, status: "ready", parentCode: null, waterfallTaskCode: null,
  releaseTrainCode: null, sprintCode: null, assigneeMemberId: null, businessValue: null, storyPoints: null,
  derivedStartDate: null, derivedDueDate: null, milestoneImpact: [], ...more,
}) as Workspace["workItems"][number];
const workspace = (more: Partial<Workspace>) => ({
  project: { id: "p1", workflow: { columns: [{ key: "ready", name: "Ready" }, { key: "done", name: "Done" }] } },
  me: { memberId: "me", isProjectAdmin: false, permissions: [] },
  milestones: [], tasks: [], releaseTrains: [], sprints: [], workItems: [], links: [], scheduleWarnings: [], ...more,
}) as unknown as Workspace;

describe("entitiesOf", () => {
  const entities = entitiesOf(workspace({
    milestones: [{ code: "MS-1", name: "Go" }] as Workspace["milestones"],
    releaseTrains: [{ code: "ART-1", name: "Train" }] as Workspace["releaseTrains"],
    sprints: [{ code: "SPR 1/a", name: "Odd" }] as Workspace["sprints"],
    workItems: [item("US-1", { sprintCode: "SPR 1/a" }), item("BUG-1")],
  }));
  it("sends every kind of code to its own place", () => {
    expect(entities.get("MS-1")!.href).toBe("/projects/p1/gantt?focus=MS-1");
    expect(entities.get("ART-1")!.href).toBe("/projects/p1/release-trains?focus=ART-1");
    expect(entities.get("SPR 1/a")!.href).toBe("/projects/p1/sprints/SPR%201%2Fa");
    expect(entities.get("US-1")!.href).toBe("/projects/p1/sprints/SPR%201%2Fa?item=US-1");
    expect(entities.get("BUG-1")!.href).toBe("/projects/p1/board?item=BUG-1");
  });
});

describe("splitCodes", () => {
  const codes = (text: string, known: string[]) => splitCodes(text, known).filter((p) => p.isCode).map((p) => p.text);
  it("finds whole codes only, and keeps the text intact", () => {
    expect(codes("US-1 waits for TSK-1, not US-10 or US-1-b.", ["US-1", "TSK-1"])).toEqual(["US-1", "TSK-1"]);
    expect(codes("After US-10.", ["US-1", "US-10"])).toEqual(["US-10"]);
    expect(splitCodes("a US-1.", ["US-1"]).map((p) => p.text).join("")).toBe("a US-1.");
  });
  it("ignores codes that read as plain words or numbers, and escapes symbols", () => {
    expect(codes("Design takes 3 days", ["Design", "3"])).toEqual([]);
    expect(codes("See A.1+ now", ["A.1+"])).toEqual(["A.1+"]);
    expect(splitCodes("plain", [])).toEqual([{ text: "plain", isCode: false }]);
  });
});

it("reads acceptance criteria out of a description", () => {
  expect(splitDescription("Sign in.\n\nAcceptance criteria:\n- Link works once\n2. Expires")).toEqual({ about: "Sign in.", criteria: ["Link works once", "Expires"] });
  expect(splitDescription("Meets the acceptance criteria of the client")).toEqual({ about: "Meets the acceptance criteria of the client", criteria: [] });
  expect(splitDescription(null)).toEqual({ about: "", criteria: [] });
});

describe("topPriorities", () => {
  const items = [
    item("A-1", { assigneeMemberId: "me", derivedDueDate: "2027-01-09" }),
    item("A-2", { assigneeMemberId: "me", derivedDueDate: "2027-01-20", milestoneImpact: ["Blocks Paid Deliverable MS-2"] }),
    item("A-3", { assigneeMemberId: "me", derivedDueDate: "2027-01-01" }),
    item("A-4", { assigneeMemberId: "me", status: "done", derivedDueDate: "2026-01-01" }),
    item("B-1", { assigneeMemberId: "other", derivedDueDate: "2026-01-01" }),
  ];
  it("puts overdue work first, then paid milestones, and leaves out finished work", () => {
    const { scope, priorities } = topPriorities(workspace({ workItems: items }), "2027-01-05");
    expect(scope).toBe("mine");
    expect(priorities.map((p) => p.item.code)).toEqual(["A-3", "A-2", "A-1"]);
    expect(priorities.map((p) => p.blocksPaidMilestone)).toEqual([false, true, false]);
  });
  it("falls back to the project for planners only", () => {
    const planner = workspace({ workItems: [items[4]!], me: { memberId: "me", isProjectAdmin: false, permissions: ["backlog:edit"] } });
    expect(topPriorities(planner, "2027-01-05")).toMatchObject({ scope: "project", priorities: [{ isOverdue: true }] });
    expect(topPriorities(workspace({ workItems: [items[4]!] }), "2027-01-05")).toEqual({ scope: "mine", priorities: [] });
  });
});

describe("pins", () => {
  const pin: Pin = { href: "/projects/p1/gantt", label: "Gantt", projectId: "p1" };
  it("adds and removes by address", () => {
    expect(togglePin([], pin)).toEqual([pin]);
    expect(togglePin([pin], { ...pin, label: "Renamed" })).toEqual([]);
  });
  it("survives damaged storage and rejects outside links", () => {
    expect(parsePins("{oops")).toEqual([]);
    expect(parsePins(JSON.stringify([pin, null, { ...pin, href: "javascript:alert(1)" }]))).toEqual([pin]);
  });
});

describe("assistant", () => {
  it("routes the starter prompts and leaves the rest alone", () => {
    expect(detectIntent("Show paid milestone risks")).toBe("risks");
    expect(detectIntent("Build a new project with AI")).toBe("coach");
    expect(detectIntent("Plan Release Trains by WSJF")).toBe("plan_trains");
    expect(detectIntent("Show the release trains")).toBe("trains");
    expect(detectIntent("Summarize my tasks today")).toBe("triage");
    expect(detectIntent("Import my Excel file")).toBe("import");
    expect(detectIntent("Tell me a joke")).toBeNull();
  });
  it("reports late paid milestones and overruns", () => {
    const text = summarizeRisks(workspace({
      milestones: [{ code: "MS-2", name: "Beta", isPaidDeliverable: true, plannedDate: "2027-01-10", derivedCompletionDate: "2027-01-12" }] as Workspace["milestones"],
      workItems: [item("US-1", { milestoneImpact: ["Blocks Paid Deliverable MS-2"] }), item("US-2", { milestoneImpact: ["Blocks Paid Deliverable MS-22"] })],
      scheduleWarnings: [{ entityCode: "SPR-4", limitCode: "WF-2", overrunDays: 1 }] as Workspace["scheduleWarnings"],
    }));
    expect(text).toContain("MS-2 Beta is expected 2 days late, on 12 Jan. 1 unfinished work item holds it up.");
    expect(text).toContain("1 schedule overrun:\nSPR-4 ends 1 day after WF-2.");
  });
  it("adds up a sprint without its containers", () => {
    const load = sprintLoad(workspace({ workItems: [
      item("EP-1", { type: "epic", sprintCode: "S-1", storyPoints: 40 }), item("US-1", { sprintCode: "S-1", storyPoints: 5, status: "done" }),
      item("US-2", { sprintCode: "S-1", storyPoints: 3 }), item("US-3", { sprintCode: "S-1" }), item("US-4", { sprintCode: "S-2", storyPoints: 8 }),
    ] }), "S-1");
    expect(load).toMatchObject({ committed: 8, finished: 5, unestimated: 1 });
    expect(describeSprintLoad(8, 6)).toBe("2 points over capacity");
    expect(describeSprintLoad(8, 30)).toBe("22 points free");
  });
});
