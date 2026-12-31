"use client";
import { canMutateTicket, moveAction, type Workspace, type WorkItemType } from "@hybrid-pm/shared";
import { useWorkspace } from "@/lib/workspace";

/** Whether the role can move this type of card anywhere at all. */
export const canMoveCard = ({ me }: Workspace, type: WorkItemType) => canMutateTicket(me, type, "change_status") || canMutateTicket(me, type, "close");

/** The board's columns. Those the role cannot move this type of card to are disabled. */
export function StatusOptions({ type, current }: { type: WorkItemType; current: string }) {
  const { workspace: { me, project: { workflow: { columns } } } } = useWorkspace();
  return columns.map((c) => (
    <option key={c.key} value={c.key} disabled={c.key !== current && !canMutateTicket(me, type, moveAction(c.key, columns))}>{c.name}</option>
  ));
}
