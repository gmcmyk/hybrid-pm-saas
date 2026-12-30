/** Pinned views, kept in this browser. */
import { useSyncExternalStore } from "react";

export const PINS_KEY = "hybrid_pm_pinned_items";
export interface Pin {
  href: string;
  label: string;
  /** Pins are only shown to people who can open their project. */
  projectId: string;
}

const isPin = (value: unknown): value is Pin => {
  const pin = value as Partial<Pin> | null;
  return typeof pin === "object" && pin !== null && typeof pin.label === "string" && typeof pin.projectId === "string"
    && typeof pin.href === "string" && pin.href.startsWith("/projects/");
};

/** Reads stored pins. Anything unreadable is dropped. */
export function parsePins(stored: string | null): Pin[] {
  try {
    const value: unknown = JSON.parse(stored ?? "[]");
    return Array.isArray(value) ? value.filter(isPin) : [];
  } catch {
    return [];
  }
}

export const togglePin = (pins: readonly Pin[], pin: Pin): Pin[] =>
  pins.some((p) => p.href === pin.href) ? pins.filter((p) => p.href !== pin.href) : [...pins, pin];

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
};
const NONE: Pin[] = [];
let snapshot: { stored: string | null; pins: Pin[] } = { stored: null, pins: NONE };
const read = () => {
  const stored = localStorage.getItem(PINS_KEY);
  if (stored !== snapshot.stored) snapshot = { stored, pins: parsePins(stored) };
  return snapshot.pins;
};

export function usePins() {
  const pins = useSyncExternalStore(subscribe, read, () => NONE);
  const toggle = (pin: Pin) => {
    localStorage.setItem(PINS_KEY, JSON.stringify(togglePin(read(), pin)));
    for (const listener of listeners) listener();
  };
  return { pins, toggle };
}
