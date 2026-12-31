"use client";
import { canMutateTicket, type DailyBriefing, toIsoDate } from "@hybrid-pm/shared";
import { useState } from "react";
import { Button, Canvas, Loading, Notice, SectionTitle } from "@/components/ui";
import { EntityLink, PILL } from "@/components/ui/EntityLink";
import { Briefing } from "@/components/views/Triage";
import { getBriefing } from "@/lib/briefing";
import { shortDate } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { myTasks, type Priority } from "@/lib/priorities";
import { useSession } from "@/lib/session";
import { useMyWorkspaces, useWorkspaces, WorkspaceProvider } from "@/lib/workspace";

export default function TodayPage() {
  const { api, user } = useSession();
  const { reload } = useWorkspaces();
  const { workspaces, loading, failed } = useMyWorkspaces();
  const { error, run } = useAction();
  /** Finished here, by item id, with the column each came from. They stay visible, so a slip can be undone. */
  const [finished, setFinished] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const tasks = myTasks(workspaces, toIsoDate(new Date()), new Set(Object.keys(finished)));

  const toggle = ({ workspace: { project }, item }: Priority) => {
    const done = project.workflow.columns.at(-1)!.key;
    const previous = finished[item.id];
    setSaving((s) => new Set(s).add(item.id));
    void run(async () => {
      try {
        await api.moveWorkItem(project.id, item.id, previous ?? done);
        if (previous === undefined) setFinished((f) => ({ ...f, [item.id]: item.status }));
        await reload(project.id);
        if (previous !== undefined) setFinished(({ [item.id]: _, ...rest }) => rest);
      } finally {
        setSaving((s) => new Set([...s].filter((id) => id !== item.id)));
      }
    });
  };
  const list = (priorities: Priority[]) => (
    <ul>{priorities.map((p) => <TaskRow key={p.item.id} task={p} finished={p.item.id in finished} saving={saving.has(p.item.id)} onToggle={() => toggle(p)} />)}</ul>
  );
  const nothing = tasks.today.length + tasks.later.length === 0;
  return (
    <Canvas>
      <h1 className="text-[26px]">Today&apos;s top tasks</h1>
      <p className="mt-1 mb-8 text-ink-soft">Overdue work comes first, then whatever holds up a payment or the critical path.</p>
      {error && <div className="mb-5"><Notice tone="signal" title="The task was not updated">{error}</Notice></div>}
      {failed.length > 0 && <div className="mb-5"><Notice tone="amber" title={`Tasks from ${failed.join(", ")} did not load`}>Reload the page to try again.</Notice></div>}
      {loading && workspaces.length === 0 ? <Loading label="Loading your tasks" /> : (
        <div className="space-y-8">
          {tasks.today.length > 0 && list(tasks.today)}
          {tasks.today.length === 0 && !loading && (
            <p>{user.memberships.length === 0 ? "You are not on a project yet, so no tasks can be assigned to you." : nothing ? "Nothing is assigned to you." : "Nothing needs you today."}</p>
          )}
          {tasks.later.length > 0 && <section><SectionTitle>Coming up</SectionTitle>{list(tasks.later)}</section>}
          {tasks.watching.length > 0 && <section><SectionTitle>Most urgent in the projects you plan</SectionTitle>{list(tasks.watching)}</section>}
          {!nothing && <Briefings />}
        </div>
      )}
    </Canvas>
  );
}

function TaskRow({ task: { workspace, item, isOverdue }, finished, saving, onToggle }: { task: Priority; finished: boolean; saving: boolean; onToggle: () => void }) {
  const { project, me, tasks } = workspace;
  const canMove = canMutateTicket(me, item.type, finished ? "change_status" : "close");
  const milestone = tasks.find((t) => t.code === item.waterfallTaskCode)?.milestoneCode;
  const size = item.storyPoints === null ? null : `${item.storyPoints} pt`;
  return (
    <li className="flex items-center gap-3 border-b border-line py-2.5 max-sm:flex-wrap">
      <input
        type="checkbox" checked={finished} disabled={!canMove || saving} onChange={onToggle} className="size-4 shrink-0 accent-rail"
        aria-label={`Finish ${item.title}`} title={canMove ? undefined : "Your role cannot do this for this type of card"}
      />
      <EntityLink type="issue" id={item.code} projectId={project.id} className={`min-w-0 flex-1 truncate max-sm:basis-[80%] ${finished ? "text-ink-soft line-through" : ""}`}>{item.title}</EntityLink>
      <EntityLink type="project" id={project.id} className={`${PILL} shrink-0 max-sm:ml-7`} />
      {item.sprintCode ? <EntityLink type="sprint" id={item.sprintCode} projectId={project.id} className={`${PILL} shrink-0`} />
        : milestone && <EntityLink type="milestone" id={milestone} projectId={project.id} className={`${PILL} shrink-0`} />}
      <span className={`shrink-0 text-right text-[13px] whitespace-nowrap tabular-nums sm:w-32 ${isOverdue && !finished ? "text-signal" : "text-ink-soft"}`}>
        {[size, item.derivedDueDate && `${isOverdue ? "was due" : "due"} ${shortDate(item.derivedDueDate)}`].filter(Boolean).join(", ") || "No estimate"}
      </span>
    </li>
  );
}

/** The triage agent's next steps and standup draft. Asked for by hand, because each one is an AI call. */
function Briefings() {
  const { api } = useSession();
  const { workspaces } = useMyWorkspaces();
  const { busy, error, run } = useAction();
  const [shown, setShown] = useState<{ projectId: string; briefing: DailyBriefing } | null>(null);
  const mine = workspaces.filter((w) => myTasks([w], "").later.length > 0); // Any open work of mine counts.
  return (
    <section>
      <SectionTitle>Daily briefing</SectionTitle>
      <p className="mb-3">AI suggests a next step for each task, lists what blocks you, and drafts your standup.</p>
      <div className="flex flex-wrap gap-2">
        {mine.map(({ project, me }) => (
          <Button key={project.id} busy={busy} onClick={() => run(async () => setShown({ projectId: project.id, briefing: await getBriefing(api, project.id, me.memberId, { fresh: shown?.projectId === project.id }) }))}>
            {shown?.projectId === project.id ? "Brief me again" : `Brief me on ${project.name}`}
          </Button>
        ))}
      </div>
      {error && <div className="mt-4"><Notice tone="signal" title="The briefing did not load">{error}</Notice></div>}
      {shown && <div className="mt-6"><WorkspaceProvider key={shown.projectId} projectId={shown.projectId}><Briefing briefing={shown.briefing} /></WorkspaceProvider></div>}
    </section>
  );
}
