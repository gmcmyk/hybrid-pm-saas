"use client";
import { DEFAULT_TICKET_PERMISSIONS, type ProjectSettings, type RoleTicketPermissions, type TicketAction, type WorkItemType } from "@hybrid-pm/shared";
import { useState } from "react";
import { Button, Notice, TypeMark } from "@/components/ui";
import { ITEM_TYPES, TICKET_ACTIONS } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";

const TYPES = Object.keys(ITEM_TYPES) as WorkItemType[];
const ACTIONS = Object.entries(TICKET_ACTIONS) as [TicketAction, string][];
/** The same rights always read the same, in whatever order they were ticked. */
const signature = (grid: RoleTicketPermissions) => TYPES.map((t) => [...(grid[t] ?? [])].sort().join()).join("|");

/** What each role may do with each type of card. Project Admins are left out, because they may do everything. */
export function TicketPermissions({ settings, onSaved }: { settings: ProjectSettings; onSaved: (message: string) => Promise<void> }) {
  const { api } = useSession();
  const { workspace: { project } } = useWorkspace();
  const { busy, error, run } = useAction();
  const roles = settings.roles.filter((r) => !r.isProjectAdmin);
  const [draft, setDraft] = useState(() => new Map(roles.map((r) => [r.id, r.ticketPermissions])));
  const [isReset, setIsReset] = useState(false);
  const changed = roles.filter((r) => signature(draft.get(r.id) ?? {}) !== signature(r.ticketPermissions));
  const toggle = (roleId: string, type: WorkItemType, action: TicketAction) => {
    const grid = draft.get(roleId) ?? {};
    const now = grid[type] ?? [];
    setDraft(new Map(draft).set(roleId, { ...grid, [type]: now.includes(action) ? now.filter((a) => a !== action) : [...now, action] }));
  };
  const reset = () => {
    setDraft(new Map(roles.map((r) => [r.id, DEFAULT_TICKET_PERMISSIONS[r.key] ?? draft.get(r.id) ?? {}])));
    setIsReset(true);
  };
  return (
    <section>
      <h2 className="text-lg">What each role can do with cards</h2>
      <p className="mt-1 mb-4 max-w-[75ch] text-ink-soft">
        Close means moving a card to {settings.workflow.columns.at(-1)?.name ?? "the last column"}. Move covers every other column. Verify means ticking the card&apos;s Definition of Done. The same rules apply in the app, to AI and to Claude Code. Project Admins can always do everything.
      </p>
      {error && <div className="mb-4"><Notice tone="signal" title="The permissions were not saved">{error}</Notice></div>}
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Card permissions by role">
        <table className="table-plain">
          <thead><tr><th scope="col" className="sticky left-0 bg-sheet">Card type</th>{roles.map((r) => <th key={r.id} scope="col" className="min-w-28 align-bottom whitespace-normal!">{r.name}</th>)}</tr></thead>
          <tbody>
            {TYPES.map((type) => (
              <tr key={type}>
                <th scope="row" className="sticky left-0 border-b! border-line! bg-sheet align-top"><TypeMark type={type} /></th>
                {roles.map((r) => (
                  <td key={r.id}>
                    {ACTIONS.map(([action, label]) => (
                      <label key={action} className="flex items-center gap-2 py-0.5 text-[13.5px]">
                        <input
                          type="checkbox" className="size-4 accent-rail" aria-label={`${r.name}: ${label} ${ITEM_TYPES[type]}`} disabled={busy}
                          checked={draft.get(r.id)?.[type]?.includes(action) ?? false} onChange={() => toggle(r.id, type, action)}
                        />
                        {label}
                      </label>
                    ))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button
          variant="primary" busy={busy} disabled={changed.length === 0}
          onClick={() => run(async () => {
            await api.saveTicketPermissions(project.id, changed.map((r) => ({ projectRoleId: r.id, ticketPermissions: draft.get(r.id) ?? {} })));
            await onSaved("Saved the card permissions");
          })}
        >
          Save permissions
        </Button>
        <Button disabled={busy} onClick={reset}>Reset to best-practice defaults</Button>
        {isReset && changed.length > 0 && <p role="status" className="text-ink-soft">The defaults are filled in. Save to use them.</p>}
      </div>
    </section>
  );
}
