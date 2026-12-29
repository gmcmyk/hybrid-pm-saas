"use client";
import type { AgentMessage, CoachResponse, DraftWorkbook, ImportResult } from "@hybrid-pm/shared";
import { Circle, CircleCheck, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Notice } from "@/components/ui";
import { readableDates } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";
import { ImportSummary } from "./ImportSummary";

type CoachState = Omit<CoachResponse, "assistantMessage">;
interface Conversation {
  messages: AgentMessage[];
  state: CoachState | null;
}

const CHECKLIST: [keyof CoachState["completenessChecklist"], string][] = [
  ["hasMilestones", "Milestones"], ["hasWaterfallTasks", "Waterfall tasks"], ["hasEpicsAndStories", "Epics and stories"],
  ["hasDependencies", "Dependencies"], ["readyToCommit", "Ready to commit"],
];
/** The columns worth previewing, in reading order. */
const PREVIEW: { key: keyof DraftWorkbook; title: string; columns: [string, string][] }[] = [
  { key: "milestones", title: "Milestones", columns: [["milestone_code", "Code"], ["name", "Name"], ["planned_date", "Date"], ["payment_amount", "Payment"]] },
  { key: "waterfall_tasks", title: "Waterfall tasks", columns: [["waterfall_task_code", "Code"], ["name", "Name"], ["planned_start", "Start"], ["planned_end", "End"], ["blocked_by_codes", "Blocked by"]] },
  { key: "release_trains", title: "Release trains", columns: [["release_train_code", "Code"], ["name", "Name"], ["milestone_code", "Milestone"]] },
  { key: "sprints", title: "Sprints", columns: [["sprint_code", "Code"], ["name", "Name"], ["start_date", "Start"], ["end_date", "End"]] },
  { key: "work_items", title: "Work items", columns: [["work_item_code", "Code"], ["type", "Type"], ["title", "Title"], ["sprint_code", "Sprint"], ["blocked_by_codes", "Blocked by"]] },
];
const display = (value: unknown) =>
  value === null || value === undefined || value === "" ? "" : Array.isArray(value) ? value.join(", ") : String(value).replaceAll("_", " ");

