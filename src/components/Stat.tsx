import { InfoTip } from "@/components/ui/InfoTip";
import type { TermKey } from "@/lib/glossary";
import { VsLine, type Vs } from "@/components/Card";

/** "Organic search" or "73 days ago": words don't need the size of a headline number, and would wrap at it. */
export const hasWords = (v: React.ReactNode) => typeof v === "string" && /[a-z]{4}/i.test(v);

/**
 * A plain headline number. `info` names its explanation in lib/glossary.ts (or give `infoText` for a one-off);
 * `infoExtra` adds a page-specific line to the glossary wording. `vs` adds the change vs the comparison dates (see vs() in Card).
 */
export function Stat({ label, v, hint, info, infoText, infoExtra, vs }: { label: string; v: string; hint?: string; info?: TermKey; infoText?: React.ReactNode; infoExtra?: React.ReactNode; vs?: Vs }) {
  return (
    <div className={`card px-3.5 py-2.5 ${info || infoText ? "has-corner" : ""}`}>
      <div className="muted label-row text-xs"><span className="lbl">{label}</span>{(info || infoText) && <InfoTip corner term={info} text={infoText} label={info ? undefined : label} extra={infoExtra} />}</div>
      <div className="mt-0.5 kpi-v" data-words={hasWords(v) || undefined}>{v}</div>
      <VsLine c={vs} />
      {hint && <div className="muted text-xs">{hint}</div>}
    </div>
  );
}
