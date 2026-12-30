"use client";
import type { AiCapability } from "@hybrid-pm/shared";
import { ArrowUp, LoaderCircle, Plus, Sparkles } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useRef } from "react";
import { TIERS } from "@/lib/format";
import { useResource } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useWorkspace, useWorkspaces } from "@/lib/workspace";

const PRESETS = { balanced: "Balanced", high_precision: "High Precision", cost_optimized: "Cost Optimized", custom: "Custom" };
const PILL = "inline-flex min-h-9 items-center gap-1.5 rounded-full border border-line px-3 text-sm";

/** The prompt box: text, a workbook, the project it is about, and the AI tier that answers. */
export function Composer({ text, onText, onSend, onFile, busy, coaching, capability }: {
  text: string; onText: (text: string) => void; onSend: () => void; onFile: (file: File) => void;
  busy: boolean; coaching: boolean; capability: AiCapability;
}) {
  const { user } = useSession();
  const { chooseProject } = useWorkspaces();
  const { workspace: { project }, can } = useWorkspace();
  const pathname = usePathname();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const canImport = can("plan:edit");
  const switchProject = (id: string) => {
    if (pathname === "/") chooseProject(id);
    else router.push(`/projects/${id}`);
  };
  return (
    <form
      onSubmit={(e) => { e.preventDefault(); onSend(); }}
      className="rounded-2xl border border-ink-soft bg-sheet p-3 focus-within:border-rail focus-within:ring-3 focus-within:ring-rail-pale"
    >
      <textarea
        autoFocus aria-label="Your prompt" rows={2} maxLength={20000} value={text} onChange={(e) => onText(e.target.value)}
        placeholder={coaching ? "Tell the coach about the project" : canImport ? "Ask about risks, release trains or your day, or describe a project" : "Ask about risks, release trains or your day"}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); onSend(); } }}
        className="field-sizing-content block max-h-56 min-h-16 w-full resize-none px-1.5 py-1 text-lg outline-none"
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          ref={input} type="file" accept=".xlsx" hidden
          onChange={(e) => { const file = e.target.files?.[0]; if (file) onFile(file); e.target.value = ""; }}
        />
        <button
          type="button" disabled={!canImport || busy} onClick={() => input.current?.click()} aria-label="Import an Excel workbook"
          title={canImport ? "Import an Excel workbook (.xlsx)" : "Your role cannot import a plan"}
          className="grid size-9 place-items-center rounded-full border border-line hover:bg-rail-pale disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Plus aria-hidden className="size-5" />
        </button>
        <select aria-label="Project" value={project.id} disabled={busy} onChange={(e) => switchProject(e.target.value)} className={`${PILL} max-w-56 bg-sheet hover:bg-rail-pale`}>
          {user.memberships.map((m) => <option key={m.projectId} value={m.projectId}>{m.projectName}</option>)}
        </select>
        <TierPill capability={capability} />
        <button
          type="submit" disabled={busy || !text.trim()} aria-label="Send" title="Send"
          className="ml-auto grid size-10 place-items-center rounded-full bg-ink text-white hover:bg-rail disabled:cursor-not-allowed disabled:bg-line disabled:text-ink-soft"
        >
          {busy ? <LoaderCircle aria-hidden className="size-5 animate-spin" /> : <ArrowUp aria-hidden className="size-5" />}
        </button>
      </div>
    </form>
  );
}

/** Only Project Admins may read the AI settings, so nobody else is shown a tier. */
function TierPill({ capability }: { capability: AiCapability }) {
  const { workspace: { me } } = useWorkspace();
  if (!me.isProjectAdmin) return <span className={`${PILL} text-ink-soft`} title="A Project Admin chooses the AI tiers"><Sparkles aria-hidden className="size-4" /> AI set by your Project Admin</span>;
  return <AdminTierPill capability={capability} />;
}

function AdminTierPill({ capability }: { capability: AiCapability }) {
  const { api } = useSession();
  const { workspace: { project } } = useWorkspace();
  const { data } = useResource(useCallback(() => api.settings(project.id), [api, project.id]));
  return (
    <Link href={`/projects/${project.id}/settings?tab=ai`} title="Change the AI tiers" className={`${PILL} hover:bg-rail-pale`}>
      <Sparkles aria-hidden className="size-4" />
      {data ? `${PRESETS[data.aiConfig.preset]} • ${TIERS[data.aiConfig.routing[capability]].replace("tier", "Tier")}` : "AI settings"}
    </Link>
  );
}
