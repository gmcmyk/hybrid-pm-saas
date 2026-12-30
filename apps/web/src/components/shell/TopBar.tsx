"use client";
import { Pin } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { entitiesOf } from "@/lib/entities";
import { usePins } from "@/lib/pins";
import { useSession } from "@/lib/session";
import { useWorkspaces } from "@/lib/workspace";
import { useHere } from "./Sidebar";

const VIEWS: Record<string, string> = {
  "": "Overview", gantt: "Hybrid Gantt", "release-trains": "Release Trains", sprints: "Sprints", board: "Kanban Board",
  "my-work": "My Work", onboarding: "Import and plan", settings: "Settings",
};
const PINNABLE = ["", "gantt", "release-trains", "sprints", "board"];

/** Says where you are, and pins it to the sidebar. */
export function TopBar({ hasSidebar }: { hasSidebar: boolean }) {
  const { user } = useSession();
  const { entries } = useWorkspaces();
  const { pins, toggle } = usePins();
  const pathname = usePathname();
  const here = useHere();

  const [, projectId, view = "", detail] = /^\/projects\/([^/]+)(?:\/([^/]+))?(?:\/([^/]+))?/.exec(pathname) ?? [];
  const project = user.memberships.find((m) => m.projectId === projectId);
  const workspace = projectId ? entries[projectId]?.data : null;
  // A sprint has its own page. A train, or anything on the Gantt, is a view with something in focus.
  const target = workspace && (detail || here !== pathname)
    ? [...entitiesOf(workspace).values()].find((e) => e.href === here) : undefined;
  const viewName = VIEWS[view] ?? "";
  const label = target ? `${target.code} ${target.name}` : `${project?.projectName ?? ""}: ${viewName}`;
  const href = target ? here : pathname;
  const isPinned = pins.some((p) => p.href === href);

  return (
    <header className={`sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-paper pr-4 pl-16 ${hasSidebar ? "lg:pl-6" : ""}`}>
      <nav aria-label="Location" className="flex min-w-0 items-baseline gap-2">
        {project ? (
          <>
            <Link href={`/projects/${projectId}`} className="truncate font-extrabold hover:underline">{project.projectName}</Link>
            <span aria-hidden className="text-ink-soft">/</span>
            {detail || target
              ? <Link href={`/projects/${projectId}/${view}`} className="shrink-0 hover:underline">{viewName}</Link>
              : <span className="shrink-0">{viewName}</span>}
            {target && <><span aria-hidden className="text-ink-soft">/</span><Link href={here} aria-current="page" title={target.name} className="truncate hover:underline">{target.code}</Link></>}
          </>
        ) : <span className="font-extrabold">{pathname === "/sysadmin" ? "System administration" : "Home"}</span>}
      </nav>
      {project && PINNABLE.includes(view) && (
        <button
          type="button" aria-pressed={isPinned} aria-label={`Pin ${label}`} title={isPinned ? "Unpin from the sidebar" : "Pin to the sidebar"}
          onClick={() => toggle({ href, label, projectId: project.projectId })}
          className="ml-auto grid size-10 shrink-0 place-items-center rounded-md hover:bg-rail-pale aria-pressed:text-rail"
        >
          <Pin aria-hidden className="size-5" fill={isPinned ? "currentColor" : "none"} />
        </button>
      )}
    </header>
  );
}
