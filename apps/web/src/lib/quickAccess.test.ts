import type { CurrentUser, ProjectMembership } from "@hybrid-pm/shared";
import { describe, expect, it } from "vitest";
import { projectViews, quickLinks } from "./quickAccess";

const member = (roleKey: string, permissions: string[] = [], isProjectAdmin = false) =>
  ({ projectId: "p1", roleKey, permissions, isProjectAdmin }) as unknown as ProjectMembership;
const labels = (membership: ProjectMembership | undefined, isSystemAdmin = false) =>
  quickLinks({ isSystemAdmin } as CurrentUser, membership).map((l) => l.label);

describe("quickLinks", () => {
  it("gives each role its own links", () => {
    expect(labels(undefined, true)).toEqual(["New Project", "System Settings", "Search", "Interactive Guide"]);
    expect(labels(member("project_admin", [], true))).toEqual(["New Project", "Project Settings", "Search", "Interactive Guide"]);
    expect(labels(member("project_manager", ["plan:edit"]))).toEqual(["New Project (AI Wizard)", "Import Excel", "Risk Radar", "Search"]);
    expect(labels(member("developer"))).toEqual(["My Daily Triage", "Search", "Interactive Guide"]);
    expect(labels(undefined)).toEqual(["Search", "Interactive Guide"]);
  });
  it("explains planning links the server would refuse", () => {
    const blocked = quickLinks({ isSystemAdmin: false } as CurrentUser, member("product_owner", ["backlog:edit"])).filter((l) => l.unavailable);
    expect(blocked.map((l) => l.label)).toEqual(["New Project (AI Wizard)", "Import Excel"]);
  });
  it("shows project settings to Project Admins only", () => {
    expect(projectViews(member("developer")).map((v) => v.label)).not.toContain("Settings");
    expect(projectViews(member("project_admin", [], true)).map((v) => v.label)).toContain("Settings");
  });
});
