"use client";
import { ArrowUp, LoaderCircle, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import { TurnView } from "@/components/home/TurnView";
import { errorMessage } from "@/lib/apiClient";
import { answerTurn, toHistory } from "@/lib/changes";
import { entitiesOf } from "@/lib/entities";
import { pageAt } from "@/lib/paths";
import { onPromptKeyDown, PROMPT_KEYS_HINT } from "@/lib/promptKeys";
import { useSession } from "@/lib/session";
import { useThread } from "@/lib/thread";
import { useWorkspace, useWorkspaces, WorkspaceProvider } from "@/lib/workspace";

interface AssistantValue {
  /** False on the pages that are a conversation themselves, and for people without a project. */
  available: boolean;
  isOpen: boolean;
  /** With a code, the conversation is about that item instead of the page. */
  open: (code?: string) => void;
  close: () => void;
}
const AssistantContext = createContext<AssistantValue | null>(null);

export function useAssistant(): AssistantValue {
  const value = useContext(AssistantContext);
  if (!value) throw new Error("useAssistant needs an AssistantProvider");
  return value;
}

/** Puts the assistant beside every page. It shares its conversation with AI Chat. */
export function AssistantProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { currentProjectId } = useWorkspaces();
  const [wanted, setWanted] = useState(false);
  const [about, setAbout] = useState<{ code: string; pathname: string } | null>(null);
  const available = currentProjectId !== null && pathname !== "/" && !pathname.endsWith("/chat");
  const isOpen = available && wanted;
  const code = about?.pathname === pathname ? about.code : null;
  const value = useMemo<AssistantValue>(() => ({
    available, isOpen,
    open: (next) => { setAbout(next ? { code: next, pathname } : null); setWanted(true); },
    close: () => setWanted(false),
  }), [available, isOpen, pathname]);
  return (
    <AssistantContext.Provider value={value}>
      <div className={`transition-[padding] duration-150 ${isOpen ? "lg:pr-[24rem]" : ""}`}>{children}</div>
      {isOpen && (
        <aside aria-label="Assistant" className="fixed top-0 right-0 bottom-(--tour,0px) z-40 flex w-[min(24rem,100vw)] flex-col border-l border-line bg-sheet">
          <WorkspaceProvider key={currentProjectId} projectId={currentProjectId}><Panel about={code} onAbout={() => setAbout(null)} /></WorkspaceProvider>
        </aside>
      )}
    </AssistantContext.Provider>
  );
}

const IDEAS = {
  card: ["Explain this card", "What does it depend on?", "Suggest acceptance criteria for it"],
  sprint: ["Is this sprint too full?", "What should we start with?", "Which work has no owner?"],
  train: ["What does this release deliver?", "When will it be finished?"],
  page: ["Explain this page", "What needs my attention?", "What should we do next?"],
};

