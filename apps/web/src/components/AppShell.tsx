"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { homeOf, projectHome, SessionProvider, useSession } from "@/lib/session";
import { DevRoleSwitcher } from "./DevRoleSwitcher";
import { InteractiveTour } from "./tour/InteractiveTour";
import { Loading, Notice } from "./ui";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <SessionProvider
      fallback={(message) =>
        message ? (
          <main className="mx-auto max-w-2xl p-6"><Notice tone="signal" title="The app cannot start">{message}</Notice></main>
        ) : (
          <Loading label="Starting" />
        )
      }
    >
      <DevRoleSwitcher />
      <TopBar />
      <ActiveUser>{children}</ActiveUser>
    </SessionProvider>
  );
}

/** Remounts every view when the user changes, so nothing one person loaded is shown to another. */
function ActiveUser({ children }: { children: ReactNode }) {
  const { user } = useSession();
  return <div key={user.id}>{children}</div>;
}

function TopBar() {
  const { user } = useSession();
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-1 bg-ink px-4 py-2.5 text-white sm:px-6">
      <Link href={homeOf(user)} className="flex items-center gap-2.5 text-lg font-extrabold focus-visible:outline-white">
        <svg aria-hidden viewBox="0 0 44 16" className="h-4 w-11">
          <path d="M4 8h36" stroke="#fff" strokeWidth="4" />
          <circle cx="6" cy="8" r="5" fill="#14284b" stroke="#fff" strokeWidth="3" />
          <circle cx="38" cy="8" r="5" fill="#f7c600" stroke="#fff" strokeWidth="3" />
        </svg>
        Hybrid PM
      </Link>
      <nav aria-label="Workspaces" className="flex flex-wrap gap-x-5">
        {user.isSystemAdmin && <Link href="/sysadmin" className="py-1 hover:underline focus-visible:outline-white">System administration</Link>}
        {user.memberships.map((m) => (
          <Link key={m.projectId} href={projectHome(m)} className="py-1 hover:underline focus-visible:outline-white">{m.projectName}</Link>
        ))}
      </nav>
      <div className="ml-auto flex items-center gap-4">
        <p className="text-sm">{user.name}</p>
        <InteractiveTour />
      </div>
    </div>
  );
}
