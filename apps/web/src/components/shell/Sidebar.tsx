"use client";
import { type ProjectMembership, toIsoDate } from "@hybrid-pm/shared";
import {
  ChevronRight, FileSpreadsheet, HelpCircle, ListChecks, type LucideIcon, PinOff, Plus, Radar, Search, Settings,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { workItemHref } from "@/lib/entities";
import { shortDate } from "@/lib/format";
import { usePins } from "@/lib/pins";
import { topPriorities } from "@/lib/priorities";
import { projectViews, type QuickIcon, quickLinks } from "@/lib/quickAccess";
import { useSession } from "@/lib/session";
import { useWorkspaces } from "@/lib/workspace";
import { DevRoleSwitcher } from "./DevRoleSwitcher";

const ICONS: Record<QuickIcon, LucideIcon> = {
  new: Plus, settings: Settings, search: Search, guide: HelpCircle, import: FileSpreadsheet, risk: Radar, triage: ListChecks,
};
const ROW = "flex min-h-9 w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left hover:bg-sheet/70 aria-[current=page]:bg-sheet aria-[current=page]:font-bold";

export function Sidebar({ searchKeys, onSearch, onGuide }: { searchKeys: string; onSearch: () => void; onGuide: () => void }) {
  const { user } = useSession();
  const { currentProjectId } = useWorkspaces();
  const membership = user.memberships.find((m) => m.projectId === currentProjectId);
  const role = user.isSystemAdmin ? "System Admin" : membership?.roleName ?? "Not on a project";
  return (
    <>
      <Link href="/" className="flex h-14 shrink-0 items-center gap-2.5 pl-16 text-lg font-extrabold">
        <svg aria-hidden viewBox="0 0 44 16" className="h-4 w-11">
          <path d="M4 8h36" stroke="var(--color-ink)" strokeWidth="4" />
          <circle cx="6" cy="8" r="5" fill="#fff" stroke="var(--color-ink)" strokeWidth="3" />
          <circle cx="38" cy="8" r="5" fill="var(--color-plate)" stroke="var(--color-ink)" strokeWidth="3" />
        </svg>
        Hybrid PM
      </Link>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-3 py-2">
        <div>
          <nav aria-label="Quick access">
            {quickLinks(user, membership).map(({ icon, label, href, unavailable }) => {
              const Icon = ICONS[icon];
              const content = <><Icon aria-hidden className="size-4.5 shrink-0" /> {label}</>;
              if (unavailable) {
                return (
                  <p key={label} title={unavailable} className={`${ROW} cursor-not-allowed text-ink-soft opacity-70 hover:bg-transparent`}>
                    {content}<span className="sr-only">. Not available. {unavailable}</span>
                  </p>
                );
              }
              if (href) return <Link key={label} href={href} className={ROW}>{content}</Link>;
              return (
                <button key={label} type="button" onClick={icon === "search" ? onSearch : onGuide} className={ROW}>
                  {content}{icon === "search" && <kbd className="ml-auto font-sans text-sm text-ink-soft">{searchKeys}</kbd>}
                </button>
              );
            })}
          </nav>
          {membership && <TopTasks projectId={membership.projectId} />}
        </div>
        <Pinned />
        <Projects memberships={user.memberships} currentProjectId={currentProjectId} />
      </div>
      <footer className="shrink-0 border-t border-line p-3">
        <div className="flex items-center gap-2.5 px-1">
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-ink text-sm font-bold text-white">
            {user.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("")}
          </span>
          <p className="min-w-0 leading-tight">
            <b className="block truncate">{user.name}</b>
            <span className="block truncate text-sm text-ink-soft" title={user.email}>{role}</span>
          </p>
        </div>
        <DevRoleSwitcher />
      </footer>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section><h2 className="mb-1 px-2.5 text-sm font-bold text-ink-soft">{title}</h2>{children}</section>;
}

function TopTasks({ projectId }: { projectId: string }) {
  const { entries, open } = useWorkspaces();
  useEffect(() => {
    void open(projectId);
  }, [open, projectId]);
  const workspace = entries[projectId]?.data;
  if (!workspace) return null;
  const { scope, priorities } = topPriorities(workspace, toIsoDate(new Date()));
  return (
    <div className="mt-5">
      <Section title={scope === "mine" ? "Today's Top Tasks" : "Today's Top Tasks in the project"}>
        {priorities.length === 0 ? <p className="px-2.5 text-sm text-ink-soft">Nothing is assigned to you.</p> : (
          <ul>
            {priorities.map(({ item, isOverdue, blocksPaidMilestone }) => (
              <li key={item.code}>
                <Link href={workItemHref(projectId, item)} title={item.title} className={`${ROW} items-start!`}>
                  <span className={`mt-1.5 size-2 shrink-0 rounded-full ${blocksPaidMilestone ? "bg-signal" : ""}`}>
                    {blocksPaidMilestone && <span className="sr-only">Blocks a paid milestone. </span>}
                  </span>
                  <span className="min-w-0 leading-snug">
                    <span className="block truncate">{item.title}</span>
                    <span className="block text-sm text-ink-soft">
                      {item.code}{item.derivedDueDate && <span className={isOverdue ? "font-bold text-signal" : ""}>, {isOverdue ? "overdue since" : "due"} {shortDate(item.derivedDueDate)}</span>}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function Pinned() {
  const { user } = useSession();
  const { pins, toggle } = usePins();
  const here = useHere();
  const visible = pins.filter((p) => user.memberships.some((m) => m.projectId === p.projectId));
  return (
    <Section title="Pinned">
      {visible.length === 0 ? <p className="px-2.5 text-sm text-ink-soft">Use the pin at the top of any project view to keep it here.</p> : (
        <ul>
          {visible.map((pin) => (
            <li key={pin.href} className="flex items-center">
              <Link href={pin.href} title={pin.label} aria-current={here === pin.href ? "page" : undefined} className={`${ROW} min-w-0`}><span className="truncate">{pin.label}</span></Link>
              <button type="button" aria-label={`Unpin ${pin.label}`} title="Unpin" onClick={() => toggle(pin)} className="grid size-9 shrink-0 place-items-center rounded-md text-ink-soft hover:bg-sheet/70 hover:text-ink">
                <PinOff aria-hidden className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** The current address, with the part of the query that names what is shown. */
export function useHere(): string {
  const pathname = usePathname();
  const focus = useSearchParams().get("focus");
  return focus ? `${pathname}?focus=${encodeURIComponent(focus)}` : pathname;
}

function Projects({ memberships, currentProjectId }: { memberships: ProjectMembership[]; currentProjectId: string | null }) {
  const { user } = useSession();
  return (
    <Section title="All Projects">
      {memberships.length === 0 && (
        <p className="px-2.5 text-sm text-ink-soft">{user.isSystemAdmin ? "You are not a member of any project. Manage all of them in System Settings." : "Ask a Project Admin to invite you."}</p>
      )}
      <ul>{memberships.map((m) => <Project key={m.projectId} membership={m} isCurrent={m.projectId === currentProjectId} />)}</ul>
    </Section>
  );
}

/** An open project reads as a line with its views as stations. The filled one is where you are. */
function Project({ membership, isCurrent }: { membership: ProjectMembership; isCurrent: boolean }) {
  const [isOpen, setOpen] = useState(isCurrent);
  const pathname = usePathname();
  useEffect(() => {
    if (isCurrent) setOpen(true);
  }, [isCurrent]);
  const root = `/projects/${membership.projectId}`;
  return (
    <li>
      <button type="button" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)} title={membership.organizationName} className={`${ROW} ${isCurrent ? "font-bold" : ""}`}>
        <ChevronRight aria-hidden className={`size-4 shrink-0 transition-transform ${isOpen ? "rotate-90" : ""}`} />
        <span className="truncate">{membership.projectName}</span>
      </button>
      {isOpen && (
        <ul className="relative mb-2 ml-[1.05rem] before:absolute before:inset-y-4 before:left-0 before:w-0.75 before:bg-rail">
          {projectViews(membership).map(({ label, href }) => {
            const active = href === root ? pathname === root : pathname.startsWith(href);
            return (
              <li key={href}>
                <Link href={href} aria-current={active ? "page" : undefined} className="group relative flex min-h-8 items-center rounded-md pl-5 hover:underline aria-[current=page]:font-bold">
                  <span aria-hidden className="absolute -left-[0.28rem] size-3 rounded-full border-2 border-rail bg-sheet group-aria-[current=page]:border-ink group-aria-[current=page]:bg-ink" />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}
