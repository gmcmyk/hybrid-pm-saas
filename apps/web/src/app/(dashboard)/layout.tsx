import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/AppShell";

/** Keeps the sidebar mounted across every page. */
export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
