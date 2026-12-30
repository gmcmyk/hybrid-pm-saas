"use client";
import Link from "next/link";
import { HomeCanvas } from "@/components/home/HomeCanvas";
import { Canvas, Empty } from "@/components/ui";
import { useSession } from "@/lib/session";
import { useWorkspaces, WorkspaceProvider } from "@/lib/workspace";

export default function HomePage() {
  const { user } = useSession();
  const { currentProjectId } = useWorkspaces();
  if (!currentProjectId) {
    return (
      <Canvas>
        {user.isSystemAdmin ? (
          <Empty title="You are not a member of any project">
            Conversations are about one project. <Link href="/projects/new" className="font-semibold underline">Create a project</Link>, or ask a Project Admin to add you to theirs.
          </Empty>
        ) : <Empty title="You are not on a project yet">Ask a Project Admin to invite {user.email}.</Empty>}
      </Canvas>
    );
  }
  return (
    <WorkspaceProvider key={currentProjectId} projectId={currentProjectId}>
      <HomeCanvas />
    </WorkspaceProvider>
  );
}
