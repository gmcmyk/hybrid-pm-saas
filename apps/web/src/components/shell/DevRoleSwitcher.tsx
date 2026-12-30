"use client";
import type { CurrentUser } from "@hybrid-pm/shared";
import { usePathname, useRouter } from "next/navigation";
import { projectHome, useSession } from "@/lib/session";
import { useWorkspaces } from "@/lib/workspace";

const ORDER = ["System Admin", "Project Admin", "Project Manager", "Product Owner", "Developer"];
const rank = (role: string) => (ORDER.includes(role) ? ORDER.indexOf(role) : ORDER.length);

/** Local development only: acts as any user by sending their id with each request. */
export function DevRoleSwitcher() {
  const { user, users, actAs } = useSession();
  const { currentProjectId } = useWorkspaces();
  const pathname = usePathname();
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
    if (pathname === "/") return;
    const membership = membershipOf(person);
    router.push(membership ? projectHome(membership) : "/");
  };

  return (
    <label className="mt-2 flex items-center gap-2 rounded-md bg-plate py-1 pr-1 pl-2.5 text-sm font-bold" title="Local development only">
      Act as
      <select value={user.id} onChange={(e) => switchTo(e.target.value)} className="min-h-8 min-w-0 flex-1 rounded-[3px] bg-white px-1.5 font-normal">
        {choices.map(({ person, role }) => <option key={person.id} value={person.id}>{role}: {person.name}</option>)}
      </select>
    </label>
  );
}
