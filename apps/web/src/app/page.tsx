"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Empty, Loading } from "@/components/ui";
import { homeOf, useSession } from "@/lib/session";

/** Sends each person to the view their role is for. */
export default function HomePage() {
  const { user } = useSession();
  const router = useRouter();
  const home = homeOf(user);
  useEffect(() => {
    if (home !== "/") router.replace(home);
  }, [home, router]);
  if (home !== "/") return <Loading label="Opening your workspace" />;
  return (
    <main className="mx-auto max-w-3xl p-6">
      <Empty title="You are not on a project yet">Ask a Project Admin to invite {user.email}.</Empty>
    </main>
  );
}
