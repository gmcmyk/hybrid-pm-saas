"use client";
import type { Workspace } from "@hybrid-pm/shared";
import { createContext, type ReactNode, useCallback, useContext, useState } from "react";
import { Loading, Notice } from "@/components/ui";
import { useResource } from "./hooks";
import { useSession } from "./session";

interface WorkspaceContextValue {
  workspace: Workspace;
  reload: () => Promise<void>;
  can: (...anyOf: Workspace["me"]["permissions"]) => boolean;
  /** The work item whose details are open. */
  openCode: string | null;
  openWorkItem: (code: string | null) => void;
}
const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function useWorkspace(): WorkspaceContextValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useWorkspace needs a WorkspaceProvider");
  return value;
}

/** Loads a project once for all of its views. */
export function WorkspaceProvider({ projectId, children }: { projectId: string; children: ReactNode }) {
  const { api, user } = useSession();
  const [openCode, openWorkItem] = useState<string | null>(null);
  const { data, error, reload } = useResource(useCallback(() => api.workspace(projectId), [api, projectId]));
  if (error && !data) {
    return (
      <main className="mx-auto max-w-3xl p-6">
        <Notice tone="signal" title={`${user.name} cannot open this project`}>
          {error}. Choose someone on the project team in the bar at the top.
        </Notice>
      </main>
    );
  }
  if (!data) return <Loading label="Loading the project" />;
  const can: WorkspaceContextValue["can"] = (...anyOf) =>
    data.me.isProjectAdmin || anyOf.some((permission) => data.me.permissions.includes(permission));
  return <WorkspaceContext.Provider value={{ workspace: data, reload, can, openCode, openWorkItem }}>{children}</WorkspaceContext.Provider>;
}
