"use client";
import { useEffect, useId, useRef, useState } from "react";
import { TipCard } from "./Tip";
import { GLOSSARY, type Term, type TermKey } from "@/lib/glossary";

type Box = { top: number; left: number; right: number; bottom: number };

/** The words inside the card: name, what it is, how it is worked out, where it comes from. */
export function TermBody({ t, extra }: { t: Term; extra?: React.ReactNode }) {
  return (
    <>
      <b>{t.label}</b>
      <span className="info-p">{t.what}</span>
      {t.how && <span className="info-p"><span className="info-k">How it&apos;s worked out: </span>{t.how}</span>}
      {extra && <span className="info-p">{extra}</span>}
      {t.from && <span className="info-p info-src">{t.from}</span>}
    </>
  );
}

/**
 * The small "i" next to a number's name. Hover or keyboard focus shows what the number is and how it is worked out;
 * a tap or click pins it open (for phones) until you tap elsewhere or press Escape.
 * Give `term` for the shared wording in lib/glossary.ts (so the same number reads the same everywhere),
 * or `text` for a one-off. `extra` adds a line to a glossary term, for details that depend on the page.
 * `corner` pins it to the top-right corner of the nearest card (give that card the class `has-corner`).
 */
export function InfoTip({ term, text, label, extra, className = "", corner = false }: { term?: TermKey; text?: React.ReactNode; label?: string; extra?: React.ReactNode; className?: string; corner?: boolean }) {
  const t = term ? GLOSSARY[term] : null;
  const name = label ?? t?.label ?? "this number";
  const host = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<Box | null>(null);
  const [pinned, setPinned] = useState(false);
  const id = useId();
  const place = () => { const r = host.current?.getBoundingClientRect(); if (r) setAt({ top: r.top, left: r.left, right: r.right, bottom: r.bottom }); };
  const close = () => { setPinned(false); setAt(null); };

  useEffect(() => {
    if (!pinned) return;
    const away = (e: Event) => { if (!host.current?.contains(e.target as Node)) close(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [pinned]);

  if (!t && !text) return null;
  return (
    <button
      ref={host}
      type="button"
      className={`info-tip ${corner ? "info-corner" : ""} ${className}`}
      aria-label={`What is ${name}?`}
      aria-expanded={pinned}
      aria-describedby={at ? id : undefined}
      onMouseEnter={place}
      onMouseLeave={() => { if (!pinned) setAt(null); }}
      onFocus={place}
      onBlur={() => { if (!pinned) setAt(null); }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); if (pinned) close(); else { place(); setPinned(true); } }}
    >
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
        <circle cx="6" cy="6" r="5.25" fill="none" stroke="currentColor" strokeWidth="1.1" />
        <circle cx="6" cy="3.6" r=".75" fill="currentColor" />
        <path d="M6 5.4v3.4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
      {at && <TipCard at={at} id={id} className="info-card">{t ? <TermBody t={t} extra={extra} /> : <>{label && <b>{label}</b>}{text}</>}</TipCard>}
    </button>
  );
}
