"use client";
import type { CurrentUser } from "@hybrid-pm/shared";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { Button, Canvas, Loading, Notice, SectionTitle } from "@/components/ui";
import { EntityLink } from "@/components/ui/EntityLink";
import { CoachWizard } from "@/components/views/CoachWizard";
import { NewProjectForm } from "@/components/views/NewProject";
import { useResource } from "@/lib/hooks";
import { canEditPlan, newProjectStep } from "@/lib/priorities";
import { useSession } from "@/lib/session";
import { WorkspaceProvider } from "@/lib/workspace";

const planPath = (projectId: string) => `/projects/new?project=${projectId}`;

/**
 * A System Admin creates the project, then its Project Admin plans it with the coach. The step comes
 * from the address, because switching user remounts the page.
 */
export default function NewProjectPage() {
  const { user, users, actAs } = useSession();
  const now = newProjectStep(user, users, useSearchParams().get("project"));
  return (
    <Canvas>
      {now.step === "switch" && <SwitchToAdmin admin={now.admin} />}
      {now.step === "create" && <CreateProject />}
      {now.step === "handOff" && (
        <Step number={3} title={`Plan ${now.project.projectName}`}>
          <Notice tone="info" title={`Switch to ${now.planner.name} to plan this project`}>
            <p>The project is there. You are acting as {roleOf(user)}, and {now.planner.name} is its {now.project.roleName}.</p>
            <Button variant="primary" className="mt-3" onClick={() => actAs(now.planner.id)}>Switch to {now.planner.name}</Button>
          </Notice>
          {user.isSystemAdmin && <p className="mt-6"><Link href="/projects/new" className="underline underline-offset-4">Create another project</Link></p>}
        </Step>
      )}
      {now.step === "plan" && (
        <Step number={3} title={`Plan ${now.project.projectName}`}>
          <p className="text-ink-soft">Describe it in your own words. The coach drafts the structure, and the scheduling engine works out the dates.</p>
          <p className="mt-2 mb-8 text-ink-soft">
            The plan is saved into <EntityLink type="project" id={now.project.projectId} className="font-semibold text-ink" />. For a different project, <Link href="/projects/new" className="underline underline-offset-4">create a new one</Link>.
          </p>
          <WorkspaceProvider key={now.project.projectId} projectId={now.project.projectId}><CoachWizard /></WorkspaceProvider>
        </Step>
      )}
    </Canvas>
  );
}

const roleOf = (user: CurrentUser) => (user.isSystemAdmin ? "System Admin" : user.name);

function Step({ number, title, children }: { number: 1 | 2 | 3; title: string; children: ReactNode }) {
  return (
    <>
      <p className="text-[13.5px] text-ink-soft">Step {number} of 3</p>
      <h1 className="mb-3 text-[26px]">{title}</h1>
      {children}
    </>
  );
}

function SwitchToAdmin({ admin }: { admin: CurrentUser | undefined }) {
  const { user, actAs } = useSession();
  const router = useRouter();
  return (
    <Step number={1} title="New project">
      <Notice tone="info" title={admin ? "Switch to System Admin to create a project" : "Ask a System Admin to create the project"}>
        <p>You are acting as {user.name}. Only a System Admin can create projects. Once it exists, you switch back to plan it.</p>
        {admin && (
          <Button
            variant="primary" className="mt-3"
            onClick={() => {
              router.replace(`/projects/new?for=${user.id}`);
              actAs(admin.id);
            }}
          >
            Switch to System Admin
          </Button>
        )}
      </Notice>
      <ExistingProjects />
    </Step>
  );
}

function CreateProject() {
  const { api, refreshUsers } = useSession();
  const { data, error } = useResource(api.overview);
  const router = useRouter();
  const startedBy = useSearchParams().get("for") ?? "";
  const onCreated = async (projectId: string) => {
    await refreshUsers();
    router.replace(planPath(projectId));
  };
  return (
    <Step number={2} title="Create the project">
      <p className="mb-8 text-ink-soft">Choose who will run it as Project Admin. Next, you switch to that person to plan it.</p>
      {error && !data ? <Notice tone="signal" title="The form did not load">{error}</Notice>
        : !data ? <Loading label="Loading the form" />
        : <NewProjectForm key={startedBy} overview={data} defaultAdminId={startedBy} onCreated={onCreated} />}
      <ExistingProjects />
    </Step>
  );
}

function ExistingProjects() {
  const { user } = useSession();
  const existing = user.memberships.filter(canEditPlan);
  if (existing.length === 0) return null;
  return (
    <section className="mt-10">
      <SectionTitle>Or add to a project you already have</SectionTitle>
      <ul>
        {existing.map((m) => (
          <li key={m.projectId} className="flex justify-between gap-4 border-b border-line py-2.5">
            <EntityLink type="project" id={m.projectId} className="truncate" />
            <Link href={planPath(m.projectId)} className="shrink-0 text-ink-soft hover:text-ink hover:underline">Plan with the coach</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
