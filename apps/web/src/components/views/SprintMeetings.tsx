"use client";
import { canMutateTicket, type MeetingCheck, type MeetingUpdate, type RetroNotes, type SprintCeremonies } from "@hybrid-pm/shared";
import { Sparkles, Trash2 } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { Button, Field, Notice } from "@/components/ui";
import { EntityLink, LinkedText } from "@/components/ui/EntityLink";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";

interface Props {
  sprintCode: string;
  ceremonies: SprintCeremonies;
  reload: () => Promise<void>;
}

/** Notes and checklists of a sprint's three meetings. Each is saved by itself, and starts over from what was saved. */
export function SprintMeetings(props: Props) {
  const { can } = useWorkspace();
  const { planning, review, retro } = props.ceremonies;
  const canEdit = can("backlog:edit", "plan:edit");
  return (
    <div className="space-y-10">
      {!canEdit && <p className="text-ink-soft">You can read these notes. People who plan sprints can change them.</p>}
      <Planning key={`p${planning.revision}`} {...props} canEdit={canEdit} />
      <Review key={`v${review.revision}`} {...props} canEdit={canEdit} />
      <Retro key={`r${retro.revision}`} {...props} canEdit={canEdit} />
    </div>
  );
}

type MeetingProps = Props & { canEdit: boolean };

