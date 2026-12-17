"use client";
import Link from "next/link";
import { useEffect, useLayoutEffect, useState } from "react";
import { goBackTo, nameThisPage, onTrailChange, previousPage, syncTrail } from "@/lib/back-trail";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * The back button on a record page (a recording, an order, a customer, an ad...). It goes to the page you came
 * from, named by where it goes ("← Back to Live now"), and that page comes back as you left it. A page opened on its
 * own (a pasted link, a new tab) has nothing to go back to: the button then goes to `parent` if one is given,
 * otherwise it is not shown.
 * `here` names this page for the back button of whatever you open next from it.
 */
export function BackLink({ parent, here, className = "" }: { parent?: [label: string, href: string]; here: string; className?: string }) {
  const [prev, setPrev] = useState<{ label: string; url: string; step: number } | null>(null);
  useIsoLayoutEffect(() => {
    const read = () => {
      syncTrail();
      nameThisPage(here);
      const p = previousPage();
      setPrev(p ? { label: p.label || "the last page", url: p.url, step: p.step } : null);
    };
    read();
    return onTrailChange(read);
  }, [here]);
  const cls = `back-link btn btn-sm min-w-0 max-w-[24rem] shrink-0 gap-1 ${className}`;
  if (!prev) {
    if (!parent) return null;
    return <Link href={parent[1]} className={cls} title={`Go to ${parent[0]}`}><span aria-hidden>←</span><span className="truncate">{parent[0]}</span></Link>;
  }
  return (
    <a href={prev.url} className={cls} title={`Back to ${prev.label}`}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // new tab / window: a plain link
        e.preventDefault();
        goBackTo(prev.step);
      }}>
      <span aria-hidden>←</span><span className="truncate">Back to {prev.label}</span>
    </a>
  );
}
