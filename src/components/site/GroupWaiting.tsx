"use client";
// Shown while a several-visits breakdown is being written: what it's doing, then the page reloads with the result.
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const STEPS = ["Reading each visit", "Going through the recordings and checkouts", "Looking for what they have in common", "Writing it up"];

export function GroupWaiting({ id, count }: { id: string; count: number }) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  useEffect(() => {
    const tick = setInterval(() => setStep((s) => Math.min(STEPS.length - 1, s + 1)), 9000);
    const poll = setInterval(async () => {
      try {
        const j = await (await fetch(`/api/site/analyze-group/${id}`, { cache: "no-store" })).json();
        if (j.status && j.status !== "running") router.refresh();
      } catch { /* keep waiting */ }
    }, 5000);
    return () => { clearInterval(tick); clearInterval(poll); };
  }, [id, router]);
  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-4 text-sm">
      <span className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-[var(--border-strong)] border-t-[var(--accent)]" aria-hidden />
      <span className="font-medium">{STEPS[step]}…</span>
      <span className="muted ml-auto text-xs">Usually under {count > 10 ? "2 minutes" : "a minute"}. You can leave this page; it will be here when you come back.</span>
    </div>
  );
}
