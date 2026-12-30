"use client";
import { Notice, PageHeader } from "@/components/ui";
import { useWorkspace } from "@/lib/workspace";
import { CoachWizard } from "@/components/views/CoachWizard";
import { ExcelImport } from "@/components/views/ExcelImport";

export default function OnboardingPage() {
  const { workspace, can } = useWorkspace();
  if (!can("plan:edit")) return <Notice tone="signal" title="Your role cannot change the plan">Ask a Project Admin for the permission to import and edit it.</Notice>;
  const hasPlan = workspace.milestones.length > 0;
  return (
    <>
      <PageHeader
        title={hasPlan ? "Add to the plan" : "Start the plan"}
        intro={hasPlan
          ? "Both ways add new rows. Codes that are already in the project are rejected, and nothing existing changes."
          : "Bring a finished plan in Excel, or build one in conversation. Both end up in the same place."}
      />
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <ExcelImport />
        <CoachWizard />
      </div>
    </>
  );
}
