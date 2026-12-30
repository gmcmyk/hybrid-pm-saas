/** What the top of the sidebar offers each role. Pure. */
import type { CurrentUser, ProjectMembership } from "@hybrid-pm/shared";

export type Audience = "admin" | "planner" | "developer";
export type QuickIcon = "new" | "settings" | "search" | "guide" | "import" | "risk" | "triage";
export interface QuickLink {
  icon: QuickIcon;
  label: string;
  /** Search and the guide open in place, so they have no address. */
  href?: string;
  /** Why the link does not work for this person. The role shows it, but the server would refuse. */
  unavailable?: string;
}

export function audienceOf(user: CurrentUser, membership: ProjectMembership | undefined): Audience {
  if (user.isSystemAdmin || membership?.isProjectAdmin) return "admin";
  const plans = membership && (["project_manager", "product_owner"].includes(membership.roleKey)
    || membership.permissions.includes("plan:edit") || membership.permissions.includes("backlog:edit"));
  return plans ? "planner" : "developer";
}

export function quickLinks(user: CurrentUser, membership: ProjectMembership | undefined): QuickLink[] {
  const project = membership ? `/projects/${membership.projectId}` : null;
  const search: QuickLink = { icon: "search", label: "Search" };
  const guide: QuickLink = { icon: "guide", label: "Interactive Guide" };
  switch (audienceOf(user, membership)) {
    case "admin":
      return [
        // Only a System Admin can create a project. A Project Admin builds the plan of theirs with the coach.
        { icon: "new", label: "New Project", href: user.isSystemAdmin ? "/sysadmin#new-project" : `${project}?ask=coach` },
        ...(user.isSystemAdmin ? [{ icon: "settings", label: "System Settings", href: "/sysadmin" } as const] : []),
        ...(membership?.isProjectAdmin ? [{ icon: "settings", label: "Project Settings", href: `${project}/settings` } as const] : []),
        search,
        guide,
      ];
    case "planner": {
      const blocked = membership!.permissions.includes("plan:edit")
        ? {} : { unavailable: "Your role cannot edit the plan. A Project Admin can allow it in Project Settings." };
      return [
        { icon: "new", label: "New Project (AI Wizard)", href: `${project}?ask=coach`, ...blocked },
        { icon: "import", label: "Import Excel", href: `${project}/onboarding`, ...blocked },
        { icon: "risk", label: "Risk Radar", href: `${project}?ask=risks` },
        search,
      ];
    }
    case "developer":
      return [...(project ? [{ icon: "triage", label: "My Daily Triage", href: `${project}/my-work` } as const] : []), search, guide];
  }
}

/** The views of one project, in the order of the sidebar. */
export const projectViews = (membership: Pick<ProjectMembership, "projectId" | "isProjectAdmin">) => [
  { label: "Overview Canvas", href: `/projects/${membership.projectId}` },
  { label: "Hybrid Gantt", href: `/projects/${membership.projectId}/gantt` },
  { label: "Release Trains", href: `/projects/${membership.projectId}/release-trains` },
  { label: "Sprints", href: `/projects/${membership.projectId}/sprints` },
  { label: "Kanban Board", href: `/projects/${membership.projectId}/board` },
  ...(membership.isProjectAdmin ? [{ label: "Settings", href: `/projects/${membership.projectId}/settings` }] : []),
];
