"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Canvas, Loading, Notice, SectionTitle } from "@/components/ui";
import { EntityLink } from "@/components/ui/EntityLink";
import { CoachWizard } from "@/components/views/CoachWizard";
import { type CreatedProject, NewProjectForm } from "@/components/views/NewProject";
import { useResource } from "@/lib/hooks";
import { canEditPlan, canStartProject } from "@/lib/priorities";
import { useSession } from "@/lib/session";
import { WorkspaceProvider } from "@/lib/workspace";

/** A System Admin creates the empty project. Whoever plans it then builds the plan by talking to the coach. */
export default function NewProjectPage() {
  const { user } = useSession();
  const router = useRouter();
  const asked = useSearchParams().get("project");
  const drafts = user.memberships.filter(canEditPlan);
  const target = drafts.find((m) => m.projectId === asked) ?? (user.isSystemAdmin ? undefined : drafts[0]);
  if (!canStartProject(user)) {
    return <Canvas><Notice tone="amber" title="Your role cannot start a project">Ask a System Admin to create one, or a Project Admin for the permission to edit the plan.</Notice></Canvas>;
  }
  return (
    <Canvas>
      <h1 className="text-[26px]">{target ? "What are you planning?" : "New project"}</h1>
      {target ? (
        <>
          <p className="mt-1 text-ink-soft">Describe it in your own words. The coach drafts the structure, and the scheduling engine works out the dates.</p>
          <label className="mt-4 mb-8 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px] text-ink-soft">
            The plan is saved into
            <select value={target.projectId} onChange={(e) => router.replace(`/projects/new?project=${e.target.value}`)} className="h-[30px] max-w-64 rounded-lg border border-line bg-transparent px-1.5 text-ink">
              {drafts.map((m) => <option key={m.projectId} value={m.projectId}>{m.projectName}</option>)}
            </select>
            {!user.isSystemAdmin && "A System Admin can create a separate project for it."}
          </label>
          <WorkspaceProvider key={target.projectId} projectId={target.projectId}><CoachWizard /></WorkspaceProvider>
        </>
      ) : <CreateFirst />}
    </Canvas>
  );
}

function CreateFirst() {
  const { api, user, users, refreshUsers } = useSession();
  const { data, error } = useResource(api.overview);
  const router = useRouter();
  const [created, setCreated] = useState<CreatedProject | null>(null);
  const drafts = user.memberships.filter(canEditPlan);
  const onCreated = async (project: CreatedProject) => {
    await refreshUsers();
    if (project.adminId === user.id) router.replace(`/projects/new?project=${project.id}`);
    else setCreated(project);
  };
  if (error && !data) return <div className="mt-6"><Notice tone="signal" title="The form did not load">{error}</Notice></div>;
  if (!data) return <Loading label="Loading the form" />;
  return (
    <>
      <p className="mt-1 mb-8 text-ink-soft">Create the project first. Its Project Admin then builds the plan here, in conversation with the coach.</p>
      {created && (
        <div className="mb-8">
          <Notice tone="clear" title={`Created ${created.name}`}>{users.find((u) => u.id === created.adminId)?.name ?? "The Project Admin"} can now open New Project and plan it.</Notice>
        </div>
      )}
      <NewProjectForm overview={data} onCreated={onCreated} />
      {drafts.length > 0 && (
        <section className="mt-10">
          <SectionTitle>Or plan a project you already run</SectionTitle>
          <ul>
            {drafts.map((m) => (
              <li key={m.projectId} className="flex justify-between gap-4 border-b border-line py-2.5">
                <EntityLink type="project" id={m.projectId} className="truncate" />
                <button type="button" onClick={() => router.replace(`/projects/new?project=${m.projectId}`)} className="shrink-0 text-ink-soft hover:text-ink hover:underline">Talk to the coach</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