function useMeeting({ sprintCode, reload }: Props) {
  const { api } = useSession();
  const { workspace: { project } } = useWorkspace();
  const action = useAction();
  const save = (update: MeetingUpdate) => action.run(async () => {
    await api.saveMeeting(project.id, sprintCode, update);
    await reload();
  });
  return { ...action, save };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function Planning(props: MeetingProps) {
  const { revision, ...saved } = props.ceremonies.planning;
  const [notes, setNotes] = useState(saved);
  const { busy, error, save } = useMeeting(props);
  return (
    <Meeting title="Planning" {...{ busy, error, canEdit: props.canEdit }} isChanged={!same(notes, saved)} onSave={() => save({ meeting: "planning", revision, notes })}>
      <Note label="Sprint goal" hint="One sentence on what this sprint achieves." max={1000} value={notes.sprintGoal} readOnly={!props.canEdit} onChange={(sprintGoal) => setNotes({ ...notes, sprintGoal })} />
      <Checks items={notes.checklist} readOnly={!props.canEdit} onChange={(checklist) => setNotes({ ...notes, checklist })} />
    </Meeting>
  );
}

function Review(props: MeetingProps) {
  const { revision, ...saved } = props.ceremonies.review;
  const [notes, setNotes] = useState(saved);
  const { busy, error, save } = useMeeting(props);
  return (
    <Meeting title="Review" {...{ busy, error, canEdit: props.canEdit }} isChanged={!same(notes, saved)} onSave={() => save({ meeting: "review", revision, notes })}>
      <Note label="What was shown" value={notes.demoSummary} readOnly={!props.canEdit} onChange={(demoSummary) => setNotes({ ...notes, demoSummary })} />
      <Note label="Stakeholder feedback" value={notes.stakeholderFeedback} readOnly={!props.canEdit} onChange={(stakeholderFeedback) => setNotes({ ...notes, stakeholderFeedback })} />
      <Checks items={notes.checklist} readOnly={!props.canEdit} onChange={(checklist) => setNotes({ ...notes, checklist })} />
    </Meeting>
  );
}

function Retro(props: MeetingProps) {
  const { canEdit, sprintCode, reload } = props;
  const { revision, actionItems: savedActions, ...rest } = props.ceremonies.retro;
  const saved: RetroNotes = { ...rest, actionItems: savedActions.map(({ convertedWorkItemCode: _, ...action }) => action) };
  const [notes, setNotes] = useState(saved);
  const { api } = useSession();
  const { workspace: { project, members, me }, reload: reloadWorkspace } = useWorkspace();
  const { busy, error, run, save } = useMeeting(props);
  const [drafted, setDrafted] = useState(false);
  const isChanged = !same(notes, saved);
  const taskOf = new Map(savedActions.map((a) => [a.id, a.convertedWorkItemCode]));
  const setActions = (actionItems: RetroNotes["actionItems"]) => setNotes((n) => ({ ...n, actionItems }));
  const edit = (id: string, change: Partial<RetroNotes["actionItems"][number]>) => setActions(notes.actionItems.map((a) => (a.id === id ? { ...a, ...change } : a)));
  const newAction = (title: string) => ({ id: crypto.randomUUID(), title, ownerMemberId: null });
  const draft = () => run(async () => {
    const suggestion = await api.draftRetro(project.id, sprintCode);
    // Goes under what people wrote, never over it.
    const join = (mine: string, theirs: string) => [mine.trim(), theirs].filter(Boolean).join("\n");
    setNotes((n) => ({
      ...n, wentWell: join(n.wentWell, suggestion.wentWell), needsImprovement: join(n.needsImprovement, suggestion.needsImprovement),
      actionItems: [...n.actionItems, ...suggestion.actionItems.map(newAction)].slice(0, 50),
    }));
    setDrafted(true);
  });
  const convert = (id: string) => run(async () => {
    await api.convertAction(project.id, sprintCode, id);
    await Promise.all([reload(), reloadWorkspace()]);
  });
  return (
    <Meeting
      title="Retrospective" {...{ busy, error, canEdit, isChanged }} isIncomplete={notes.actionItems.some((a) => !a.title.trim())} onSave={() => save({ meeting: "retro", revision, notes })}
      extra={<Button busy={busy} icon={<Sparkles aria-hidden className="size-4" />} onClick={draft}>Draft with AI</Button>}
    >
      {drafted && isChanged && <Notice tone="info" title="AI added a draft below your notes">Check and edit it. Nothing is saved until you press Save.</Notice>}
      <Note label="What went well" value={notes.wentWell} readOnly={!canEdit} onChange={(wentWell) => setNotes((n) => ({ ...n, wentWell }))} />
      <Note label="What to improve" value={notes.needsImprovement} readOnly={!canEdit} onChange={(needsImprovement) => setNotes((n) => ({ ...n, needsImprovement }))} />
      <div>
        <h4 className="mb-2 font-semibold">Actions</h4>
        {notes.actionItems.length === 0 && <p className="text-ink-soft">No actions yet.</p>}
        <ul className="space-y-2.5">
          {notes.actionItems.map((a, i) => {
            const task = taskOf.get(a.id);
            const owner = members.find((m) => m.id === a.ownerMemberId);
            return (
              <li key={a.id} className="flex flex-wrap items-center gap-2">
                {canEdit ? (
                  <>
                    <input aria-label={`Action ${i + 1}`} placeholder="What will change?" maxLength={500} value={a.title} disabled={busy} onChange={(e) => edit(a.id, { title: e.target.value })} className="control min-w-56 flex-1" />
                    <select aria-label={`Owner of action ${i + 1}`} value={a.ownerMemberId ?? ""} disabled={busy} onChange={(e) => edit(a.id, { ownerMemberId: e.target.value || null })} className="control w-44!">
                      <option value="">No owner</option>
                      {members.filter((m) => m.status !== "blocked" || m.id === a.ownerMemberId).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                  </>
                ) : <span className="min-w-0 flex-1 break-words">{a.title}{owner && <span className="text-ink-soft"> ({owner.name})</span>}</span>}
                {task ? <span className="text-[13.5px]">Task <EntityLink type="issue" id={task} /></span>
                : canEdit && canMutateTicket(me, "task", "create") && taskOf.has(a.id) && <Button disabled={busy || isChanged} title={isChanged ? "Save the notes first" : undefined} onClick={() => convert(a.id)}>Make a task</Button>}
                {canEdit && <Remove label={`Remove action ${i + 1}`} disabled={busy} onClick={() => setActions(notes.actionItems.filter((x) => x.id !== a.id))} />}
              </li>
            );
          })}
        </ul>
        {canEdit && (
          <div className="mt-2.5 flex flex-wrap items-center gap-3">
            <Button disabled={busy || notes.actionItems.length >= 50} onClick={() => setActions([...notes.actionItems, newAction("")])}>Add action</Button>
            <span className="text-[13.5px] text-ink-soft">Save an action to turn it into a task. The task starts in {project.workflow.columns[0]!.name}, outside any sprint.</span>
          </div>
        )}
      </div>
      <Checks items={notes.checklist} readOnly={!canEdit} onChange={(checklist) => setNotes((n) => ({ ...n, checklist }))} />
    </Meeting>
  );
}

function Meeting({ title, busy, error, canEdit, isChanged, isIncomplete = false, onSave, extra, children }: {
  title: string; busy: boolean; error: string | null; canEdit: boolean; isChanged: boolean; isIncomplete?: boolean; onSave: () => void; extra?: ReactNode; children: ReactNode;
}) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSave();
  };
  return (
    <section aria-label={title} className="border-t border-line pt-5">
      <div className="mb-4 flex min-h-9 flex-wrap items-center justify-between gap-3"><h3 className="text-lg">{title}</h3>{canEdit && extra}</div>
      <form onSubmit={submit} className="max-w-3xl space-y-5">
        {error && <Notice tone="signal" title="That did not work">{error}</Notice>}
        {children}
        {canEdit && (
          <div className="flex items-center gap-3">
            <Button type="submit" variant="primary" busy={busy} disabled={!isChanged || isIncomplete}>Save {title.toLowerCase()}</Button>
            <span role="status" className="text-[13.5px] text-ink-soft">{isIncomplete ? "Fill in or remove the empty action." : isChanged ? "Not saved yet." : ""}</span>
          </div>
        )}
      </form>
    </section>
  );
}

