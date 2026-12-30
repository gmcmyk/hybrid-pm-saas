"use client";
import Link from "next/link";
import { HomeCanvas } from "@/components/home/HomeCanvas";
import { Empty } from "@/components/ui";
import { WorkItemPanel } from "@/components/WorkItemPanel";
import { useSession } from "@/lib/session";
import { useWorkspaces, WorkspaceProvider } from "@/lib/workspace";

export default function HomePage() {
  const { user } = useSession();
  const { currentProjectId } = useWorkspaces();
  if (!currentProjectId) {
    return (
      <main className="mx-auto max-w-3xl p-6">
        {user.isSystemAdmin ? (
          <Empty title="You are not a member of any project">
            Conversations are about one project. <Link href="/sysadmin#new-project" className="font-bold underline">Create a project</Link>, or ask a Project Admin to add you to theirs.
          </Empty>
        ) : <Empty title="You are not on a project yet">Ask a Project Admin to invite {user.email}.</Empty>}
      </main>
    );
  }
  return (
    <WorkspaceProvider key={currentProjectId} projectId={currentProjectId}>
      <HomeCanvas />
      <WorkItemPanel />
    </WorkspaceProvider>
  );
}
