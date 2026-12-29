"use client";
import type { CurrentUser, ProjectMembership } from "@hybrid-pm/shared";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { type ApiClient, ApiRequestError, createApiClient, errorMessage, listDevUsers } from "./apiClient";

const STORAGE_KEY = "hybrid-pm:dev-user";

interface Session {
  user: CurrentUser;
  /** Everyone the development role switcher can act as. */
  users: CurrentUser[];
  api: ApiClient;
  actAs: (userId: string) => void;
  /** Call after changing projects or memberships. */
  refreshUsers: () => Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession needs a SessionProvider");
  return session;
}

/** Stands in for Clerk: the "session" is whichever user the role switcher picked. */
export function SessionProvider({ children, fallback }: { children: ReactNode; fallback: (message: string | null) => ReactNode }) {
  const [users, setUsers] = useState<CurrentUser[] | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshUsers = useCallback(async () => {
    try {
      setUsers(await listDevUsers());
      setError(null);
    } catch (cause) {
      const signInMissing = cause instanceof ApiRequestError && cause.status === 404;
      setError(signInMissing ? "Sign-in is not set up yet. For local development, start the API with pnpm dev." : errorMessage(cause));
    }
  }, []);
  useEffect(() => {
    setUserId(localStorage.getItem(STORAGE_KEY));
    void refreshUsers();
  }, [refreshUsers]);

  const actAs = useCallback((id: string) => {
    localStorage.setItem(STORAGE_KEY, id);
    setUserId(id);
  }, []);

  const user =
    users?.find((u) => u.id === userId) ??
    users?.find((u) => u.memberships.some((m) => m.isProjectAdmin)) ??
    users?.[0];
  const activeId = user?.id;
  const api = useMemo(() => (activeId ? createApiClient(activeId) : null), [activeId]);

  if (!users || !user || !api) {
    return fallback(error ?? (users ? "There are no users yet. Run pnpm db:seed, then reload the page." : null));
  }
  return <SessionContext.Provider value={{ user, users, api, actAs, refreshUsers }}>{children}</SessionContext.Provider>;
}

/** Where a person starts in a project, given what their role is for. */
export function projectHome({ projectId, roleKey, isProjectAdmin, permissions }: ProjectMembership): string {
  const view = isProjectAdmin || permissions.includes("plan:edit")
    ? "gantt"
    : roleKey === "product_owner" || permissions.includes("backlog:edit") ? "release-trains" : "my-work";
  return `/projects/${projectId}/${view}`;
}

export const homeOf = (user: CurrentUser): string =>
  user.isSystemAdmin ? "/sysadmin" : user.memberships[0] ? projectHome(user.memberships[0]) : "/";
