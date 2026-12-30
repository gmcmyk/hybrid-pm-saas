"use client";
import { type ProjectMembership, toIsoDate } from "@hybrid-pm/shared";
import { Code, HelpCircle, ListChecks, type LucideIcon, PanelLeft, Pin, PinOff, Plus, Search, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { projectIdIn } from "@/lib/paths";
import { usePins } from "@/lib/pins";
import { canStartProject, myTasks } from "@/lib/priorities";
import { useSession } from "@/lib/session";
import { type Theme, THEMES, useTheme } from "@/lib/theme";
import { useMyWorkspaces, useWorkspaces } from "@/lib/workspace";
import { DevRoleSwitcher } from "./DevRoleSwitcher";

const ROW = "flex h-[34px] w-full shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-left text-[13.5px] hover:bg-hover aria-[current=page]:bg-hover aria-[current=page]:font-medium";
const ICON_BUTTON = "grid size-[34px] shrink-0 place-items-center rounded-lg text-ink-soft hover:bg-hover hover:text-ink";

interface SidebarProps {
  /** Only icons, 56px wide. */
  collapsed: boolean;
  onToggle: () => void;
  searchKeys: string;
  onSearch: () => void;
  onGuide: () => void;
}

export function Sidebar({ collapsed, onToggle, searchKeys, onSearch, onGuide }: SidebarProps) {
  const { user } = useSession();
  const { workspaces } = useMyWorkspaces();
  const { pins } = usePins();
  const pathname = usePathname();
  const count = myTasks(workspaces, toIsoDate(new Date())).today.length;
  const isPinned = (m: ProjectMembership) => pins.some((p) => p.projectId === m.projectId);
  const pinned = user.memberships.filter(isPinned);
  const rest = user.memberships.filter((m) => !isPinned(m));
  const toggleLabel = collapsed ? "Expand the sidebar" : "Collapse the sidebar";
  const nav = { collapsed, pathname };
  return (
    <>
      <div className={`flex shrink-0 items-center gap-1 px-2.5 pt-2.5 pb-3 ${collapsed ? "flex-col" : ""}`}>
        <button type="button" onClick={onToggle} aria-expanded={!collapsed} aria-controls="sidebar" aria-label={toggleLabel} title={toggleLabel} className={ICON_BUTTON}>
          <PanelLeft aria-hidden className="size-[17px]" />
        </button>
        {!collapsed && <Link href="/" className="mr-auto rounded-lg px-1.5 text-[15px] font-semibold">Hybrid PM</Link>}
        <button type="button" onClick={onSearch} aria-label="Search" title={`Search (${searchKeys})`} className={ICON_BUTTON}><Search aria-hidden className="size-[17px]" /></button>
      </div>
      <nav aria-label="Main" className="flex shrink-0 flex-col gap-1 px-2.5">
        {canStartProject(user) && <NavLink {...nav} href="/projects/new" icon={Plus} label="New Project" />}
        <NavLink
          {...nav} href="/tasks/today" icon={ListChecks} label="Today's Top Tasks"
          trailing={count > 0 && <span className="ml-auto rounded-full bg-hover px-2 text-xs leading-5 text-ink-soft">{count}<span className="sr-only"> tasks</span></span>}
        />
        <NavLink {...nav} href="/developer" icon={Code} label="Developer Access" />
      </nav>
      <ProjectList title="Pinned Projects" projects={pinned} pinned {...nav} className="max-h-[35%] shrink-0" none="Pin a project to keep it here." />
      <ProjectList title="All Projects" projects={rest} pinned={false} {...nav} className="min-h-0 flex-1" none={user.memberships.length > 0 ? "Every project is pinned." : "You are not on a project yet."} />
      <Profile collapsed={collapsed} onGuide={onGuide} />
    </>
  );
}

function NavLink({ href, icon: Icon, label, trailing, collapsed, pathname }: {
  href: string; icon: LucideIcon; label: string; trailing?: ReactNode; collapsed: boolean; pathname: string;
}) {
  return (
    <Link href={href} aria-current={pathname === href ? "page" : undefined} aria-label={collapsed ? label : undefined} title={collapsed ? label : undefined} className={`${ROW} ${collapsed ? "justify-center px-0!" : ""}`}>
      <Icon aria-hidden className="size-[17px] shrink-0 text-ink-soft" />
      {!collapsed && <><span className="truncate">{label}</span>{trailing}</>}
    </Link>
  );
}

function ProjectList({ title, projects, pinned, none, className, collapsed, pathname }: {
  title: string; projects: ProjectMembership[]; pinned: boolean; none: string; className: string; collapsed: boolean; pathname: string;
}) {
  const { entries } = useWorkspaces();
  const { toggle } = usePins();
  const open = projectIdIn(pathname);
  const headingId = useId();
  if (collapsed && projects.length === 0) return <div className={className} />;
  return (
    <section aria-labelledby={headingId} className={`mt-6 flex flex-col ${className}`}>
      <h2 id={headingId} className={collapsed ? "sr-only" : "mb-1.5 shrink-0 px-5 text-[11px] font-medium tracking-wider text-ink-soft uppercase"}>{title}</h2>
      <ul className="flex min-h-0 flex-col gap-0.5 overflow-y-auto px-2.5 pb-2">
        {projects.length === 0 && <li className="px-2.5 text-[13px] text-ink-soft">{none}</li>}
        {projects.map((m) => {
          const overruns = entries[m.projectId]?.data?.scheduleWarnings.length;
          const status = overruns === undefined ? "" : overruns > 0 ? "has schedule overruns" : "on schedule";
          const pinLabel = `${pinned ? "Unpin" : "Pin"} ${m.projectName}`;
          const PinIcon = pinned ? PinOff : Pin;
          return (
            <li key={m.projectId} className="group relative">
              <Link
                href={`/projects/${m.projectId}`} aria-current={open === m.projectId ? "page" : undefined}
                title={`${m.projectName}${status && `, ${status}`}`} className={`${ROW} ${collapsed ? "justify-center px-0!" : "group-hover:pr-9"}`}
              >
                <span aria-hidden className={`mx-[5px] size-[7px] shrink-0 rounded-full ${!status ? "bg-line" : overruns ? "bg-signal" : "bg-clear"}`} />
                <span className={collapsed ? "sr-only" : "truncate"}>{m.projectName}</span>
                {status && <span className="sr-only">, {status}</span>}
              </Link>
              {!collapsed && (
                <button
                  type="button" aria-label={pinLabel} title={pinLabel}
                  onClick={() => toggle({ projectId: m.projectId, label: m.projectName, href: `/projects/${m.projectId}` })}
                  className="absolute top-[3px] right-1 grid size-7 place-items-center rounded-md text-ink-soft opacity-0 group-hover:opacity-100 hover:text-ink focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                >
                  <PinIcon aria-hidden className="size-3.5" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Who is signed in, with everything that is about the app rather than a project. */
function Profile({ collapsed, onGuide }: { collapsed: boolean; onGuide: () => void }) {
  const { user } = useSession();
  const { currentProjectId } = useWorkspaces();
  const { theme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLElement>(null);
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const role = user.isSystemAdmin ? "System Admin" : user.memberships.find((m) => m.projectId === currentProjectId)?.roleName ?? "Not on a project";
  return (
    <footer ref={box} className="relative shrink-0 border-t border-line p-2.5">
      {open && (
        <div className="absolute bottom-full left-2.5 z-10 mb-1 w-[238px] rounded-xl border border-line bg-sheet p-1.5">
          {user.isSystemAdmin && <Link href="/sysadmin" className={ROW}><Settings aria-hidden className="size-[17px] text-ink-soft" /> System Settings</Link>}
          <button type="button" onClick={() => { setOpen(false); onGuide(); }} className={ROW}><HelpCircle aria-hidden className="size-[17px] text-ink-soft" /> Interactive Guide</button>
          <label className="flex items-center gap-2 px-2.5 py-1 text-[13px] text-ink-soft">
            Theme
            <select value={theme} onChange={(e) => setTheme(e.target.value as Theme)} className="h-[30px] min-w-0 flex-1 rounded-lg border border-line bg-transparent px-1.5 text-ink">
              {Object.entries(THEMES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          {collapsed && <div className="pb-1"><DevRoleSwitcher /></div>}
        </div>
      )}
      <button type="button" aria-expanded={open} aria-label={`${user.name}, ${role}. Theme, guide and settings`} title={user.email} onClick={() => setOpen(!open)} className={`flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left hover:bg-hover ${collapsed ? "justify-center px-0!" : ""}`}>
        <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-ink text-[11px] font-medium text-on-ink">
          {user.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("")}
        </span>
        {!collapsed && <span className="min-w-0 text-[13.5px] leading-tight"><span className="block truncate">{user.name}</span><span className="block truncate text-xs text-ink-soft">{role}</span></span>}
      </button>
      {!collapsed && <div className="mt-1.5"><DevRoleSwitcher /></div>}
    </footer>
  );
}
