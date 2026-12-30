"use client";
/** Light, dark, or whatever the device uses. Kept in this browser. */
import { useSyncExternalStore } from "react";
import { THEME_KEY as KEY } from "./themeScript";

export const THEMES = { system: "Same as device", light: "Light", dark: "Dark" } as const;
export type Theme = keyof typeof THEMES;
const subscribe = (notify: () => void) => {
  window.addEventListener("hybrid-pm:theme", notify);
  return () => window.removeEventListener("hybrid-pm:theme", notify);
};
const read = (): Theme => {
  const stored = localStorage.getItem(KEY);
  return stored === "light" || stored === "dark" ? stored : "system";
};

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, read, () => "system" as const);
  const setTheme = (next: Theme) => {
    localStorage.setItem(KEY, next);
    window.dispatchEvent(new Event("hybrid-pm:theme"));
  };
  return { theme, setTheme };
}
