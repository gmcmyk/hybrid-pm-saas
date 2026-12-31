"use client";
import { BUILT_IN_FIELDS, type CardField, type CustomFieldsByType, newFieldKey, type ProjectSettings, type WorkItemType } from "@hybrid-pm/shared";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { Button, Notice } from "@/components/ui";
import { FIELD_TYPES, ITEM_TYPES } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";

const TYPES = Object.entries(ITEM_TYPES) as [WorkItemType, string][];
/** A field without a key is new. Options stay as typed until they are saved. */
type Draft = Omit<CardField, "options"> & { options: string };
const toDraft = (saved: CustomFieldsByType) =>
  Object.fromEntries(TYPES.map(([type]) => [type, (saved[type] ?? []).map((f): Draft => ({ ...f, options: f.options.join(", ") }))])) as Record<WorkItemType, Draft[]>;
const optionsOf = (text: string) => text.split(",").map((o) => o.trim()).filter(Boolean);

function toFields(type: WorkItemType, drafts: Draft[]): CardField[] {
  const taken = [...(BUILT_IN_FIELDS[type] ?? []), ...drafts].map((f) => f.key);
  return drafts.map((d) => {
    const key = d.key || newFieldKey(d.label, taken);
    taken.push(key);
    return { ...d, key, label: d.label.trim(), options: d.type === "select" ? optionsOf(d.options) : [] };
  });
}

/** The fields a Project Admin adds to each type of card, next to the ones every project has. */
export function FieldSettings({ settings, onSaved }: { settings: ProjectSettings; onSaved: (message: string) => Promise<void> }) {
  const { api } = useSession();
  const { workspace: { project } } = useWorkspace();
  const { busy, error, run } = useAction();
  const [saved] = useState(() => toDraft(settings.workflow.customFieldsByType ?? {}));
  const [draft, setDraft] = useState(saved);
  const [type, setType] = useState<WorkItemType>("user_story");
  const fields = draft[type];
  const builtIn = BUILT_IN_FIELDS[type] ?? [];
  const setFields = (next: Draft[]) => setDraft({ ...draft, [type]: next });
  const edit = (index: number, change: Partial<Draft>) => setFields(fields.map((f, i) => (i === index ? { ...f, ...change } : f)));
  const incomplete = TYPES.filter(([t]) => draft[t].some((f) => !f.label.trim() || (f.type === "select" && optionsOf(f.options).length === 0))).map(([, name]) => name);
  const isChanged = JSON.stringify(draft) !== JSON.stringify(saved);
  return (
    <section>
      <h2 className="text-lg">Card fields</h2>
      <p className="mt-1 mb-4 max-w-[75ch] text-ink-soft">Add your own fields to a type of card. Finishing a card with an empty required field gives a warning, but never stops anyone. Dates here are for information only, and do not change the schedule.</p>
      {error && <div className="mb-4"><Notice tone="signal" title="The card fields were not saved">{error}</Notice></div>}
      <div role="group" aria-label="Card type" className="mb-4 flex flex-wrap gap-1">
        {TYPES.map(([key, name]) => (
          <button key={key} type="button" aria-pressed={type === key} onClick={() => setType(key)} className="h-[34px] rounded-lg px-3 text-[13.5px] text-ink-soft hover:bg-hover aria-pressed:bg-hover aria-pressed:font-medium aria-pressed:text-ink">{name}</button>
        ))}
      </div>
      {builtIn.length > 0 && <p className="mb-4"><b>Always there:</b> {builtIn.map((f) => f.label).join(", ")}</p>}
      {fields.length === 0 && <p className="mb-3">{ITEM_TYPES[type]} cards have no fields of your own yet.</p>}
      <ul className="space-y-4">
        {fields.map((f, i) => (
          <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <input aria-label={`Name of field ${i + 1}`} placeholder="Field name" maxLength={100} value={f.label} disabled={busy} onChange={(e) => edit(i, { label: e.target.value })} className="control min-w-48 flex-1" />
            <select aria-label={`Kind of field ${i + 1}`} title={f.key ? "The kind of a saved field cannot be changed" : undefined} value={f.type} disabled={busy || f.key !== ""} onChange={(e) => edit(i, { type: e.target.value as CardField["type"] })} className="control w-36!">
              {Object.entries(FIELD_TYPES).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
            </select>
            <label className="flex items-center gap-1.5"><input type="checkbox" className="size-4 accent-rail" checked={f.required} disabled={busy} onChange={(e) => edit(i, { required: e.target.checked })} />Required</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" className="size-4 accent-rail" checked={f.showOnBoard} disabled={busy} onChange={(e) => edit(i, { showOnBoard: e.target.checked })} />Show on board</label>
            <button type="button" disabled={busy} aria-label={`Remove field ${i + 1}`} onClick={() => setFields(fields.filter((_, x) => x !== i))} className="grid size-8 place-items-center rounded-lg text-ink-soft hover:bg-hover hover:text-ink"><Trash2 aria-hidden className="size-4" /></button>
            {f.type === "select" && <input aria-label={`Options of field ${i + 1}`} placeholder="Options, separated by commas" value={f.options} disabled={busy} onChange={(e) => edit(i, { options: e.target.value })} className="control basis-full" />}
          </li>
        ))}
      </ul>
      <div className="mt-3"><Button disabled={busy || fields.length >= 30} onClick={() => setFields([...fields, { key: "", label: "", type: "text", options: "", required: false, showOnBoard: false }])}>Add field</Button></div>
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Button
          variant="primary" busy={busy} disabled={!isChanged || incomplete.length > 0}
          onClick={() => run(async () => {
            await api.saveCustomFields(project.id, Object.fromEntries(TYPES.map(([t]) => [t, toFields(t, draft[t])]).filter(([, list]) => list!.length > 0)));
            await onSaved("Saved the card fields");
          })}
        >
          Save card fields
        </Button>
        {incomplete.length > 0 && <p role="status" className="text-ink-soft">Every field needs a name, and every list needs options: {incomplete.join(", ")}.</p>}
      </div>
      <p className="mt-3 max-w-[75ch] text-[13.5px] text-ink-soft">Removing a field hides its values. They come back if you add a field with the same name and kind.</p>
    </section>
  );
}
