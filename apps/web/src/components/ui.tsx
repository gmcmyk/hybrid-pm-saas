"use client";
import type { WorkItemType } from "@hybrid-pm/shared";
import { CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert, X } from "lucide-react";
import { type ButtonHTMLAttributes, type ReactNode, useEffect, useId, useRef } from "react";
import { ITEM_TYPES, TYPE_COLORS } from "@/lib/format";

const BUTTONS = {
  primary: "bg-rail text-on-ink hover:opacity-85 disabled:opacity-40",
  secondary: "border border-line bg-sheet hover:bg-hover disabled:border-line disabled:text-ink-soft",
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
      className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-3.5 py-1 font-medium transition-colors disabled:cursor-not-allowed ${BUTTONS[variant]} ${className}`}
    >
      {busy ? <LoaderCircle aria-hidden className="size-4 shrink-0 animate-spin" /> : icon}
      {children}
    </button>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block font-semibold">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-sm text-ink-soft">{hint}</span>}
    </label>
  );
}

const TONES = {
  signal: { box: "bg-signal-pale", Icon: CircleAlert },
  amber: { box: "bg-amber-pale", Icon: TriangleAlert },
  clear: { box: "bg-clear-pale", Icon: CircleCheck },
  info: { box: "bg-rail-pale", Icon: Info },
};

export function Notice({ tone, title, children }: { tone: keyof typeof TONES; title: string; children?: ReactNode }) {
  const { box, Icon } = TONES[tone];
  return (
    <div role={tone === "signal" ? "alert" : "status"} className={`flex gap-3 rounded-xl px-4 py-3 ${box}`}>
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{title}</p>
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
    <div className="border-y border-line py-8">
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
    ? "ml-auto mr-0 my-0 border-l border-line h-dvh max-h-dvh w-[min(30rem,100vw)]"
    : "m-auto max-h-[90dvh] rounded-2xl border border-line w-[min(64rem,calc(100vw-2rem))]";
  return (
    <dialog ref={ref} aria-labelledby={titleId} onClose={onClose} className={`max-w-none bg-sheet text-ink ${shape}`}>
      <div className={`flex flex-col ${side ? "h-full" : "max-h-[90dvh]"}`}>
        <header className="flex items-center justify-between gap-4 border-b border-line px-5 py-3">
          <h2 id={titleId} className="text-xl">{title}</h2>
          <button type="button" aria-label="Close" onClick={() => ref.current?.close()} className="grid size-10 place-items-center rounded-lg hover:bg-hover">
            <X aria-hidden className="size-5" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
        {footer && <footer className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3">{footer}</footer>}
      </div>
    </dialog>
  );
}

/** A kind of work, marked with a station in its line colour. */
export function TypeMark({ type }: { type: WorkItemType }) {
  return <span className={`font-medium whitespace-nowrap ${TYPE_COLORS[type]}`}><span aria-hidden className="mr-1.5 inline-block size-2.5 rounded-full border-2 border-current" />{ITEM_TYPES[type]}</span>;
}

/** Yellow plate, reserved for paid milestones. */
export function PaidPlate({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center rounded-md bg-plate px-1.5 text-[13px] font-medium text-plate-ink">{children}</span>;
}

export function PageHeader({ title, intro, actions }: { title: string; intro?: string; actions?: ReactNode }) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-[26px]">{title}</h1>
        {intro && <p className="mt-1.5 max-w-[70ch] text-ink-soft">{intro}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

/** Reading width for most pages, and a wider one for boards, timelines and tables. */
export function Canvas({ wide = false, children }: { wide?: boolean; children: ReactNode }) {
  return <main className={`mx-auto w-full ${wide ? "max-w-[1120px] px-4 py-8 sm:px-8" : "max-w-[760px] px-6 py-12 md:py-16"}`}>{children}</main>;
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="mb-1 text-[13.5px] font-medium text-ink-soft">{children}</h2>;
}
