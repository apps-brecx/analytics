import { InfoTip } from "@/components/ui/InfoTip";
import type { TermKey } from "@/lib/glossary";

/**
 * A white panel with a title bar. Put a table straight inside for an edge-to-edge table, or use `pad` for other content.
 * `fill` is for Home's sections: the content follows the card's own width and spreads out when the card is taller than it needs.
 * `info` puts an info icon after the title explaining what the panel shows (a glossary key, or `infoText` for a one-off).
 */
export function Panel({ title, right, children, pad = false, fill = false, className = "", id, info, infoText }: { title: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; pad?: boolean; fill?: boolean; className?: string; id?: string; info?: TermKey; infoText?: React.ReactNode }) {
  return (
    <section id={id} className={`card flush min-w-0 ${className}`}>
      <div className="panel-head"><h2 className="section">{title}{(info || infoText) && <InfoTip term={info} text={infoText} label={typeof title === "string" ? title : undefined} />}</h2>{right && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">{right}</div>}</div>
      {pad ? <div className="panel-body">{children}</div> : <div className={fill ? "ov-body overflow-x-auto" : "overflow-x-auto"}>{children}</div>}
    </section>
  );
}
