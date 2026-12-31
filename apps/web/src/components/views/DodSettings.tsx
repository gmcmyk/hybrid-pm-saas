"use client";
import { DEFAULT_DOD_POLICY, type DodRule, dodPolicyOf, limitSignOffsTo, type ProjectDodPolicy, type ProjectSettings, type WorkItemType } from "@hybrid-pm/shared";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { Button, Notice } from "@/components/ui";
import { ITEM_TYPES } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";

const TYPES = Object.entries(ITEM_TYPES) as [WorkItemType, string][];
const MODES: [ProjectDodPolicy["enforcementMode"], string, string][] = [
  ["warning_only", "Warning only", "Cards can always move. People see what is still open."],
  ["strict", "Strict", "A card cannot be finished until its required items are ticked. Project Admins can still move it, but Claude Code cannot."],
  ["disabled", "Off", "Checklists stay on the cards, but nothing is checked."],
];

/** The project's standard checklists, and what happens when a card moves without meeting them. */
export function DodSettings({ settings, onSaved }: { settings: ProjectSettings; onSaved: (message: string) => Promise<void> }) {
  const { api } = useSession();
  const { workspace: { project } } = useWorkspace();
  const { busy, error, run } = useAction();
  const saved = dodPolicyOf(settings.workflow);
  const [draft, setDraft] = useState(saved);
  const [type, setType] = useState<WorkItemType>("user_story");
  const rules = draft.baselineRulesByType[type] ?? [];
  const setRules = (next: DodRule[]) => setDraft({ ...draft, baselineRulesByType: { ...draft.baselineRulesByType, [type]: next } });
  const edit = (id: string, change: Partial<DodRule>) => setRules(rules.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const incomplete = TYPES.filter(([t]) => draft.baselineRulesByType[t]?.some((r) => !r.label.trim())).map(([, name]) => name);
  const isChanged = JSON.stringify(draft) !== JSON.stringify(saved);
  return (
    <section>
      <h2 className="text-lg">Definition of Done</h2>
      <p className="mt-1 mb-4 max-w-[75ch] text-ink-soft">Every card gets the standard checklist of its type. A change here reaches all cards at once, and the ticks people have made stay.</p>
      {error && <div className="mb-4"><Notice tone="signal" title="The Definition of Done was not saved">{error}</Notice></div>}
      <fieldset disabled={busy} className="mb-6 space-y-2">
        <legend className="mb-2 font-semibold">When a card moves with open items</legend>
        {MODES.map(([mode, name, about]) => (
          <label key={mode} className="flex items-start gap-2.5">
            <input type="radio" name="dod-mode" className="mt-1 size-4 shrink-0 accent-rail" checked={draft.enforcementMode === mode} onChange={() => setDraft({ ...draft, enforcementMode: mode })} />
            <span>{name}<span className="block text-[13.5px] text-ink-soft">{about}</span></span>
          </label>
        ))}
      </fieldset>
      <h3 className="mb-2 font-semibold">Standard checklists</h3>
      <div role="group" aria-label="Card type" className="mb-3 flex flex-wrap gap-1">
        {TYPES.map(([key, name]) => (
          <button key={key} type="button" aria-pressed={type === key} onClick={() => setType(key)} className="h-[34px] rounded-lg px-3 text-[13.5px] text-ink-soft hover:bg-hover aria-pressed:bg-hover aria-pressed:font-medium aria-pressed:text-ink">{name}</button>
        ))}
      </div>
      {rules.length === 0 && <p className="mb-3">{ITEM_TYPES[type]} cards have no standard checklist.</p>}
      <ul className="space-y-3">
        {rules.map((r, i) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <input aria-label={`Item ${i + 1}`} maxLength={300} value={r.label} disabled={busy} onChange={(e) => edit(r.id, { label: e.target.value })} className="control min-w-64 flex-1" />
            <label className="flex items-center gap-1.5"><input type="checkbox" className="size-4 accent-rail" checked={r.required} disabled={busy} onChange={(e) => edit(r.id, { required: e.target.checked })} />Required</label>
            <select aria-label={`Who ticks item ${i + 1}`} value={r.requiredSignOffRole ?? ""} disabled={busy} onChange={(e) => edit(r.id, { requiredSignOffRole: e.target.value || null })} className="control w-56!">
              <option value="">Anyone who can verify</option>
              {settings.roles.map((role) => <option key={role.key} value={role.key}>Sign-off: {role.name}</option>)}
            </select>
            <button type="button" disabled={busy} aria-label={`Remove item ${i + 1}`} onClick={() => setRules(rules.filter((x) => x.id !== r.id))} className="grid size-8 place-items-center rounded-lg text-ink-soft hover:bg-hover hover:text-ink"><Trash2 aria-hidden className="size-4" /></button>
          </li>
        ))}
      </ul>
      <div className="mt-3"><Button disabled={busy || rules.length >= 50} onClick={() => setRules([...rules, { id: crypto.randomUUID(), label: "", required: true, requiredSignOffRole: null }])}>Add item</Button></div>
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Button
          variant="primary" busy={busy} disabled={!isChanged || incomplete.length > 0}
          onClick={() => run(async () => {
            await api.saveDodPolicy(project.id, draft);
            await onSaved("Saved the Definition of Done");
          })}
        >
          Save Definition of Done
        </Button>
        <Button disabled={busy} onClick={() => setDraft({ ...limitSignOffsTo(DEFAULT_DOD_POLICY, settings.roles.map((r) => r.key)), enforcementMode: draft.enforcementMode })}>Reset the checklists to the defaults</Button>
        {incomplete.length > 0 && <p role="status" className="text-ink-soft">Fill in or remove the empty items: {incomplete.join(", ")}.</p>}
      </div>
    </section>
  );
}
