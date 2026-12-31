"use client";
import { canMutateTicket, canSignOff, type ChecklistChange, type Workspace } from "@hybrid-pm/shared";
import { Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Button, Notice, SectionTitle } from "@/components/ui";
import { longDate } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";

/** Role names are in the settings, which only Project Admins may read. */
const roleName = (key: string, { members }: Workspace) => members.find((m) => m.roleKey === key)?.roleName ?? key.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());

/** A card's Definition of Done. People tick what their role lets them. */
export function Checklist({ card }: { card: Workspace["workItems"][number] }) {
  const { api } = useSession();
  const { workspace, reload } = useWorkspace();
  const { me, project } = workspace;
  const { busy, error, run } = useAction();
  const [label, setLabel] = useState("");
  const [required, setRequired] = useState(true);
  const canVerify = canMutateTicket(me, card.type, "verify_dod");
  const canEdit = canMutateTicket(me, card.type, "edit");
  const needed = card.checklist.filter((i) => i.required);
  const change = (body: ChecklistChange, after?: () => void) => run(async () => {
    await api.changeChecklist(project.id, card.id, body);
    await reload();
    after?.();
  });
  const add = (event: FormEvent) => {
    event.preventDefault();
    void change({ action: "add", label: label.trim(), required, requiredSignOffRole: null }, () => setLabel(""));
  };
  return (
    <section>
      <SectionTitle>Definition of Done</SectionTitle>
      {needed.length > 0 && <p className="mb-2 text-ink-soft">{needed.filter((i) => i.completed).length} of {needed.length} required items done</p>}
      {error && <div className="mb-3"><Notice tone="signal" title="The checklist was not changed">{error}</Notice></div>}
      {card.checklist.length === 0 && <p>This card has no checklist.</p>}
      <ul className="space-y-2">
        {card.checklist.map((item) => {
          const notes = [
            !item.required && "Optional",
            item.requiredSignOffRole && !item.completed && `Needs sign-off by a ${roleName(item.requiredSignOffRole, workspace)}`,
            item.completed && `Ticked${item.completedBy ? ` by ${item.completedBy}` : ""}${item.completedAt ? ` on ${longDate(item.completedAt.slice(0, 10))}` : ""}`,
          ].filter(Boolean);
          return (
            <li key={item.id} className="flex items-start gap-2">
              <label className="flex min-w-0 flex-1 items-start gap-2.5">
                <input
                  type="checkbox" className="mt-1 size-4 shrink-0 accent-rail" checked={item.completed} disabled={busy || !canVerify || !canSignOff(me, item)}
                  onChange={(e) => change({ action: "tick", itemId: item.id, completed: e.target.checked })}
                />
                <span className="min-w-0 break-words">{item.label}{notes.length > 0 && <span className="block text-[13.5px] text-ink-soft">{notes.join(". ")}</span>}</span>
              </label>
              {canEdit && item.source === "card_custom" && (
                <button type="button" disabled={busy} aria-label={`Remove ${item.label}`} onClick={() => change({ action: "remove", itemId: item.id })} className="grid size-7 shrink-0 place-items-center rounded-lg text-ink-soft hover:bg-hover hover:text-ink"><Trash2 aria-hidden className="size-3.5" /></button>
              )}
            </li>
          );
        })}
      </ul>
      {!canVerify && card.checklist.length > 0 && <p className="mt-2 text-[13.5px] text-ink-soft">Your role cannot tick this checklist. A Project Admin can allow it in Settings.</p>}
      {canEdit && (
        <form onSubmit={add} className="mt-3 flex flex-wrap items-center gap-2">
          <input aria-label="New item for this card" placeholder="Add an item for this card only" maxLength={300} value={label} disabled={busy} onChange={(e) => setLabel(e.target.value)} className="control min-w-48 flex-1" />
          <label className="flex items-center gap-1.5"><input type="checkbox" className="size-4 accent-rail" checked={required} disabled={busy} onChange={(e) => setRequired(e.target.checked)} />Required</label>
          <Button type="submit" busy={busy} disabled={!label.trim()}>Add</Button>
        </form>
      )}
    </section>
  );
}
