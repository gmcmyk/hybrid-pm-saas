import type { CurrentUser } from "@hybrid-pm/shared";
import { describe, expect, it } from "vitest";
import { getTourSteps } from "./tourSteps";

const user = (membership: { isProjectAdmin?: boolean; permissions?: string[] } | null, isSystemAdmin = false) =>
  ({ isSystemAdmin, memberships: membership ? [{ projectId: "p1", isProjectAdmin: false, permissions: [], ...membership }] : [] }) as unknown as CurrentUser;
const openable = (u: CurrentUser) => getTourSteps({ homeRoute: "/", projectId: "p1" }).filter((s) => s.canOpen(u)).map((s) => s.stepNumber);

describe("getTourSteps", () => {
  it("points each step at its live screen", () => {
    const steps = getTourSteps({ homeRoute: "/home", projectId: "p1" });
    expect(steps.map((s) => s.stepNumber)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(steps.map((s) => s.targetRoute)).toEqual([
      "/home", "/sysadmin", "/projects/p1/settings", "/projects/p1/onboarding", "/projects/p1/gantt", "/tasks/today",
    ]);
  });

  it("has no project screens before there is a project", () => {
    expect(getTourSteps({ homeRoute: "/", projectId: null }).map((s) => s.targetRoute)).toEqual(["/", "/sysadmin", null, null, null, "/tasks/today"]);
  });

  it("knows which screens each role can open", () => {
    expect(openable(user(null, true))).toEqual([1, 2]);
    expect(openable(user({ isProjectAdmin: true }))).toEqual([1, 3, 4, 5, 6]);
    expect(openable(user({ permissions: ["plan:edit"] }))).toEqual([1, 4, 5, 6]);
    expect(openable(user({}))).toEqual([1, 5, 6]);
  });
});
