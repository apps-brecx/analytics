/** A white panel with a title bar. Put a table straight inside for an edge-to-edge table, or use `pad` for other content. */
export function Panel({ title, right, children, pad = false, className = "", id }: { title: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; pad?: boolean; className?: string; id?: string }) {
  return (
    <section id={id} className={`card flush min-w-0 ${className}`}>
      <div className="panel-head"><h2 className="section">{title}</h2>{right && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">{right}</div>}</div>
      {pad ? <div className="panel-body">{children}</div> : <div className="overflow-x-auto">{children}</div>}
    </section>
  );
}
