"use client";
import type { ImportResult } from "@hybrid-pm/shared";
import { ArrowUp } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Notice } from "@/components/ui";
import { LinkedText } from "@/components/ui/EntityLink";
import { askCoach, codesInDraft, type CoachConversation, EMPTY_CONVERSATION, loadCoach, saveCoach } from "@/lib/coach";
import { useAction } from "@/lib/hooks";
import { onPromptKeyDown, PROMPT_KEYS_HINT } from "@/lib/promptKeys";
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
    <section aria-label="Planning coach">
      <div ref={log} role="log" aria-label="Conversation" tabIndex={0} className="max-h-[55vh] space-y-5 overflow-y-auto">
        {messages.length === 0 && !ask.busy && (
          <p>Start with the goal, the date you begin, and any payments tied to a delivery. Write dates in full, such as 1 March 2027.</p>
        )}
        {messages.map((m, i) => (
          <div key={i} className={m.role === "user" ? "ml-auto w-fit max-w-[85%] rounded-2xl bg-hover px-4 py-2.5" : ""}>
            <span className="sr-only">{m.role === "user" ? "You: " : "Coach: "}</span>
            <p className="whitespace-pre-wrap">{m.role === "assistant" ? <LinkedText text={m.content} draftCodes={draftCodes} /> : m.content}</p>
          </div>
        ))}
        {ask.busy && <p role="status" className="animate-pulse text-ink-soft">The coach is updating the draft. This can take a minute.</p>}
      </div>
      {ask.error && <div className="mt-3"><Notice tone="signal" title="The coach did not answer">{ask.error}</Notice></div>}
      <form onSubmit={(e) => { e.preventDefault(); send(); }} className="mt-5 flex items-end gap-2 rounded-2xl border border-line p-3 focus-within:border-ink-soft">
        <textarea
          aria-label="Message to the coach" placeholder="Tell the coach about the project" rows={2} maxLength={20000} value={text} disabled={ask.busy}
          onChange={(e) => setText(e.target.value)}
          title={PROMPT_KEYS_HINT} onKeyDown={(e) => onPromptKeyDown(e, send)}
          className="field-sizing-content max-h-56 min-h-12 flex-1 resize-none bg-transparent px-1.5 text-base outline-none"
        />
        <button type="submit" disabled={ask.busy || !text.trim()} aria-label="Send" title="Send" className="grid size-9 place-items-center rounded-full bg-ink text-on-ink hover:opacity-85 disabled:cursor-not-allowed disabled:bg-line disabled:text-ink-soft">
          <ArrowUp aria-hidden className="size-[18px]" />
        </button>
      </form>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3 text-[13.5px] text-ink-soft">
        <Link href={`/projects/${project.id}/onboarding`} className="underline underline-offset-4 hover:text-ink">Import a finished plan from Excel instead</Link>
        {messages.length > 0 && <Button variant="quiet" disabled={ask.busy} onClick={reset}>Start over</Button>}
      </div>

      <h2 className="mt-10 border-t border-line pt-5 text-base">Draft plan</h2>
      <DraftPlan state={state} busy={ask.busy} committed={committed} onCommitted={(result) => { setCommitted(result); if (result.ok) reset(); }} />
    </section>
  );
}
