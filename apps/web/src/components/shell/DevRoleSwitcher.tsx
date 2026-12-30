"use client";
import type { CurrentUser } from "@hybrid-pm/shared";
import { usePathname, useRouter } from "next/navigation";
import { projectIdIn } from "@/lib/paths";
import { useSession } from "@/lib/session";
import { useWorkspaces } from "@/lib/workspace";

const ORDER = ["System Admin", "Project Admin", "Project Manager", "Product Owner", "Developer"];
const rank = (role: string) => (ORDER.includes(role) ? ORDER.indexOf(role) : ORDER.length);

/** Local development only: acts as any user by sending their id with each request. */
export function DevRoleSwitcher() {
  const { user, users, actAs } = useSession();
  const { currentProjectId } = useWorkspaces();
  const openProject = projectIdIn(usePathname());
  const router = useRouter();

  const projectId = currentProjectId ?? users.find((u) => u.memberships[0])?.memberships[0]?.projectId;
  const membershipOf = (person: CurrentUser) => person.memberships.find((m) => m.projectId === projectId);
  const roleOf = (person: CurrentUser) =>
    person.isSystemAdmin ? "System Admin" : membershipOf(person)?.roleName ?? "Not on this project";
  const choices = users.map((person) => ({ person, role: roleOf(person) })).sort((a, b) => rank(a.role) - rank(b.role));

  const switchTo = (userId: string) => {
    const person = users.find((u) => u.id === userId);
    if (!person || person.id === user.id) return;
    actAs(person.id);
    if (openProject) router.push(person.memberships.some((m) => m.projectId === openProject) ? `/projects/${openProject}` : "/");
  };

  return (
    <label className="flex items-center gap-2 px-2.5 text-[13px] text-ink-soft" title="Local development only">
      Act as
      <select value={user.id} onChange={(e) => switchTo(e.target.value)} className="h-[30px] min-w-0 flex-1 truncate rounded-lg border border-line bg-transparent px-1.5 text-ink">
        {choices.map(({ person, role }) => <option key={person.id} value={person.id}>{role}: {person.name}</option>)}
      </select>
    </label>
  );
}
