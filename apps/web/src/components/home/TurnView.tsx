"use client";
import type { ProjectChange } from "@hybrid-pm/shared";
import { useState } from "react";
import { Button, Notice } from "@/components/ui";
import { LinkedText } from "@/components/ui/EntityLink";
import { describeChange } from "@/lib/changes";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import type { Artifact, Turn } from "@/lib/thread";
import { useWorkspace } from "@/lib/workspace";
import { ARTIFACTS } from "./ArtifactPanel";

const NO_CODES: readonly string[] = [];

/** One message, with whatever it opens or proposes. */
export function TurnView({ turn, draftCodes = NO_CODES, onShow, onDecide }: {
  turn: Turn; draftCodes?: readonly string[];
  /** Left out where there is no room for a view beside the conversation. */
  onShow?: (artifact: Artifact) => void;
  onDecide: (decision: "approved" | "discarded") => void;
}) {
  if (turn.role === "user") {
    return <div className="flex justify-end"><p className="max-w-[85%] rounded-2xl bg-rail-pale px-4 py-2.5 whitespace-pre-wrap"><span className="sr-only">You: </span>{turn.text}</p></div>;
  }
  if (turn.failed) return <Notice tone="signal" title="That did not work"><LinkedText text={turn.text} /></Notice>;
  const { artifact } = turn;
  return (
    <div>
      <p className="whitespace-pre-wrap"><span className="sr-only">Hybrid PM: </span><LinkedText text={turn.text} draftCodes={draftCodes} /></p>
      {turn.changes && <Proposal changes={turn.changes} decision={turn.decision} onDecide={onDecide} />}
      {artifact && onShow && (
        <button type="button" onClick={() => onShow(artifact)} className="mt-2 min-h-[34px] rounded-full border border-line px-3 text-[13.5px] hover:bg-hover">Show {ARTIFACTS[artifact.kind].title}</button>
      )}
    </div>
  );
}

/** What the assistant wants to change. Nothing happens until someone approves it. */
function Proposal({ changes, decision, onDecide }: {
  changes: ProjectChange[]; decision: Turn["decision"]; onDecide: (decision: "approved" | "discarded") => void;
}) {
  const { api } = useSession();
  const { workspace, reload } = useWorkspace();
  const { busy, error, run } = useAction();
  // Kept as proposed: afterwards, "from" would show the new value.
  const [summaries] = useState(() => changes.map((c) => describeChange(c, workspace)));
  const count = `${changes.length} ${changes.length === 1 ? "change" : "changes"}`;
  return (
    <section aria-label="Proposed changes" className="mt-3 rounded-xl border border-rail p-3 text-[14px]">
      <h3 className="font-semibold">{decision === "approved" ? `${count} made` : decision === "discarded" ? `${count} discarded` : `${count} to approve`}</h3>
      {decision !== "approved" && (
        <ul className="mt-1.5 max-h-72 space-y-2.5 overflow-y-auto">
          {summaries.map(({ title, details }, i) => (
            <li key={i}>
              <p className="font-medium"><LinkedText text={title} /></p>
              {details.map((d) => (
                <p key={d.label} className="break-words whitespace-pre-wrap text-ink-soft">{d.label}: {d.from !== undefined && <><s>{d.from}</s> </>}<span className="text-ink">{d.to}</span></p>
              ))}
            </li>
          ))}
        </ul>
      )}
      {error && <div className="mt-2"><Notice tone="signal" title="Nothing was changed">{error}</Notice></div>}
      {!decision && (
        <div className="mt-3 flex gap-2">
          <Button
            variant="primary" busy={busy}
            onClick={() => run(async () => {
              await api.applyChanges(workspace.project.id, changes);
              onDecide("approved");
              await reload();
            })}
          >
            Approve
          </Button>
          <Button disabled={busy} onClick={() => onDecide("discarded")}>Discard</Button>
        </div>
      )}
    </section>
  );
}
