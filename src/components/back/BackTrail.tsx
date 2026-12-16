"use client";
import { useEffect, useLayoutEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { setNavLabels, syncTrail } from "@/lib/back-trail";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Keeps this tab's trail of pages up to date, so every back button knows the page you came from. In the page frame. */
export function BackTrail({ labels }: { labels: Record<string, string> }) {
  usePathname(); useSearchParams(); // re-render on every change of address
  setNavLabels(labels);
  useIsoLayoutEffect(() => { syncTrail(); });
  return null;
}
