/** The project a path is inside, if any. /projects/new is not a project. */
export const projectIdIn = (pathname: string): string | null => {
  const id = /^\/projects\/([^/]+)/.exec(pathname)?.[1];
  return id === undefined || id === "new" ? null : id;
};

/** A path segment as written, even if it is not valid encoding. */
export const decodeSegment = (segment: string): string => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

/** The views of one project, in the order of its switcher. */
export const projectViews = (projectId: string, isProjectAdmin: boolean) => [
  { label: "Overview", path: "" },
  { label: "AI Chat", path: "chat" },
  { label: "Kanban", path: "board" },
  { label: "Gantt", path: "gantt" },
  { label: "Release Train", path: "release-trains" },
  { label: "Sprints", path: "sprints" },
  ...(isProjectAdmin ? [{ label: "Settings", path: "settings" }] : []),
].map(({ label, path }) => ({ label, path, href: `/projects/${projectId}${path && `/${path}`}` }));

export const PAGES: Record<string, string> = {
  "/": "Home", "/sysadmin": "System Settings", "/projects/new": "New Project", "/tasks/today": "Today's Top Tasks", "/developer": "Developer Access",
};

/** What someone is looking at, for the assistant. `focus` is the code a link asked to show. */
export function pageAt(pathname: string, focus: string | null): { view: string; code: string | null } {
  const projectId = projectIdIn(pathname);
  if (!projectId) return { view: PAGES[pathname] ?? "Hybrid PM", code: null };
  const [, , , segment = "", detail] = pathname.split("/");
  const code = detail ? decodeSegment(detail) : focus;
  const view = segment === "issues" ? "Card" : segment === "onboarding" ? "Import" : projectViews(projectId, true).find((v) => v.path === segment)?.label ?? "Project";
  return { view, code };
}
