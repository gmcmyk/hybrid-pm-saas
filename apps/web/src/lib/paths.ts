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
