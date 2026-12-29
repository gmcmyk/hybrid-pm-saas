"use client";
import type { CurrentUser } from "@hybrid-pm/shared";
import { usePathname, useRouter } from "next/navigation";
import { homeOf, projectHome, useSession } from "@/lib/session";

const ROLES = [
  { key: "project_admin", label: "Project Admin" },
  { key: "project_manager", label: "Project Manager" },
  { key: "product_owner", label: "Product Owner" },
  { key: "developer", label: "Developer" },
];

/** Local development only: acts as any user by sending their id with each request. */
export function DevRoleSwitcher() {
  const { user, users, actAs } = useSession();
  const pathname = usePathname();
  const router = useRouter();

  const openProjectId = /^\/projects\/([^/]+)/.exec(pathname)?.[1];
  const projectId = openProjectId ?? user.memberships[0]?.projectId ?? users.find((u) => u.memberships[0])?.memberships[0]?.projectId;
  const inRole = (person: CurrentUser, roleKey: string) =>
    person.memberships.some((m) => m.projectId === projectId && m.roleKey === roleKey);
  const choices = [
    { label: "System Admin", person: users.find((u) => u.isSystemAdmin) },
    ...ROLES.map(({ key, label }) => ({ label, person: inRole(user, key) ? user : users.find((u) => inRole(u, key)) })),
  ];

  const switchTo = (person: CurrentUser) => {
    if (person.id === user.id) return;
    actAs(person.id);
    const membership = person.memberships.find((m) => m.projectId === projectId);
    router.push(membership ? projectHome(membership) : homeOf(person));
  };

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 bg-plate px-4 py-1.5 text-sm">
      <p className="font-bold">Development: act as</p>
      <div role="group" aria-label="Role" className="flex flex-wrap gap-1">
        {choices.map(({ label, person }) => (
          <button
            key={label}
            type="button"
            disabled={!person}
            aria-pressed={person?.id === user.id}
            title={person ? `${person.name}, ${person.email}` : "Nobody has this role in the project"}
            onClick={() => person && switchTo(person)}
            className="min-h-8 rounded-[3px] px-2.5 font-bold hover:bg-white/60 disabled:cursor-not-allowed disabled:opacity-50 aria-pressed:bg-ink aria-pressed:text-white"
          >
            {label}
          </button>
        ))}
      </div>
      <label className="ml-auto flex items-center gap-2">
        Person
        <select
          value={user.id}
          onChange={(e) => {
            const person = users.find((u) => u.id === e.target.value);
            if (person) switchTo(person);
          }}
          className="min-h-8 max-w-56 rounded-[3px] border border-ink bg-white px-2"
        >
          {users.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.email})</option>)}
        </select>
      </label>
    </div>
  );
}
