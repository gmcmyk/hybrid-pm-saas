"use client";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Canvas } from "@/components/ui";
import { projectViews } from "@/lib/paths";
import { useWorkspace, WorkspaceProvider } from "@/lib/workspace";

const WIDE = ["board", "gantt", "release-trains", "sprints", "settings"];

export default function ProjectLayout({ children }: { children: ReactNode }) {
  const { projectId } = useParams<{ projectId: string }>();
  const view = usePathname().split("/")[3] ?? "";
  return (
    <WorkspaceProvider key={projectId} projectId={projectId}>
      <ViewSwitcher view={view} />
      {/* The chat fills the screen and brings its own <main>. */}
      {view === "chat" ? children : <Canvas wide={WIDE.includes(view)}>{children}</Canvas>}
    </WorkspaceProvider>
  );
}

function ViewSwitcher({ view }: { view: string }) {
  const { workspace: { project, me } } = useWorkspace();
  return (
    <nav aria-label="Project views" className="flex h-10 gap-5 overflow-x-auto overflow-y-hidden border-b border-line px-4 text-[13.5px] sm:px-6">
      {projectViews(project.id, me.isProjectAdmin).map(({ label, path, href }) => (
        <Link
          key={path} href={href} aria-current={view === path ? "page" : undefined}
          className="flex shrink-0 items-center border-b-2 border-transparent text-ink-soft hover:text-ink focus-visible:-outline-offset-2 aria-[current=page]:border-rail aria-[current=page]:font-medium aria-[current=page]:text-rail"
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
