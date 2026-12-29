"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "./apiClient";

/** Loads data when `load` changes. Reloading keeps the current data on screen. */
export function useResource<T>(load: () => Promise<T>) {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const request = ++latest.current;
    try {
      const data = await load();
      if (request === latest.current) setState({ data, error: null });
    } catch (error) {
      if (request === latest.current) setState((s) => ({ ...s, error: errorMessage(error) }));
    }
  }, [load]);
  useEffect(() => {
    setState({ data: null, error: null });
    void reload();
    return () => {
      latest.current++; // Ignores answers that arrive after the source changed.
    };
  }, [reload]);
  return { ...state, reload };
}

/** Runs one action at a time, tracking its progress and its error. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run };
}
