"use client";
import { CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert, X } from "lucide-react";
import { type ButtonHTMLAttributes, type ReactNode, useEffect, useId, useRef } from "react";

const BUTTONS = {
  primary: "bg-ink text-white hover:bg-rail disabled:bg-ink-soft",
  secondary: "border border-ink bg-sheet hover:bg-rail-pale disabled:border-line disabled:text-ink-soft",
  quiet: "underline underline-offset-4 decoration-line hover:decoration-ink disabled:text-ink-soft px-1!",
};

export function Button({
  variant = "secondary", busy = false, icon, children, className = "", disabled, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof BUTTONS; busy?: boolean; icon?: ReactNode }) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || busy}
      aria-busy={busy}
      className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-[3px] px-4 py-1.5 font-bold transition-colors disabled:cursor-not-allowed ${BUTTONS[variant]} ${className}`}
    >
      {busy ? <LoaderCircle aria-hidden className="size-4 shrink-0 animate-spin" /> : icon}
      {children}
    </button>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block font-bold">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-sm text-ink-soft">{hint}</span>}
    </label>
  );
}

const TONES = {
  signal: { box: "border-signal bg-signal-pale", Icon: CircleAlert },
  amber: { box: "border-amber bg-amber-pale", Icon: TriangleAlert },
  clear: { box: "border-clear bg-clear-pale", Icon: CircleCheck },
  info: { box: "border-rail bg-rail-pale", Icon: Info },
};

export function Notice({ tone, title, children }: { tone: keyof typeof TONES; title: string; children?: ReactNode }) {
  const { box, Icon } = TONES[tone];
  return (
    <div role={tone === "signal" ? "alert" : "status"} className={`flex gap-3 border-l-4 px-4 py-3 ${box}`}>
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-bold">{title}</p>
        {children && <div className="mt-0.5 break-words">{children}</div>}
      </div>
    </div>
  );
}

export function Loading({ label }: { label: string }) {
  return (
    <p role="status" className="flex items-center gap-2 p-6 text-ink-soft">
      <LoaderCircle aria-hidden className="size-5 animate-spin" /> {label}
    </p>
  );
}

/** An empty view that says what to do next. */
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="border-2 border-dashed border-line px-6 py-10">
      <h2 className="text-xl">{title}</h2>
      {children && <div className="mt-2 max-w-prose">{children}</div>}
    </div>
  );
}

/** A modal window, or a panel at the right edge. Built on <dialog> for focus and Escape handling. */
export function Dialog({
  title, side = false, onClose, children, footer,
}: { title: string; side?: boolean; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  const shape = side
    ? "ml-auto mr-0 my-0 h-dvh max-h-dvh w-[min(30rem,100vw)]"
    : "m-auto max-h-[90dvh] w-[min(64rem,calc(100vw-2rem))]";
  return (
    <dialog ref={ref} aria-labelledby={titleId} onClose={onClose} className={`max-w-none bg-sheet text-ink ${shape}`}>
      <div className={`flex flex-col ${side ? "h-full" : "max-h-[90dvh]"}`}>
        <header className="flex items-center justify-between gap-4 bg-ink px-5 py-3 text-white">
          <h2 id={titleId} className="text-xl">{title}</h2>
          <button type="button" aria-label="Close" onClick={() => ref.current?.close()} className="grid size-10 place-items-center rounded-[3px] hover:bg-rail focus-visible:outline-white">
            <X aria-hidden className="size-5" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
        {footer && <footer className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3">{footer}</footer>}
      </div>
    </dialog>
  );
}

/** Yellow plate, reserved for paid milestones. */
export function PaidPlate({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center rounded-[3px] bg-plate px-1.5 py-px text-sm font-extrabold text-ink">{children}</span>;
}

/** Badges come from the engine as "Blocks Paid Deliverable MS-2" or "Blocks Critical Path WF-2". */
export function ImpactBadge({ badge }: { badge: string }) {
  const words = badge.split(" ");
  const code = words.pop();
  const text = <span>{words.join(" ")} <span className="whitespace-nowrap">{code}</span></span>;
  if (badge.startsWith("Blocks Paid")) return <PaidPlate><span className="mr-1">$</span>{text}</PaidPlate>;
  return (
    <span className="inline-flex items-center gap-1 rounded-[3px] bg-signal px-1.5 py-px text-sm font-bold text-white">
      <TriangleAlert aria-hidden className="size-3.5 shrink-0" /> {text}
    </span>
  );
}

export function PageHeader({ title, intro, actions }: { title: string; intro?: string; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-3xl">{title}</h1>
        {intro && <p className="mt-1.5 max-w-[70ch] text-ink-soft">{intro}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}
