"use client";
import { PanelLeft, Sparkles } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useAssistant } from "@/components/assistant/Assistant";
import { EntityLink } from "@/components/ui/EntityLink";
import { entitiesOf } from "@/lib/entities";
import { decodeSegment, PAGES, projectIdIn, projectViews } from "@/lib/paths";
import { useSession } from "@/lib/session";
import { useWorkspaces } from "@/lib/workspace";
import Link from "next/link";

/** Says where you are. On a small screen it also opens the sidebar. */
export function TopBar({ onMenu }: { onMenu: (() => void) | null }) {
  const { user } = useSession();
  const assistant = useAssistant();
  const { entries } = useWorkspaces();
  const pathname = usePathname();
  const focus = useSearchParams().get("focus");
  const projectId = projectIdIn(pathname);
  const project = user.memberships.find((m) => m.projectId === projectId);
  const [, , , segment = "", detail] = pathname.split("/");
  const view = projectId && segment !== "issues" ? projectViews(projectId, true).find((v) => v.path === segment) : undefined;
  const workspace = projectId ? entries[projectId]?.data : null;
  const code = detail ? decodeSegment(detail) : focus;
  const entity = workspace && code ? entitiesOf(workspace).get(code) : undefined;
  return (
    <header className="sticky top-0 z-30 flex h-12 items-center gap-2 bg-sheet px-4 text-[13.5px] sm:px-6">
      {onMenu && (
        <button type="button" onClick={onMenu} aria-label="Open the sidebar" className="-ml-2 grid size-9 place-items-center rounded-lg hover:bg-hover"><PanelLeft aria-hidden className="size-[18px]" /></button>
      )}
      <nav aria-label="Location" className="flex min-w-0 items-center gap-2 text-ink-soft">
        {projectId ? (
          <>
            {project && <EntityLink type="project" id={projectId} className="truncate hover:text-ink" />}
            {view?.path && <><Slash /><Link href={view.href} className="shrink-0 hover:text-ink">{view.label}</Link></>}
            {segment === "onboarding" && <><Slash /><span>Import</span></>}
            {entity && <><Slash /><EntityLink type={entity.type} id={entity.code} projectId={projectId} className="truncate text-ink" /></>}
          </>
        ) : <span>{PAGES[pathname]}</span>}
      </nav>
      {assistant.available && !assistant.isOpen && (
        <button type="button" onClick={() => assistant.open()} className="ml-auto inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-rail px-3.5 font-medium text-on-ink hover:opacity-85">
          <Sparkles aria-hidden className="size-4" /> Ask AI
        </button>
      )}
    </header>
  );
}

const Slash = () => <span aria-hidden className="text-line">/</span>;
