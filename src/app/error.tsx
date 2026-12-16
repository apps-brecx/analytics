"use client";

// When a page fails to load (most often the database was briefly too busy and a report ran out of time), it is
// loaded again on its own, up to twice, while the grey loading boxes stay on screen. Only if it still fails is a
// short note with a Try again button shown, instead of the browser's bare "Application error" page.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

const TRIES = 2;
const key = () => `sa_page_retry:${typeof window === "undefined" ? "" : window.location.pathname + window.location.search}`;

export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  const [, start] = useTransition();
  const [gaveUp, setGaveUp] = useState(false);

  useEffect(() => {
    console.error("[page]", error.digest ?? "", error.message);
    let tries = 0;
    try { tries = Number(sessionStorage.getItem(key()) ?? 0); } catch { /* private mode */ }
    if (tries >= TRIES) { setGaveUp(true); return; }
    try { sessionStorage.setItem(key(), String(tries + 1)); } catch { /* private mode */ }
    const t = setTimeout(() => start(() => { router.refresh(); reset(); }), 1500 * (tries + 1));
    // A page that loads fine afterwards starts with a clean count.
    const clear = setTimeout(() => { try { sessionStorage.removeItem(key()); } catch { /* */ } }, 60_000);
    return () => { clearTimeout(t); clearTimeout(clear); };
  }, [error, reset, router]);

  if (!gaveUp) {
    return (
      <main className="space-y-4 px-4 py-4 sm:px-6" aria-busy="true" data-page-error="1">
        <span className="sr-only">Loading</span>
        <div className="h-7 w-48 rounded bg-[var(--surface-2)] animate-pulse" />
        <div className="h-64 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface-1)] animate-pulse" />
      </main>
    );
  }
  return (
    <main className="px-4 py-10 sm:px-6" data-page-error="1">
      <div className="card mx-auto max-w-md space-y-3 p-5 text-sm">
        <p className="font-medium">This page didn&apos;t load.</p>
        <div className="flex gap-2">
          <button className="btn" onClick={() => { try { sessionStorage.removeItem(key()); } catch { /* */ } start(() => { router.refresh(); reset(); }); }}>Try again</button>
          <Link className="btn" href="/">Home</Link>
        </div>
      </div>
    </main>
  );
}