export function CoachWizard() {
  const { api, user } = useSession();
  const { workspace: { project }, reload } = useWorkspace();
  const storageKey = `hybrid-pm:coach:${user.id}:${project.id}`;
  const [conversation, setConversation] = useState<Conversation>({ messages: [], state: null });
  const [text, setText] = useState("");
  const [committed, setCommitted] = useState<ImportResult | null>(null);
  const ask = useAction();
  const commit = useAction();
  const log = useRef<HTMLDivElement>(null);

  // Kept for the browser session, so a reload does not lose the draft.
  useEffect(() => {
    const stored = sessionStorage.getItem(storageKey);
    if (stored) setConversation(JSON.parse(stored) as Conversation);
  }, [storageKey]);
  const update = (next: Conversation) => {
    setConversation(next);
    if (next.messages.length > 0) sessionStorage.setItem(storageKey, JSON.stringify(next));
    else sessionStorage.removeItem(storageKey);
  };
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [conversation.messages, ask.busy]);

  const { messages, state } = conversation;
  const send = () => {
    const content = text.trim();
    if (!content || ask.busy) return;
    setCommitted(null);
    void ask.run(async () => {
      const history: AgentMessage[] = [...messages, { role: "user", content }];
      const { assistantMessage, ...next } = await api.coachStep(project.id, history, state?.updatedDraftWorkbook ?? {});
      update({ messages: [...history, { role: "assistant", content: assistantMessage }], state: next });
      setText(""); // Kept until now, so a failed message can be sent again.
    });
  };
  const save = () => commit.run(async () => {
    if (!state) return;
    const result = await api.coachCommit(project.id, state.updatedDraftWorkbook);
    setCommitted(result);
    if (!result.ok) return;
    update({ messages: [], state: null });
    await reload();
  });

  return (
    <section className="bg-sheet p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-2xl">Plan with the coach</h2>
        {messages.length > 0 && <Button variant="quiet" disabled={ask.busy || commit.busy} onClick={() => update({ messages: [], state: null })}>Start over</Button>}
      </div>
      <p className="mt-1 max-w-[60ch]">Describe the project in your own words. The coach drafts the structure and the scheduling engine works out the dates.</p>

      <div ref={log} role="log" aria-label="Conversation" tabIndex={0} className="mt-4 max-h-[26rem] min-h-40 space-y-4 overflow-y-auto bg-paper p-4">
        {messages.length === 0 && !ask.busy && (
          <p className="text-ink-soft">Start with the goal, the date you begin, and any payments tied to a delivery. Write dates in full, such as 1 March 2027.</p>
        )}
        {messages.map((m, i) => (
          <div key={i} className={m.role === "user" ? "ml-10 bg-ink px-4 py-2.5 text-white" : "mr-10 bg-sheet px-4 py-2.5"}>
            <span className="sr-only">{m.role === "user" ? "You: " : "Coach: "}</span>
            <p className="whitespace-pre-wrap">{m.content}</p>
          </div>
        ))}
        {ask.busy && <p role="status" className="mr-10 bg-sheet px-4 py-2.5">The coach is updating the draft. This can take a minute.</p>}
      </div>
      {ask.error && <div className="mt-3"><Notice tone="signal" title="The coach did not answer">{ask.error}</Notice></div>}
      <form onSubmit={(e) => { e.preventDefault(); send(); }} className="mt-3 flex items-end gap-2">
        <textarea
          aria-label="Message to the coach" rows={2} maxLength={20000} value={text} disabled={ask.busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
          className="control"
        />
        <Button type="submit" variant="primary" busy={ask.busy} disabled={!text.trim()} icon={<Send aria-hidden className="size-4" />}>Send</Button>
      </form>

      <h3 className="mt-7 text-xl">Draft plan</h3>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5">
        {CHECKLIST.map(([key, label]) => {
          const done = state?.completenessChecklist[key] ?? false;
          return (
            <li key={key} className={`flex items-center gap-1.5 ${done ? "font-bold text-clear" : "text-ink-soft"}`}>
              {done ? <CircleCheck aria-hidden className="size-5" /> : <Circle aria-hidden className="size-5" />}
              {label}<span className="sr-only">{done ? ", done" : ", not yet"}</span>
            </li>
          );
        })}
      </ul>
      {state ? <Preview draft={state.updatedDraftWorkbook} /> : <p className="mt-3 text-ink-soft">The draft appears here as you talk.</p>}
      <div className="mt-4 space-y-3">
        {state && state.draftIssues.length > 0 && (
          <Notice tone="amber" title="Still open">
            <ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-5">
              {state.draftIssues.map((e, i) => <li key={i}>{e.rowNumber !== null && `${e.sheet} row ${e.rowNumber}, ${e.field}: `}{e.message}</li>)}
            </ul>
          </Notice>
        )}
        {state && state.scheduleWarnings.length > 0 && (
          <Notice tone="amber" title="The dates do not fit yet"><ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-5">{state.scheduleWarnings.map((w) => <li key={w.message}>{readableDates(w.message)}</li>)}</ul></Notice>
        )}
        {commit.error && <Notice tone="signal" title="The plan was not committed">{commit.error}</Notice>}
        {committed?.ok && <ImportSummary result={committed} />}
        {committed && !committed.ok && (
          <Notice tone="signal" title="The plan was not committed">
            {committed.reason === "dependency_cycle" ? committed.message : (
              <ul className="list-disc pl-5">{committed.errors.map((e, i) => <li key={i}>{e.sheet}{e.rowNumber !== null && ` row ${e.rowNumber}`}: {e.message}</li>)}</ul>
            )}
          </Notice>
        )}
        <Button variant="primary" busy={commit.busy} disabled={!state?.completenessChecklist.readyToCommit || ask.busy} onClick={save}>Commit project to workspace</Button>
      </div>
    </section>
  );
}

function Preview({ draft }: { draft: DraftWorkbook }) {
  return (
    <div className="mt-3 max-h-[28rem] space-y-5 overflow-auto">
      {PREVIEW.map(({ key, title, columns }) => {
        const rows = draft[key] ?? [];
        if (rows.length === 0) return null;
        return (
          <table key={key} className="table-plain">
            <caption className="pb-1 text-left font-extrabold">{title}</caption>
            <thead><tr>{columns.map(([column, label]) => <th key={column}>{label}</th>)}</tr></thead>
            <tbody>{rows.map((row, i) => <tr key={i}>{columns.map(([column]) => <td key={column}>{display(row[column])}</td>)}</tr>)}</tbody>
          </table>
        );
      })}
    </div>
  );
}
