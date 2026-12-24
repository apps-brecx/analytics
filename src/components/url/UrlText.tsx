"use client";
import { useState } from "react";
import { fullUrl } from "@/lib/store-url";
import { fullAddress } from "@/lib/address-mask";

export async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* older browsers, or not allowed */ }
  try {
    const t = document.createElement("textarea");
    t.value = text; t.setAttribute("readonly", ""); t.style.position = "fixed"; t.style.opacity = "0";
    document.body.appendChild(t); t.select();
    const ok = document.execCommand("copy");
    t.remove();
    return ok;
  } catch { return false; }
}

const CopyIcon = () => <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 5.5V3.5a1.5 1.5 0 0 0-1.5-1.5H3.5A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5h2" /></svg>;
const OpenIcon = () => <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5M12 9.5V13a.5.5 0 0 1-.5.5H3a.5.5 0 0 1-.5-.5V4.5A.5.5 0 0 1 3 4h3.5" /></svg>;
const DoneIcon = () => <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m3 8.5 3 3 7-7" /></svg>;

/** Copy and open buttons for a web address. Safe inside a clickable row: they never trigger the row. */
export function UrlActions({ url, className = "" }: { url: string | null | undefined; className?: string }) {
  const full = fullUrl(url);
  const [done, setDone] = useState(false);
  if (!full) return null;
  const stop = (e: React.SyntheticEvent) => { e.stopPropagation(); };
  return (
    <span className={`url-acts ${className}`} onClick={stop} onKeyDown={stop}>
      <button type="button" className="url-btn" title={done ? "Copied" : `Copy ${full}`} aria-label="Copy web address"
        onClick={async (e) => { e.preventDefault(); e.stopPropagation(); if (await copyText(full)) { setDone(true); setTimeout(() => setDone(false), 1400); } }}>
        {done ? <DoneIcon /> : <CopyIcon />}
      </button>
      {/* a button, not a link: this often sits inside a clickable row, and links can't nest */}
      <button type="button" className="url-btn" title={`Open ${full} in a new tab`} aria-label="Open page in a new tab"
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); window.open(full, "_blank", "noopener,noreferrer"); }}>
        <OpenIcon />
      </button>
    </span>
  );
}

/**
 * A web address shown as plain text you can select, with copy and open buttons.
 * `url` may be a store path ("/products/x") or a full address. `label` replaces the shown text (the copy is still the full address).
 * `full` shows the whole address, scheme and all; otherwise store pages show their path only.
 */
export function UrlText({ url, label, full = false, className = "", empty = "/" }: { url: string | null | undefined; label?: React.ReactNode; full?: boolean; className?: string; empty?: string }) {
  const abs = fullUrl(url);
  if (!abs) return <span className={className}>{url || empty}</span>;
  const shown = label ?? (full ? abs : shortShown(abs));
  return (
    <span className={`url-text ${className}`}>
      <span className="url-sel">{shown}</span>
      <UrlActions url={abs} />
    </span>
  );
}

/** Store pages: path and query; other sites: host + path + query (no scheme). */
function shortShown(abs: string) {
  try {
    const u = new URL(abs);
    const rest = `${u.pathname}${u.search}${u.hash}`;
    return /(^|\.)syruvia\.com$/i.test(u.hostname) ? rest || "/" : `${u.hostname.replace(/^www\./, "")}${rest === "/" ? "" : rest}`;
  } catch { return abs; }
}

/** Beside a page's title: copies a link that opens this page on the dates and filters you see. The address bar leaves the dates out (lib/address-mask.ts).
 *  `wide`: a full button with words, for the phone's filters panel. */
export function CopyLink({ wide = false }: { wide?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className={wide ? "btn copy-wide md:hidden" : `title-star copy-link ${done ? "done" : ""}`} aria-label={done ? "Link copied" : "Copy link to this page"} title={done ? "Link copied" : "Copy a link to this page with these dates and filters"}
      onClick={async () => { if (await copyText(window.location.origin + fullAddress())) { setDone(true); setTimeout(() => setDone(false), 1600); } }}>
      {done ? <DoneIcon /> : <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"><path d="M6.7 9.3a2.6 2.6 0 0 0 3.7 0l2.3-2.3A2.6 2.6 0 0 0 9 3.3l-.9.9M9.3 6.7a2.6 2.6 0 0 0-3.7 0L3.3 9A2.6 2.6 0 0 0 7 12.7l.9-.9" /></svg>}
      {wide && (done ? "Link copied" : "Copy link to this page")}
    </button>
  );
}
