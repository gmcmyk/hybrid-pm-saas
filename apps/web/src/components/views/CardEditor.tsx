"use client";
import { canMutateTicket, fieldsOf, type Workspace, type WorkItemType } from "@hybrid-pm/shared";
import { Pencil } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { Button, Dialog, Field, Notice } from "@/components/ui";
import { type CardForm, changedCardFields, changedFields, toForm } from "@/lib/changes";
import { ITEM_TYPES, longDate } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";
import { CardFieldInput } from "./CardFields";
import { canMoveCard, StatusOptions } from "./StatusSelect";

type Card = Workspace["workItems"][number];

/** Opens the editor of one card, for people whose role may edit cards. */
export function EditCardButton({ card, label }: { card: Card; label?: string }) {
  const { workspace: { me } } = useWorkspace();
  const [editing, setEditing] = useState(false);
  if (!canMutateTicket(me, card.type, "edit")) return null;
  return (
    <>
      {label ? <Button icon={<Pencil aria-hidden className="size-4" />} onClick={() => setEditing(true)}>{label}</Button> : (
        <button type="button" onClick={() => setEditing(true)} aria-label={`Edit ${card.code}`} title={`Edit ${card.code}`} className="grid size-7 shrink-0 place-items-center rounded-lg text-ink-soft hover:bg-hover hover:text-ink">
          <Pencil aria-hidden className="size-3.5" />
        </button>
      )}
      {editing && <CardEditor card={card} onClose={() => setEditing(false)} />}
    </>
  );
}

function CardEditor({ card, onClose }: { card: Card; onClose: () => void }) {
  const { api } = useSession();
  const { workspace, reload } = useWorkspace();
  const { project, me, members, sprints, releaseTrains, tasks, workItems } = workspace;
  const { busy, error, run } = useAction();
  const formId = useId();
  // What the card was when the editor opened, so a refresh does not count as an edit.
  const [before] = useState(() => toForm(card));
  const [form, setForm] = useState(before);
  const [fieldsBefore] = useState(() => Object.fromEntries(Object.entries(card.fields).map(([key, value]) => [key, String(value)])));
  const [fieldForm, setFieldForm] = useState<Record<string, string>>(fieldsBefore);
  const extra = fieldsOf(project.workflow, form.type);
  const fields = changedCardFields(extra, fieldsBefore, fieldForm);
  const changes = { ...changedFields(before, form), ...(Object.keys(fields).length > 0 && { fields }) };
  const isChanged = Object.keys(changes).length > 0;
  const bind = (key: keyof CardForm) => ({
    value: form[key], disabled: busy, className: "control",
    onChange: (e: { target: { value: string } }) => setForm((old) => ({ ...old, [key]: e.target.value })),
  });
  const named = (rows: { code: string; name: string }[]) => rows.map((r) => <option key={r.code} value={r.code}>{r.code} {r.name}</option>);
  const save = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api.applyChanges(project.id, [{ action: "update_card", code: card.code, changes }]);
      await reload();
      onClose();
    });
  };
  const pair = (children: ReactNode) => <div className="grid gap-4 sm:grid-cols-2">{children}</div>;
  return (
    <Dialog
      side title={`Edit ${card.code}`} onClose={onClose}
      footer={<><Button type="submit" form={formId} variant="primary" busy={busy} disabled={!isChanged || !form.title.trim()}>Save</Button><Button disabled={busy} onClick={onClose}>Cancel</Button></>}
    >
      <form id={formId} onSubmit={save} className="space-y-4 text-left whitespace-normal">
        {error && <Notice tone="signal" title="The card was not saved">{error}</Notice>}
        <Field label="Title"><input required maxLength={500} {...bind("title")} /></Field>
        <Field label="Description" hint="List acceptance criteria under a line that says “Acceptance criteria:”.">
          <textarea maxLength={20000} {...bind("description")} className="control field-sizing-content min-h-32" />
        </Field>
        {pair(<>
          <Field label="Type"><select {...bind("type")}>{Object.entries(ITEM_TYPES).map(([key, name]) => <option key={key} value={key} disabled={key !== card.type && !canMutateTicket(me, key as WorkItemType, "create")}>{name}</option>)}</select></Field>
          <Field label="Column"><select {...bind("status")} disabled={busy || !canMoveCard(workspace, card.type)}><StatusOptions type={card.type} current={before.status} /></select></Field>
          <Field label="Assigned to">
            <select {...bind("assignee")}>
              <option value="">Nobody</option>
              {members.filter((m) => m.status !== "blocked" || m.id === before.assignee).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </Field>
          <Field label="Story points"><input type="number" min={0} step="any" {...bind("storyPoints")} /></Field>
          <Field label="Sprint"><select {...bind("sprint")}><option value="">None</option>{named(sprints)}</select></Field>
          <Field label="Release train"><select {...bind("releaseTrain")}><option value="">None</option>{named(releaseTrains)}</select></Field>
          <Field label="Business value"><input type="number" min={0} step="any" {...bind("businessValue")} /></Field>
          {tasks.length > 0 && <Field label="Waterfall task"><select {...bind("waterfallTask")}><option value="">None</option>{named(tasks)}</select></Field>}
        </>)}
        {extra.length > 0 && (
          <fieldset className="border-t border-line pt-4">
            <legend className="sr-only">Details of this {ITEM_TYPES[form.type].toLowerCase()}</legend>
            {pair(extra.map((f) => <CardFieldInput key={f.key} field={f} value={fieldForm[f.key] ?? ""} disabled={busy} onChange={(value) => setFieldForm((old) => ({ ...old, [f.key]: value }))} />))}
          </fieldset>
        )}
        <Field label="Part of">
          <select {...bind("parent")}>
            <option value="">Nothing larger</option>
            {named(workItems.filter((w) => w.code !== card.code && (w.type !== "subtask" || w.code === before.parent)).map((w) => ({ code: w.code, name: w.title })))}
          </select>
        </Field>
        <p className="text-sm text-ink-soft">{card.derivedDueDate ? `Due ${longDate(card.derivedDueDate)}. ` : ""}Dates follow from the sprint{tasks.length > 0 && " or the waterfall task"}, so they are not edited here.</p>
      </form>
    </Dialog>
  );
}
