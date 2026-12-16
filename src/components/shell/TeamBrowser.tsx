"use client";
import { useEffect } from "react";

// Every browser signed in to this dashboard is a team browser: the store pixel (public/p.js) reads
// the _sa_staff cookie, shared across *.syruvia.com, and leaves that browser's store visits out of
// recordings and visit counts. "0" means the person chose to be counted like a shopper.
export const STAFF = "_sa_staff";
const MARKED = "sa_team_marked";

export function staffCookie(): string | null {
  const m = document.cookie.match(/(?:^|; )_sa_staff=([^;]*)/);
  return m ? m[1] : null;
}
export function setStaffCookie(v: "1" | "0") {
  const h = location.hostname;
  const domain = /(^|\.)syruvia\.com$/.test(h) ? "; domain=.syruvia.com" : "";
  const secure = location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${STAFF}=${v}; path=/; max-age=34128000; samesite=lax${domain}${secure}`;
}

/** Marks this browser as the team's (cookie, renewed on every page) and, every few hours, tells the
 *  server, which marks the browser's store visits so far. */
export function TeamBrowser({ signedIn }: { signedIn: boolean }) {
  useEffect(() => {
    if (!signedIn || staffCookie() === "0") return;
    setStaffCookie("1");
    let last = 0;
    try { last = Number(localStorage.getItem(MARKED) || 0); } catch { /* private mode */ }
    if (Date.now() - last < 6 * 3_600_000) return;
    fetch("/api/site/internal/me", { method: "POST" })
      .then((r) => { if (r.ok) try { localStorage.setItem(MARKED, String(Date.now())); } catch { /* ignore */ } })
      .catch(() => {});
  }, [signedIn]);
  return null;
}
