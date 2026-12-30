"use client";
import type { Workspace } from "@hybrid-pm/shared";
import { usePathname } from "next/navigation";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Loading, Notice } from "@/components/ui";
import { errorMessage } from "./apiClient";
import { projectIdIn } from "./paths";
import { useSession } from "./session";

// ---------------------------------------------------------------------------
// Every project the shell has loaded, shared by the sidebar, search and the views
// ---------------------------------------------------------------------------

interface Entry {
  data: Workspace | null;
  error: string | null;
}
interface WorkspacesContextValue {
  entries: Record<string, Entry>;
  /** Loads a project, joining a request that is already running. */
  open: (projectId: string) => Promise<void>;
  /** Always asks the server again. Use it after a change. */
  reload: (projectId: string) => Promise<void>;
  /** The open project, or else the last one used. */
  currentProjectId: string | null;
  chooseProject: (projectId: string) => void;
}
const WorkspacesContext = createContext<WorkspacesContextValue | null>(null);

export function useWorkspaces(): WorkspacesContextValue {
  const value = useContext(WorkspacesContext);
  if (!value) throw new Error("useWorkspaces needs a WorkspacesProvider");
  return value;
}

/** Mount one per user, so nothing one person loaded is shown to another. */
export function WorkspacesProvider({ children }: { children: ReactNode }) {
  const { api, user } = useSession();
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const running = useRef(new Map<string, Promise<void>>());
  const latest = useRef(new Map<string, number>());

  const reload = useCallback((projectId: string) => {
    const request = (latest.current.get(projectId) ?? 0) + 1;
    latest.current.set(projectId, request);
    const finish = (change: (old: Entry | undefined) => Entry) => {
      if (latest.current.get(projectId) !== request) return; // A newer request replaced this one.
      running.current.delete(projectId);
      setEntries((all) => ({ ...all, [projectId]: change(all[projectId]) }));
    };
    const promise = api.workspace(projectId).then(
      (data) => finish(() => ({ data, error: null })),
      (cause: unknown) => finish((old) => ({ data: old?.data ?? null, error: errorMessage(cause) })),
    );
    running.current.set(projectId, promise);
    return promise;
  }, [api]);
  const open = useCallback((projectId: string) => running.current.get(projectId) ?? reload(projectId), [reload]);

  const fromPath = projectIdIn(usePathname());
  const [chosen, chooseProject] = useState<string | null>(null);
  useEffect(() => {
    if (fromPath) chooseProject(fromPath);
  }, [fromPath]);
  const remembered = user.memberships.some((m) => m.projectId === chosen) ? chosen : null;
  const currentProjectId = fromPath ?? remembered ?? user.memberships[0]?.projectId ?? null;

  // Today's tasks and the status dots cover every project, so all are loaded, one after another.
  const memberships = user.memberships.map((m) => m.projectId).join();
  useEffect(() => {
    let stopped = false;
    void (async () => {
      for (const id of memberships.split(",").filter(Boolean)) if (!stopped) await open(id);
    })();
    return () => {
      stopped = true;
    };
  }, [memberships, open]);

  const value = useMemo(
    () => ({ entries, open, reload, currentProjectId, chooseProject }),
    [entries, open, reload, currentProjectId],
  );
  return <WorkspacesContext.Provider value={value}>{children}</WorkspacesContext.Provider>;
}

/** The user's projects that have loaded, in sidebar order, and how many are still on their way. */
export function useMyWorkspaces() {
  const { user } = useSession();
  const { entries } = useWorkspaces();
  const mine = user.memberships.map((m) => ({ membership: m, entry: entries[m.projectId] }));
  return {
    workspaces: mine.flatMap(({ entry }) => entry?.data ?? []),
    failed: mine.filter(({ entry }) => entry?.error && !entry.data).map(({ membership }) => membership.projectName),
    loading: mine.some(({ entry }) => !entry),
  };
}

// ---------------------------------------------------------------------------
// One project, for the views inside it
// ---------------------------------------------------------------------------

interface WorkspaceContextValue {
  workspace: Workspace;
  reload: () => Promise<void>;
  can: (...anyOf: Workspace["me"]["permissions"]) => boolean;
}
const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function useWorkspace(): WorkspaceContextValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useWorkspace needs a WorkspaceProvider");
  return value;
}

/** Null outside a project. */
export const useOptionalWorkspace = () => useContext(WorkspaceContext);

export function WorkspaceProvider({ projectId, children }: { projectId: string; children: ReactNode }) {
  const { user } = useSession();
  const { entries, open, reload: reloadProject } = useWorkspaces();
  // Cached data shows at once, and is refreshed whenever a project is entered.
  useEffect(() => {
    void open(projectId);
  }, [open, projectId]);
  const reload = useCallback(() => reloadProject(projectId), [reloadProject, projectId]);

  const { data, error } = entries[projectId] ?? { data: null, error: null };
  if (error && !data) {
    return (
      <div className="mx-auto max-w-3xl p-6">
        <Notice tone="signal" title={`${user.name} cannot open this project`}>
          {error}. Choose someone on the project team at the bottom of the sidebar.
        </Notice>
      </div>
    );
  }
  if (!data) return <Loading label="Loading the project" />;
  const can: WorkspaceContextValue["can"] = (...anyOf) =>
    data.me.isProjectAdmin || anyOf.some((permission) => data.me.permissions.includes(permission));
  return <WorkspaceContext.Provider value={{ workspace: data, reload, can }}>{children}</WorkspaceContext.Provider>;
}
