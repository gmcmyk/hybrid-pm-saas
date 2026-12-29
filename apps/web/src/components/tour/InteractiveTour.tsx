"use client";
import type { CurrentUser } from "@hybrid-pm/shared";
import { ArrowLeft, ArrowRight, HelpCircle, Lightbulb, Maximize2, X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { homeOf, useSession } from "@/lib/session";
import { Button, Dialog } from "../ui";
import { getTourSteps } from "./tourSteps";

const COMPLETED_KEY = "hybrid_pm_tour_completed";
/** Closing the guide without finishing it keeps it closed for the rest of the browser session. */
const SHOWN_KEY = "hybrid_pm_tour_shown";

/** The "Interactive Guide" button, the guide itself, and the bar that stays while you try a screen. */
export function InteractiveTour() {
  const { user, users, actAs } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const [mode, setMode] = useState<"closed" | "open" | "bar">("closed");
  const [index, setIndex] = useState(0);

  const projectId =
    /^\/projects\/([^/]+)/.exec(pathname)?.[1] ??
    user.memberships[0]?.projectId ??
    users.find((u) => u.memberships[0])?.memberships[0]?.projectId ??
    null;
  const steps = getTourSteps({ homeRoute: homeOf(user), projectId });
  const step = steps[index] ?? steps[0]!;
  const isLast = index === steps.length - 1;

  useEffect(() => {
    if (localStorage.getItem(COMPLETED_KEY) === "true" || sessionStorage.getItem(SHOWN_KEY)) return;
    sessionStorage.setItem(SHOWN_KEY, "true");
    setMode("open");
  }, []);

  const move = useCallback((by: number) => setIndex((i) => Math.min(Math.max(i + by, 0), 5)), []);
  const close = useCallback(() => setMode("closed"), []);
  const complete = () => {
    localStorage.setItem(COMPLETED_KEY, "true");
    setMode("closed");
  };

  // Escape is handled by the dialog itself.
  useEffect(() => {
    if (mode !== "open") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return; // Alt+Left is the browser's Back.
      if (event.key === "ArrowRight") move(1);
      if (event.key === "ArrowLeft") move(-1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, move]);

  // A screen the current user cannot open is shown as someone who can.
  const allowed = step.canOpen(user);
  const roleOf = (person: CurrentUser) => person.memberships.find((m) => m.projectId === projectId)?.roleName;
  const candidates = allowed ? [] : users.filter(step.canOpen);
  const standIn = candidates.find((person) => roleOf(person) === step.roleBadge) ?? candidates[0];
  const reachable = step.targetRoute !== null && (allowed || standIn !== undefined);
  const note =
    step.targetRoute === null ? "Create a project first. This screen belongs to one."
    : allowed ? null
    : standIn ? `${user.name} cannot open this screen, so Take Me There switches you to ${standIn.name}${standIn.isSystemAdmin ? "" : `, ${roleOf(standIn)}`}.`
    : "Your role cannot open this screen.";
  const takeMeThere = () => {
    if (!step.targetRoute) return;
    if (standIn) actAs(standIn.id);
    setMode("bar");
    router.push(step.targetRoute);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => { if (mode === "closed") setIndex(0); setMode("open"); }}
        className="flex min-h-9 items-center gap-2 rounded-[3px] bg-white px-3 font-bold text-ink hover:bg-rail-pale focus-visible:outline-white"
      >
        <HelpCircle aria-hidden className="size-4" /> Interactive Guide
      </button>

      {mode === "open" && (
        <Dialog
          title="Interactive Guide"
          onClose={close}
          footer={
            <>
              <Button onClick={() => move(-1)} disabled={index === 0} icon={<ArrowLeft aria-hidden className="size-4" />}>Previous</Button>
              {isLast
                ? <Button variant="primary" onClick={complete}>Finish Tour</Button>
                : <Button variant="primary" onClick={() => move(1)}>Next <ArrowRight aria-hidden className="size-4" /></Button>}
              <Button variant="quiet" className="ml-auto" onClick={complete}>Don&apos;t show again</Button>
            </>
          }
        >
          <nav aria-label="Steps" className="mb-5">
            <div className="h-1.5 bg-line"><div className="h-full bg-rail transition-[width]" style={{ width: `${((index + 1) / steps.length) * 100}%` }} /></div>
            <ol className="mt-3 flex flex-wrap gap-2">
              {steps.map((s, i) => (
                <li key={s.stepNumber}>
                  <button
                    type="button" onClick={() => setIndex(i)} title={s.title}
                    aria-label={`Step ${s.stepNumber}: ${s.title}`} aria-current={i === index ? "step" : undefined}
                    className={`grid h-9 min-w-11 place-items-center rounded-full border-2 border-ink px-3 font-bold aria-[current=step]:bg-ink aria-[current=step]:text-white ${i < index ? "bg-rail-pale" : "bg-sheet"}`}
                  >
                    {s.stepNumber}
                  </button>
                </li>
              ))}
            </ol>
          </nav>

          <div aria-live="polite">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h3 className="text-2xl">{step.title}</h3>
              <span className="rounded-[3px] bg-rail-pale px-2 py-0.5 text-sm font-bold">{step.roleBadge}</span>
            </div>
            <p className="mt-2 max-w-[75ch]">{step.plainEnglishSummary}</p>
          </div>

          <div className="mt-5 grid items-start gap-6 md:min-h-[26rem] md:grid-cols-2">
            {step.illustration}
            <div>
              <h4 className="mb-3 text-lg font-extrabold">What You Do</h4>
              <ol className="space-y-3">
                {step.bullets.map((bullet, i) => (
                  <li key={bullet} className="grid grid-cols-[2rem_minmax(0,1fr)]">
                    <span aria-hidden className="grid size-6 place-items-center rounded-full bg-ink text-sm font-bold text-white">{i + 1}</span>
                    {bullet}
                  </li>
                ))}
              </ol>
              <div className="mt-5 flex gap-3 border-l-4 border-clear bg-clear-pale px-4 py-3">
                <Lightbulb aria-hidden className="mt-0.5 size-5 shrink-0 text-clear" />
                <p><b>Pro Tip:</b> {step.proTip}</p>
              </div>
              <Button variant="primary" className="mt-5" disabled={!reachable} onClick={takeMeThere}>Take Me There →</Button>
              {note && <p className="mt-2 text-sm text-ink-soft">{note}</p>}
            </div>
          </div>
        </Dialog>
      )}

      {mode === "bar" && (
        <section
          data-tour-bar aria-label="Interactive Guide"
          onKeyDown={(event) => {
            if (event.key === "ArrowRight") move(1);
            if (event.key === "ArrowLeft") move(-1);
            if (event.key === "Escape") close();
          }}
          className="fixed inset-x-3 bottom-3 z-40 mx-auto max-w-4xl border-2 border-ink bg-sheet px-3 py-2 text-ink sm:px-4"
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <p aria-live="polite" className="min-w-0 flex-1 basis-52"><b>Step {step.stepNumber} of {steps.length}:</b> {step.title}</p>
            {pathname !== step.targetRoute && <Button variant="primary" disabled={!reachable} onClick={takeMeThere}>Take Me There →</Button>}
            <div className="flex">
              <BarButton label="Previous step" disabled={index === 0} onClick={() => move(-1)}><ArrowLeft aria-hidden className="size-5" /></BarButton>
              {!isLast && <BarButton label="Next step" onClick={() => move(1)}><ArrowRight aria-hidden className="size-5" /></BarButton>}
              <BarButton label="Open the full guide" onClick={() => setMode("open")}><Maximize2 aria-hidden className="size-5" /></BarButton>
              {!isLast && <BarButton label="Close the guide" onClick={close}><X aria-hidden className="size-5" /></BarButton>}
            </div>
            {isLast && <Button onClick={complete}>Finish Tour</Button>}
          </div>
          {pathname !== step.targetRoute && note && <p className="mt-1 text-sm text-ink-soft">{note}</p>}
        </section>
      )}
    </>
  );
}

function BarButton({ label, children, ...rest }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} {...rest} className="grid size-10 place-items-center rounded-[3px] hover:bg-rail-pale disabled:opacity-40 disabled:hover:bg-transparent">
      {children}
    </button>
  );
}
