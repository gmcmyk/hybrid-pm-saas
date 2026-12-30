"use client";
import { useParams, usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { WorkItemPanel } from "@/components/WorkItemPanel";
import { WorkspaceProvider } from "@/lib/workspace";

export default function ProjectLayout({ children }: { children: ReactNode }) {
  const { projectId } = useParams<{ projectId: string }>();
  // The overview canvas fills the screen and brings its own <main>.
  const isCanvas = usePathname() === `/projects/${projectId}`;
  return (
    <WorkspaceProvider key={projectId} projectId={projectId}>
      {isCanvas ? children : <main className="mx-auto max-w-[100rem] px-4 py-6 sm:px-6">{children}</main>}
      <WorkItemPanel />
    </WorkspaceProvider>
  );
}
