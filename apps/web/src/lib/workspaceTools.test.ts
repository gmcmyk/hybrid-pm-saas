import type { CurrentUser, ProjectMembership, Workspace } from "@hybrid-pm/shared";
import { describe, expect, it } from "vitest";
import { describeSprintLoad, detectIntent, hasPlan, sprintLoad, summarizeReleases, summarizeRisks } from "./assistant";
import { entitiesOf, splitCodes, splitDescription } from "./entities";
import { parsePins, type Pin, togglePin } from "./pins";
import { decodeSegment, projectIdIn, projectViews } from "./paths";
import { myTasks, newProjectStep } from "./priorities";
import { promptKey } from "./promptKeys";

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
    workItems: [item("US-1", { sprintCode: "SPR 1/a" }), item("BUG-1"), item("EP-1", { type: "epic" })],
  }));
  it("sends every kind of code to its own place", () => {
    expect(entities.get("MS-1")!.href).toBe("/projects/p1/gantt?focus=MS-1");
    expect(entities.get("ART-1")!.href).toBe("/projects/p1/release-trains?focus=ART-1");
    expect(entities.get("SPR 1/a")!.href).toBe("/projects/p1/sprints/SPR%201%2Fa");
    expect(entities.get("US-1")!.href).toBe("/projects/p1/issues/US-1");
    expect(entities.get("EP-1")).toMatchObject({ type: "epic", href: "/projects/p1/issues/EP-1" });
    expect(entities.get("BUG-1")!.href).toBe("/projects/p1/issues/BUG-1");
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

describe("myTasks", () => {
  const items = [
    item("A-1", { assigneeMemberId: "me", derivedStartDate: "2027-01-02", derivedDueDate: "2027-01-09" }),
    item("A-2", { assigneeMemberId: "me", derivedStartDate: "2027-01-05", derivedDueDate: "2027-01-20", milestoneImpact: ["Blocks Paid Deliverable MS-2"] }),
    item("A-3", { assigneeMemberId: "me", derivedDueDate: "2027-01-01" }),
    item("A-4", { assigneeMemberId: "me", status: "done", derivedDueDate: "2026-01-01" }),
    item("A-5", { assigneeMemberId: "me", derivedStartDate: "2027-01-06", derivedDueDate: "2027-01-08" }),
    item("B-1", { assigneeMemberId: "other", derivedDueDate: "2026-01-01" }),
  ];
  const codes = (list: { item: { code: string } }[]) => list.map((p) => p.item.code);
  it("puts overdue work first, then paid milestones, and keeps work that has not started for later", () => {
    const { today, later, watching } = myTasks([workspace({ workItems: items })], "2027-01-05");
    expect(codes(today)).toEqual(["A-3", "A-2", "A-1"]);
    expect(codes(later)).toEqual(["A-5"]);
    expect(watching).toEqual([]);
  });
  it("ranks across projects, and keeps finished work that was just ticked off", () => {
    const other = workspace({ workItems: [item("C-1", { assigneeMemberId: "me", derivedDueDate: "2026-12-01" })] });
    expect(codes(myTasks([workspace({ workItems: items }), other], "2027-01-05").today)).toEqual(["C-1", "A-3", "A-2", "A-1"]);
    expect(codes(myTasks([workspace({ workItems: items })], "2027-01-05", new Set(["A-4"])).today)).toContain("A-4");
  });
  it("shows a project's work to planners only", () => {
    const planner = workspace({ workItems: [items[5]!], me: { memberId: "me", isProjectAdmin: false, permissions: ["backlog:edit"] } as unknown as Workspace["me"] });
    expect(codes(myTasks([planner], "2027-01-05").watching)).toEqual(["B-1"]);
    expect(myTasks([workspace({ workItems: [items[5]!] })], "2027-01-05").watching).toEqual([]);
  });
});

describe("paths", () => {
  it("does not take the New Project page for a project", () => {
    expect(["/projects/p1", "/projects/p1/gantt", "/projects/new", "/tasks/today"].map(projectIdIn)).toEqual(["p1", "p1", null, null]);
  });
  it("offers Settings to Project Admins only, and survives broken encoding", () => {
    expect(projectViews("p1", false).map((v) => v.label)).not.toContain("Settings");
    expect(projectViews("p1", true).at(-1)!.href).toBe("/projects/p1/settings");
    expect([decodeSegment("SPR%201"), decodeSegment("%E0%A4%A")]).toEqual(["SPR 1", "%E0%A4%A"]);
  });
});

describe("pins", () => {
  const pin: Pin = { href: "/projects/p1", label: "Portal", projectId: "p1" };
  it("adds and removes by address", () => {
    expect(togglePin([], pin)).toEqual([pin]);
    expect(togglePin([pin], { ...pin, label: "Renamed" })).toEqual([]);
  });
  it("survives damaged storage, and drops outside links and pinned views from before", () => {
    expect(parsePins("{oops")).toEqual([]);
    expect(parsePins(JSON.stringify([pin, null, { ...pin, href: "javascript:alert(1)" }, { ...pin, href: "/projects/p1/gantt" }]))).toEqual([pin]);
  });
});

describe("assistant", () => {
  it("routes commands, and leaves questions to the assistant", () => {
    expect(detectIntent("Build a new project with AI")).toBe("coach");
    expect(detectIntent("Plan Release Trains by WSJF")).toBe("plan_trains");
    expect(detectIntent("Import my Excel file")).toBe("import");
    for (const question of ["Which sprint has US-5?", "What is the plan for sprint 2", "Can you build a plan?", "Summarize the release trains", "Why was the Excel import empty"]) {
      expect(detectIntent(question)).toBeNull();
    }
  });
  it("knows a plan without milestones, and dates each release by the sprints its work is in", () => {
    const plan = workspace({
      releaseTrains: [{ code: "ART-1", name: "Later" }, { code: "ART-2", name: "Sooner" }, { code: "ART-3", name: "Idle" }] as Workspace["releaseTrains"],
      sprints: [{ code: "S1", startDate: "2027-01-01", endDate: "2027-01-14" }, { code: "S2", startDate: "2027-01-15", endDate: "2027-01-28" }] as Workspace["sprints"],
      workItems: [
        item("A", { releaseTrainCode: "ART-1", sprintCode: "S1", storyPoints: 2, status: "done" }), item("B", { releaseTrainCode: "ART-1", sprintCode: "S2", storyPoints: 3 }),
        item("C", { releaseTrainCode: "ART-2", sprintCode: "S1" }),
      ],
    });
    expect(summarizeReleases(plan)).toMatchObject([
      { code: "ART-2", end: "2027-01-14" },
      { code: "ART-1", start: "2027-01-01", end: "2027-01-28", sprintCodes: ["S1", "S2"], points: 5, total: 2, finished: 1 },
      { code: "ART-3", start: null, total: 0 },
    ]);
    expect([hasPlan(plan), hasPlan(workspace({}))]).toEqual([true, false]);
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

describe("newProjectStep", () => {
  const on = (projectId: string, more: Partial<ProjectMembership> = {}) => ({ projectId, isProjectAdmin: false, permissions: [], ...more }) as unknown as ProjectMembership;
  const person = (id: string, memberships: ProjectMembership[], isSystemAdmin = false) => ({ id, memberships, isSystemAdmin }) as CurrentUser;
  const root = person("root", [], true);
  const manager = person("manager", [on("demo", { permissions: ["plan:edit"] })]);
  const lead = person("lead", [on("demo", { isProjectAdmin: true }), on("new", { isProjectAdmin: true })]);
  const developer = person("dev", [on("demo")]);
  const users = [manager, lead, developer, root];

  it("never opens an existing project unless the page was opened for it", () => {
    expect(newProjectStep(lead, users, null)).toEqual({ step: "switch", admin: root });
    expect(newProjectStep(manager, users, "gone")).toEqual({ step: "switch", admin: root });
    expect(newProjectStep(lead, [lead], null)).toEqual({ step: "switch", admin: undefined });
    expect(newProjectStep(root, users, null)).toEqual({ step: "create" });
  });
  it("hands a created project to its Project Admin, who then plans it", () => {
    expect(newProjectStep(root, users, "new")).toMatchObject({ step: "handOff", planner: { id: "lead" }, project: { projectId: "new" } });
    expect(newProjectStep(developer, users, "demo")).toMatchObject({ step: "handOff", planner: { id: "lead" } });
    expect(newProjectStep(lead, users, "new")).toMatchObject({ step: "plan", project: { projectId: "new" } });
    expect(newProjectStep(manager, users, "demo")).toMatchObject({ step: "plan" });
  });
});

it("sends on Enter, and starts a line on Alt+Enter and Shift+Enter", () => {
  const press = (more: object = {}, isComposing = false) => promptKey({ key: "Enter", altKey: false, shiftKey: false, nativeEvent: { isComposing }, ...more });
  expect([press(), press({ altKey: true }), press({ shiftKey: true }), press({}, true), press({ key: "a" })]).toEqual(["send", "newLine", null, null, null]);
});
