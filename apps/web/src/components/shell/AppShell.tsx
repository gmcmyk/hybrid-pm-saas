"use client";
import { usePathname } from "next/navigation";
import { type ReactNode, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { SessionProvider, useSession } from "@/lib/session";
import { WorkspacesProvider } from "@/lib/workspace";
import { AssistantProvider } from "../assistant/Assistant";
import { InteractiveTour } from "../tour/InteractiveTour";
import { Loading, Notice } from "../ui";
import { CommandMenu } from "./CommandMenu";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";

const SIDEBAR_KEY = "hybrid_pm_sidebar";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <SessionProvider
      fallback={(message) =>
        message ? (
          <main className="mx-auto max-w-2xl p-6"><Notice tone="signal" title="The app cannot start">{message}</Notice></main>
        ) : (
          <Loading label="Starting" />
        )
      }
    >
      <Suspense fallback={<Loading label="Starting" />}><Frame>{children}</Frame></Suspense>
    </SessionProvider>
  );
}

const DESKTOP = "(min-width: 64rem)";
const useIsDesktop = () => useSyncExternalStore(
  (notify) => {
    const query = window.matchMedia(DESKTOP);
    query.addEventListener("change", notify);
    return () => query.removeEventListener("change", notify);
  },
  () => window.matchMedia(DESKTOP).matches,
  () => true,
);

/** The two columns. On a small screen the sidebar slides over the page instead of sitting beside it. */
function Frame({ children }: { children: ReactNode }) {
  const { user } = useSession();
  const isDesktop = useIsDesktop();
  // The session only exists in the browser, so this never runs on the server.
  const [wide, setWide] = useState(() => localStorage.getItem(SIDEBAR_KEY) !== "closed");
  const [overlaid, setOverlaid] = useState(false);
  const [searching, setSearching] = useState(false);
  const [guideRequests, setGuideRequests] = useState(0);
  const [searchKeys] = useState(() => (/mac|iphone|ipad/i.test(navigator.userAgent) ? "⌘K" : "Ctrl K"));
  const pathname = usePathname();

  useEffect(() => setOverlaid(false), [pathname]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearching(true);
      }
      if (event.key === "Escape") setOverlaid(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  const toggle = () => {
    if (!isDesktop) return setOverlaid(false);
    localStorage.setItem(SIDEBAR_KEY, wide ? "closed" : "open");
    setWide(!wide);
  };
  const collapsed = isDesktop && !wide;

  return (
    <div style={{ "--sidebar": !isDesktop ? "0px" : wide ? "260px" : "56px" } as React.CSSProperties}>
      {/* Remounts for another user, so nothing one person loaded is shown to another. */}
      <WorkspacesProvider key={user.id}>
        <aside
          id="sidebar" aria-label="Sidebar" hidden={!isDesktop && !overlaid}
          className={`fixed inset-y-0 left-0 z-40 flex-col border-r border-line signage bg-paper transition-[width] duration-150 ${collapsed ? "w-[56px]" : "w-[260px]"} ${isDesktop || overlaid ? "flex" : ""}`}
        >
          <Sidebar
            collapsed={collapsed} onToggle={toggle} searchKeys={searchKeys}
            onSearch={() => { setOverlaid(false); setSearching(true); }}
            onGuide={() => { setOverlaid(false); setGuideRequests((n) => n + 1); }}
          />
        </aside>
        {!isDesktop && overlaid && <div aria-hidden onClick={() => setOverlaid(false)} className="fixed inset-0 z-35 bg-black/40" />}
        <div className="pl-(--sidebar) transition-[padding] duration-150">
          <AssistantProvider>
            <TopBar onMenu={isDesktop ? null : () => setOverlaid(true)} />
            {children}
          </AssistantProvider>
        </div>
        {searching && <CommandMenu onClose={() => setSearching(false)} />}
      </WorkspacesProvider>
      {/* Outside the part that remounts: the guide switches users while it is open. */}
      <InteractiveTour requests={guideRequests} />
    </div>
  );
}
