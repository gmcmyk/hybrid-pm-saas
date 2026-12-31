"use client";
import { X } from "lucide-react";
import { Notice } from "@/components/ui";

/** Says which cards moved although their Definition of Done was not met. Stays until it is closed or replaced. */
export function Warnings({ warnings, onClose }: { warnings: string[]; onClose: () => void }) {
  if (warnings.length === 0) return null;
  return (
    <div className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-xl shadow-lg">
      <Notice tone="amber" title="Moved, but not everything is done">
        <ul className="max-h-48 space-y-1 overflow-y-auto pr-8">{warnings.map((w) => <li key={w}>{w}.</li>)}</ul>
        <button type="button" aria-label="Close this warning" onClick={onClose} className="absolute top-2.5 right-3 grid size-7 place-items-center rounded-lg hover:bg-hover"><X aria-hidden className="size-4" /></button>
      </Notice>
    </div>
  );
}
