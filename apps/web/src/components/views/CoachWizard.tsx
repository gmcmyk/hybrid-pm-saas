"use client";
import type { ImportResult } from "@hybrid-pm/shared";
import { Send } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Notice } from "@/components/ui";
import { LinkedText } from "@/components/ui/EntityLink";
import { askCoach, codesInDraft, type CoachConversation, EMPTY_CONVERSATION, loadCoach, saveCoach } from "@/lib/coach";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";
import { DraftPlan } from "./DraftPlan";

export function CoachWizard() {
  const { api, user } = useSession();
  const { workspace: { project } } = useWorkspace();
  const [conversation, setConversation] = useState<CoachConversation>(EMPTY_CONVERSATION);
  const [text, setText] = useState("");
  const [committed, setCommitted] = useState<ImportResult | null>(null);
  const ask = useAction();
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => setConversation(loadCoach(user.id, project.id)), [user.id, project.id]);
  const reset = () => {
    saveCoach(user.id, project.id, EMPTY_CONVERSATION);
    setConversation(EMPTY_CONVERSATION);
  };
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [conversation.messages, ask.busy]);

  const { messages, state } = conversation;
  const draftCodes = useMemo(() => codesInDraft(state), [state]);
  const send = () => {
    const content = text.trim();
    if (!content || ask.busy) return;
    setCommitted(null);
    void ask.run(async () => {
      setConversation(await askCoach(api, user.id, project.id, content));
      setText(""); // Kept until now, so a failed message can be sent again.
    });
  };
  return (
    <section className="bg-sheet p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-2xl">Plan with the coach</h2>
        {messages.length > 0 && <Button variant="quiet" disabled={ask.busy} onClick={reset}>Start over</Button>}
      </div>
      <p className="mt-1 max-w-[60ch]">Describe the project in your own words. The coach drafts the structure and the scheduling engine works out the dates.</p>

      <div ref={log} role="log" aria-label="Conversation" tabIndex={0} className="mt-4 max-h-[26rem] min-h-40 space-y-4 overflow-y-auto bg-paper p-4">
        {messages.length === 0 && !ask.busy && (
          <p className="text-ink-soft">Start with the goal, the date you begin, and any payments tied to a delivery. Write dates in full, such as 1 March 2027.</p>
        )}
        {messages.map((m, i) => (
          <div key={i} className={m.role === "user" ? "ml-10 bg-ink px-4 py-2.5 text-white" : "mr-10 bg-sheet px-4 py-2.5"}>
            <span className="sr-only">{m.role === "user" ? "You: " : "Coach: "}</span>
            <p className="whitespace-pre-wrap">{m.role === "assistant" ? <LinkedText text={m.content} draftCodes={draftCodes} /> : m.content}</p>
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
      <DraftPlan state={state} busy={ask.busy} committed={committed} onCommitted={(result) => { setCommitted(result); if (result.ok) reset(); }} />
    </section>
  );
}
