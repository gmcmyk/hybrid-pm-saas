import { PageHeader } from "@/components/ui";
import { Board } from "@/components/views/Board";
import { TriageCard } from "@/components/views/Triage";

export default function MyWorkPage() {
  return (
    <>
      <PageHeader title="My work" />
      <TriageCard />
      <Board title="Board" startWith="mine" />
    </>
  );
}
