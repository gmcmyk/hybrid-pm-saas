"use client";
import Link from "next/link";
import { Notice, PageHeader } from "@/components/ui";
import { ExcelImport } from "@/components/views/ExcelImport";
import { useWorkspace } from "@/lib/workspace";

export default function ImportPage() {
  const { workspace: { project, milestones }, can } = useWorkspace();
  if (!can("plan:edit")) return <Notice tone="signal" title="Your role cannot change the plan">Ask a Project Admin for the permission to import and edit it.</Notice>;
  return (
    <>
      <PageHeader
        title={milestones.length > 0 ? "Add to the plan" : "Start the plan"}
        intro={milestones.length > 0 ? "New rows are added. Codes that are already in the project are rejected, and nothing existing changes." : "Bring a finished plan in Excel."}
      />
      <ExcelImport />
      <p className="mt-8">No workbook? <Link href={`/projects/new?project=${project.id}`} className="underline underline-offset-4">Draft the plan with the coach</Link>.</p>
    </>
  );
}
