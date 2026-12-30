"use client";
import { useRouter } from "next/navigation";
import { type KeyboardEvent, useId, useMemo, useState } from "react";
import { entitiesOf, type EntityType } from "@/lib/entities";
import { projectViews } from "@/lib/paths";
import { canEditPlan, canStartProject } from "@/lib/priorities";
import { useSession } from "@/lib/session";
import { useWorkspaces } from "@/lib/workspace";
import { Dialog } from "../ui";

const KINDS: Record<EntityType, string> = {
  project: "Project", epic: "Epic", milestone: "Milestone", task: "Waterfall task", train: "Release train", sprint: "Sprint", issue: "Issue",
};
const LIMIT = 40;

/** Finds views in every project, and everything with a code in the current one. */
export function CommandMenu({ onClose }: { onClose: () => void }) {
  const { user } = useSession();
  const { entries, currentProjectId } = useWorkspaces();
  const router = useRouter();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  const everything = useMemo(() => {
    const workspace = currentProjectId ? entries[currentProjectId]?.data : null;
    return [
      { href: "/", name: "Home", note: "View" },
      { href: "/tasks/today", name: "Today's Top Tasks", note: "View" },
      ...(canStartProject(user) ? [{ href: "/projects/new", name: "New Project", note: "View" }] : []),
      { href: "/developer", name: "Developer Access", note: "View" },
      ...(user.isSystemAdmin ? [{ href: "/sysadmin", name: "System Settings", note: "View" }] : []),
      ...user.memberships.flatMap((m) => [
        ...projectViews(m.projectId, m.isProjectAdmin),
        ...(canEditPlan(m) ? [{ label: "Import from Excel", href: `/projects/${m.projectId}/onboarding` }] : []),
      ].map((v) => ({ href: v.href, name: v.label, note: m.projectName }))),
      ...(workspace ? [...entitiesOf(workspace).values()].map((e) => ({ href: e.href, name: `${e.code} ${e.name}`, note: KINDS[e.type] })) : []),
    ];
  }, [currentProjectId, entries, user]);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = everything.filter((e) => words.every((w) => `${e.name} ${e.note}`.toLowerCase().includes(w)));
  const shown = matches.slice(0, LIMIT);

  const go = (href: string | undefined) => {
    if (!href) return;
    onClose();
    router.push(href);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step !== 0 && shown.length > 0) {
      event.preventDefault();
      const next = (active + step + shown.length) % shown.length;
      setActive(next);
      document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: "nearest" });
    }
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      go(shown[active]?.href);
    }
  };
  return (
    <Dialog title="Search" onClose={onClose}>
      <input
        autoFocus role="combobox" aria-expanded aria-controls={listId} aria-label="Search views and work"
        aria-activedescendant={shown.length > 0 ? `${listId}-${active}` : undefined}
        placeholder="A code, a title or a view" value={query} onKeyDown={onKeyDown}
        onChange={(e) => { setQuery(e.target.value); setActive(0); }} className="control text-lg"
      />
      <ul id={listId} role="listbox" aria-label="Results" className="mt-3 h-[50dvh] overflow-y-auto">
        {shown.map((e, i) => (
          <li
            key={e.href + e.name} id={`${listId}-${i}`} role="option" aria-selected={i === active}
            onClick={() => go(e.href)} onMouseMove={() => setActive(i)}
            className="flex cursor-pointer items-baseline justify-between gap-4 rounded-md px-3 py-2 aria-selected:bg-hover"
          >
            <span className="min-w-0 truncate">{e.name}</span><span className="shrink-0 text-sm text-ink-soft">{e.note}</span>
          </li>
        ))}
      </ul>
      <p role="status" className="mt-2 text-sm text-ink-soft">
        {matches.length === 0 ? "Nothing matches. Codes and titles are searched in the current project only."
          : matches.length > LIMIT ? `Showing ${LIMIT} of ${matches.length}. Type more to narrow it down.` : `${matches.length} found`}
      </p>
    </Dialog>
  );
}
