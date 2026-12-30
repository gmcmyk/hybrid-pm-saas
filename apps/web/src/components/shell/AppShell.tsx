"use client";
import { PanelLeft } from "lucide-react";
import { usePathname } from "next/navigation";
import { type ReactNode, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { SessionProvider, useSession } from "@/lib/session";
import { WorkspacesProvider } from "@/lib/workspace";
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
  const [docked, setDocked] = useState(() => localStorage.getItem(SIDEBAR_KEY) !== "closed");
  const [overlaid, setOverlaid] = useState(false);
  const [searching, setSearching] = useState(false);
  const [guideRequests, setGuideRequests] = useState(0);
  const [searchKeys] = useState(() => (/mac|iphone|ipad/i.test(navigator.userAgent) ? "⌘K" : "Ctrl K"));
  const pathname = usePathname();
  const isOpen = isDesktop ? docked : overlaid;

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
    if (!isDesktop) return setOverlaid(!overlaid);
    localStorage.setItem(SIDEBAR_KEY, docked ? "closed" : "open");
    setDocked(!docked);
  };
  const beside = isDesktop && docked;

  return (
    <div style={{ "--sidebar": beside ? "18rem" : "0rem" } as React.CSSProperties}>
      <button
        type="button" aria-expanded={isOpen} aria-controls="sidebar" onClick={toggle}
        aria-label={isOpen ? "Close the sidebar" : "Open the sidebar"} title={isOpen ? "Close the sidebar" : "Open the sidebar"}
        className="fixed top-2 left-3 z-50 grid size-10 place-items-center rounded-md hover:bg-rail-pale"
      >
        <PanelLeft aria-hidden className="size-5" />
      </button>
      {/* Remounts for another user, so nothing one person loaded is shown to another. */}
      <WorkspacesProvider key={user.id}>
        <aside id="sidebar" aria-label="Sidebar" hidden={!isOpen} className={`fixed inset-y-0 left-0 z-40 w-72 flex-col border-r border-line bg-siding ${isOpen ? "flex" : ""}`}>
          <Sidebar
            searchKeys={searchKeys} onSearch={() => { setOverlaid(false); setSearching(true); }}
            onGuide={() => { setOverlaid(false); setGuideRequests((n) => n + 1); }}
          />
        </aside>
        {!isDesktop && overlaid && <div aria-hidden onClick={() => setOverlaid(false)} className="fixed inset-0 z-35 bg-ink/45" />}
        <div className="pl-(--sidebar)">
          <TopBar hasSidebar={beside} />
          {children}
        </div>
        {searching && <CommandMenu onClose={() => setSearching(false)} />}
      </WorkspacesProvider>
      {/* Outside the part that remounts: the guide switches users while it is open. */}
      <InteractiveTour requests={guideRequests} />
    </div>
  );
}
