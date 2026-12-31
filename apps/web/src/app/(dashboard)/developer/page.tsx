"use client";
import { Check, Copy } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button, Canvas, Field, Notice } from "@/components/ui";
import { tryRequest, type TriedRequest } from "@/lib/apiClient";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useWorkspaces } from "@/lib/workspace";

/** Only what the API can do today. Parts it does not have yet say so. */
export default function DeveloperPage() {
  return (
    <Canvas>
      <h1 className="text-[26px]">Developer access</h1>
      <p className="mt-1 text-ink-soft">Everything this app shows comes from one JSON API. You can call it yourself.</p>
      <div className="mt-10 space-y-10">
        <Part title="API keys" missing>
          The API cannot issue keys yet. In local development it trusts the user id in the <Code>x-user-id</Code> header, so it must stay on your own machine.
        </Part>
        <Sandbox />
        <ClaudeCode />
        <Part title="Webhooks and connectors" missing>
          The API does not send or receive webhooks yet, so there is nothing to connect or test here.
        </Part>
      </div>
    </Canvas>
  );
}

/** The app's address is used rather than the API's, so the command matches wherever the app runs. */
function ClaudeCode() {
  const { user } = useSession();
  const command = `claude mcp add --transport http hybrid-pm ${window.location.origin}/api/backend/mcp --header "x-user-id: ${user.id}"`;
  return (
    <Part title="Connect Claude Code">
      <p className="mb-4">Claude Code can then read your boards, add, edit and move work items, and add and reschedule sprints. It works as {user.name}, with the same permissions, and cannot delete anything. Hybrid PM calculates the dates.</p>
      <Command text={command} />
      <p className="mt-3">Run it in a terminal, in the folder where you use Claude Code. Then start a new Claude Code session and ask, for example, “Show my Hybrid PM board”. The app must be running.</p>
      {user.memberships.length === 0 && <div className="mt-3"><Notice tone="amber" title={`${user.name} is not on a project`}>Under Act as, change to someone who is before you copy the command.</Notice></div>}
    </Part>
  );
}

/** A command with a button that copies it. */
function Command({ text, children }: { text: string; children?: ReactNode }) {
  const [copied, setCopied] = useState<{ text: string; ok: boolean } | null>(null);
  const result = copied?.text === text ? copied : null;
  const copy = () => navigator.clipboard.writeText(text).then(() => setCopied({ text, ok: true }), () => setCopied({ text, ok: false }));
  return (
    <>
      <pre className="mt-3 rounded-lg bg-paper p-3 text-[13px] break-all whitespace-pre-wrap">{text}</pre>
      <div className="mt-3 flex flex-wrap gap-2">
        {children}
        <Button onClick={copy} icon={result?.ok ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}><span aria-live="polite">{result?.ok ? "Copied" : "Copy command"}</span></Button>
      </div>
      {result?.ok === false && <p className="mt-2 text-signal">Your browser blocked copying. Select the command instead.</p>}
    </>
  );
}

const Code = ({ children }: { children: ReactNode }) => <code className="rounded bg-paper px-1 py-0.5 text-[13px]">{children}</code>;

function Part({ title, missing = false, children }: { title: string; missing?: boolean; children: ReactNode }) {
  return (
    <section className="border-t border-line pt-5">
      <h2 className="flex items-baseline justify-between gap-4 text-base">{title}{missing && <span className="text-[13px] font-normal text-ink-soft">Not available yet</span>}</h2>
      <div className="mt-1">{children}</div>
    </section>
  );
}

function Sandbox() {
  const { user } = useSession();
  const { currentProjectId } = useWorkspaces();
  const project = user.memberships.find((m) => m.projectId === currentProjectId);
  const requests = [
    { label: "Who am I", path: "/me" },
    ...(project ? [{ label: `The plan of ${project.projectName}`, path: `/projects/${project.projectId}/workspace` }] : []),
    ...(project?.isProjectAdmin ? [{ label: `The settings of ${project.projectName}`, path: `/projects/${project.projectId}/settings` }] : []),
    ...(user.isSystemAdmin ? [{ label: "Organizations, models and templates", path: "/sysadmin/overview" }] : []),
  ];
  const [chosen, setChosen] = useState("/me");
  const path = requests.some((r) => r.path === chosen) ? chosen : "/me";
  const [answer, setAnswer] = useState<TriedRequest | null>(null);
  const { busy, error, run } = useAction();
  const command = `curl -H "x-user-id: ${user.id}" ${window.location.origin}/api/backend${path}`;
  return (
    <Part title="Try the API">
      <p className="mb-4">These requests only read. They run as {user.name}, with the same permissions.</p>
      <Field label="Request">
        <select value={path} onChange={(e) => { setChosen(e.target.value); setAnswer(null); }} className="control">
          {requests.map((r) => <option key={r.path} value={r.path}>{r.label}</option>)}
        </select>
      </Field>
      <Command text={command}>
        <Button variant="primary" busy={busy} onClick={() => run(async () => { setAnswer(null); setAnswer(await tryRequest(user.id, path)); })}>Send request</Button>
      </Command>
      {error && <div className="mt-4"><Notice tone="signal" title="The request failed">{error}</Notice></div>}
      {answer && (
        <div className="mt-4">
          <p role="status" className="text-[13.5px] text-ink-soft">Status {answer.status}, {answer.milliseconds} ms</p>
          <pre tabIndex={0} aria-label="Response" className="mt-1 max-h-96 overflow-auto rounded-lg bg-paper p-3 text-[13px]">{JSON.stringify(answer.body, null, 2)}</pre>
        </div>
      )}
    </Part>
  );
}