function Note({ label, hint, value, max = 20000, readOnly, onChange }: {
  label: string; hint?: string; value: string; max?: number; readOnly: boolean; onChange: (value: string) => void;
}) {
  if (readOnly) return <div><h4 className="mb-1 font-semibold">{label}</h4><p className="break-words whitespace-pre-wrap">{value ? <LinkedText text={value} /> : <span className="text-ink-soft">Nothing written yet.</span>}</p></div>;
  return <Field label={label} {...(hint && { hint })}><textarea maxLength={max} value={value} onChange={(e) => onChange(e.target.value)} className="control field-sizing-content min-h-20" /></Field>;
}

function Checks({ items, readOnly, onChange }: { items: MeetingCheck[]; readOnly: boolean; onChange: (items: MeetingCheck[]) => void }) {
  const [label, setLabel] = useState("");
  const add = () => {
    if (!label.trim() || items.length >= 50) return;
    onChange([...items, { id: crypto.randomUUID(), label: label.trim(), completed: false }]);
    setLabel("");
  };
  return (
    <div>
      <h4 className="mb-2 font-semibold">Checklist</h4>
      <ul className="space-y-1.5">
        {items.map((item) => (
          <li key={item.id} className="flex items-start gap-2">
            <label className="flex min-w-0 flex-1 items-start gap-2.5">
              <input type="checkbox" className="mt-1 size-4 shrink-0 accent-rail" checked={item.completed} disabled={readOnly} onChange={(e) => onChange(items.map((i) => (i.id === item.id ? { ...i, completed: e.target.checked } : i)))} />
              <span className="min-w-0 break-words">{item.label}</span>
            </label>
            {!readOnly && <Remove label={`Remove ${item.label}`} onClick={() => onChange(items.filter((i) => i.id !== item.id))} />}
          </li>
        ))}
      </ul>
      {!readOnly && (
        <div className="mt-2.5 flex gap-2">
          <input
            aria-label="New checklist item" placeholder="Add an item" maxLength={300} value={label} className="control flex-1" onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
          />
          <Button disabled={!label.trim()} onClick={add}>Add</Button>
        </div>
      )}
    </div>
  );
}

const Remove = ({ label, disabled = false, onClick }: { label: string; disabled?: boolean; onClick: () => void }) => (
  <button type="button" aria-label={label} disabled={disabled} onClick={onClick} className="grid size-7 shrink-0 place-items-center rounded-lg text-ink-soft hover:bg-hover hover:text-ink"><Trash2 aria-hidden className="size-3.5" /></button>
);
