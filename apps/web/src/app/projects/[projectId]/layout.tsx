"use client";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { WorkItemPanel } from "@/components/WorkItemPanel";
import { useWorkspace, WorkspaceProvider } from "@/lib/workspace";

export default function ProjectLayout({ children }: { children: ReactNode }) {
  const { projectId } = useParams<{ projectId: string }>();
  return (
    <WorkspaceProvider projectId={projectId}>
      <ProjectHeader />
      <main className="mx-auto max-w-[100rem] px-4 py-6 sm:px-6">{children}</main>
      <WorkItemPanel />
    </WorkspaceProvider>
  );
}

function ProjectHeader() {
  const { workspace: { project, me }, can } = useWorkspace();
  const pathname = usePathname();
  const views = [
    { path: "gantt", label: "Timeline", show: true },
    { path: "release-trains", label: "Release trains", show: true },
    { path: "my-work", label: "My work", show: true },
    { path: "onboarding", label: "Import and plan", show: can("plan:edit") },
    { path: "settings", label: "Settings", show: me.isProjectAdmin },
  ].filter((v) => v.show);
  return (
    <div className="border-b border-line bg-sheet px-4 sm:px-6">
      <div className="mx-auto flex max-w-[100rem] flex-wrap items-end justify-between gap-x-8">
        <p className="py-3">
          <span className="font-extrabold">{project.name}</span>{" "}
          <span className="text-ink-soft">for {project.organizationName}</span>
        </p>
        <nav aria-label="Project" className="flex flex-wrap gap-x-6">
          {views.map(({ path, label }) => {
            const href = `/projects/${project.id}/${path}`;
            return (
              <Link
                key={path}
                href={href}
                aria-current={pathname === href ? "page" : undefined}
                className="border-b-4 border-transparent py-3 font-bold text-ink-soft hover:text-ink aria-[current=page]:border-ink aria-[current=page]:text-ink"
              >
                {label}
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