function Panel({ about, onAbout }: { about: string | null; onAbout: () => void }) {
  const { api, user } = useSession();
  const { workspace } = useWorkspace();
  const { close } = useAssistant();
  const { project } = workspace;
  const { thread: { turns, pending }, change, decide, reset } = useThread(`${user.id}:${project.id}`);
  const [text, setText] = useState("");
  const place = pageAt(usePathname(), useSearchParams().get("focus"));
  const code = about ?? place.code;
  const entity = code ? entitiesOf(workspace).get(code) : undefined;
  const ideas = IDEAS[!entity ? "page" : entity.type === "sprint" || entity.type === "train" ? entity.type : entity.type === "issue" || entity.type === "epic" ? "card" : "page"];

  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => input.current?.focus(), [about]);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [turns.length, pending]);

  const ask = (prompt: string) => {
    if (!prompt || pending) return;
    const history = [...toHistory(turns, workspace), { role: "user" as const, content: prompt }];
    change((old) => ({ pending: "Reading the project.", turns: [...old.turns, { role: "user", text: prompt }] }));
    const say = (turn: ReturnType<typeof answerTurn> & { failed?: boolean }) =>
      change((old) => ({ pending: null, turns: [...old.turns, { role: "assistant", ...turn }] }));
    api.askAssistant(project.id, history, { view: place.view, code: entity?.code ?? null }).then(
      (reply) => say(answerTurn(reply)),
      (cause: unknown) => {
        say({ text: errorMessage(cause), failed: true });
        setText((current) => current || prompt);
      },
    );
  };
  const send = () => {
    const prompt = text.trim();
    if (!prompt || pending) return;
    setText("");
    ask(prompt);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-line pr-2 pl-4">
        <h2 className="mr-auto truncate text-base">Ask about {project.name}</h2>
        {turns.length > 0 && <button type="button" disabled={pending !== null} onClick={reset} className="h-9 shrink-0 rounded-lg px-2 text-[13px] text-ink-soft hover:bg-hover hover:text-ink">Clear</button>}
        <button type="button" onClick={close} aria-label="Close the assistant" title="Close" className="grid size-9 shrink-0 place-items-center rounded-lg hover:bg-hover"><X aria-hidden className="size-5" /></button>
      </header>
      <div role="log" aria-label="Conversation" className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        {turns.length === 0 && <p className="text-ink-soft">Ask a question, or say what to change. You approve every change before it is made.</p>}
        {turns.map((turn, i) => <TurnView key={i} turn={turn} onDecide={(decision) => decide(i, decision)} />)}
        {pending && <p role="status" className="animate-pulse text-ink-soft">{pending}</p>}
        <div ref={end} />
      </div>
      <div className="shrink-0 space-y-2.5 border-t border-line p-3">
        <ul aria-label="Ideas" className="flex flex-wrap gap-1.5">
          {ideas.map((idea) => (
            <li key={idea}><button type="button" disabled={pending !== null} onClick={() => ask(idea)} className="min-h-8 rounded-full border border-line px-3 text-[13px] hover:bg-hover disabled:opacity-50">{idea}</button></li>
          ))}
        </ul>
        <form onSubmit={(e) => { e.preventDefault(); send(); }} className="rounded-2xl border border-line p-2.5 focus-within:border-rail">
          <p className="flex items-center gap-1 px-1 text-[13px] text-ink-soft">
            <span className="truncate">About {entity ? <b>{entity.code} {entity.name}</b> : <b>{place.view}</b>}</span>
            {about && <button type="button" onClick={onAbout} aria-label="Ask about the page instead" title="Ask about the page instead" className="grid size-6 shrink-0 place-items-center rounded-md hover:bg-hover"><X aria-hidden className="size-3.5" /></button>}
          </p>
          <div className="flex items-end gap-2">
            <textarea
              ref={input} aria-label="Your question" rows={2} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)}
              title={PROMPT_KEYS_HINT} onKeyDown={(e) => onPromptKeyDown(e, send)} placeholder="Ask, or describe a change"
              className="field-sizing-content block max-h-40 min-h-12 w-full resize-none px-1 py-1 outline-none"
            />
            <button type="submit" disabled={pending !== null || !text.trim()} aria-label="Send" title="Send" className="grid size-9 shrink-0 place-items-center rounded-full bg-rail text-on-ink hover:opacity-85 disabled:cursor-not-allowed disabled:bg-line disabled:text-ink-soft">
              {pending ? <LoaderCircle aria-hidden className="size-5 animate-spin" /> : <ArrowUp aria-hidden className="size-5" />}
            </button>
          </div>
        </form>
        <p className="px-1 text-[13px] text-ink-soft">This conversation continues in <Link href={`/projects/${project.id}/chat`} className="underline underline-offset-4">AI Chat</Link>.</p>
      </div>
    </div>
  );
}

/** Opens the assistant on one item. */
export function AskAbout({ code, label }: { code: string; label?: string }) {
  const { available, open } = useAssistant();
  if (!available) return null;
  return (
    <button
      type="button" onClick={() => open(code)} aria-label={label ? undefined : `Ask AI about ${code}`} title={`Ask AI about ${code}`}
      className={`inline-flex shrink-0 items-center justify-center gap-2 rounded-lg text-rail hover:bg-rail-pale ${label ? "min-h-9 border border-line px-3.5 font-medium" : "size-7"}`}
    >
      <Sparkles aria-hidden className="size-4" />{label}
    </button>
  );
}
