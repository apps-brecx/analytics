"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { NavIcon } from "./NavIcon";
import { MAX_LABEL, isPin, type Group, type MyMenu, type MySection, type MySub } from "@/lib/side-menu";
import { resetSideMenu, saveSideMenu } from "@/app/actions/menu";
import { toSaved } from "@/lib/side-menu";

/** What is being dragged: a section in a group, or a page inside one section. */
type Drag = { group: Group; sec: number; sub?: number } | null;

const move = <T,>(list: T[], from: number, to: number) => { const out = [...list]; const [x] = out.splice(from, 1); out.splice(to, 0, x); return out; };

/**
 * Edit your own side menu, right in the menu: drag the handle (or use the arrows) to reorder sections and the pages
 * under them, click a name to rename it, the eye to hide or show it. Save keeps it for you only; Reset goes back
 * to the standard menu.
 */
export function MenuEditor({ start, onClose }: { start: MyMenu; onClose: () => void }) {
  const [m, setM] = useState<MyMenu>(() => {
    // Pinned reports are pinned and unpinned on the report itself.
    const own = (l: MySection[]) => l.map((s) => ({ ...s, subs: s.subs.filter((x) => !isPin(x.href)).map((x) => ({ ...x })) }));
    return { top: own(start.top), main: own(start.main), setup: own(start.setup) };
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const drag = useRef<Drag>(null);
  const [over, setOver] = useState<string | null>(null);
  const router = useRouter();

  const setGroup = (g: Group, f: (l: MySection[]) => MySection[]) => setM((x) => ({ ...x, [g]: f(x[g]) }));
  const setSec = (g: Group, i: number, f: (s: MySection) => MySection) => setGroup(g, (l) => l.map((s, j) => (j === i ? f(s) : s)));
  const setSub = (g: Group, i: number, k: number, f: (s: MySub) => MySub) => setSec(g, i, (s) => ({ ...s, subs: s.subs.map((x, j) => (j === k ? f(x) : x)) }));

  const drop = (g: Group, sec: number, sub?: number) => {
    const d = drag.current;
    drag.current = null;
    setOver(null);
    if (!d || d.group !== g) return;
    if (d.sub == null && sub == null && d.sec !== sec) setGroup(g, (l) => move(l, d.sec, sec));
    if (d.sub != null && sub != null && d.sec === sec && d.sub !== sub) setSec(g, sec, (s) => ({ ...s, subs: move(s.subs, d.sub!, sub) }));
  };

  const run = async (f: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(true); setError(null);
    try {
      const r = await f();
      if (!r.ok) { setError(r.error ?? "Not saved."); return; }
      onClose();
      router.refresh();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const Row = ({ g, i, k, item, icon }: { g: Group; i: number; k?: number; item: MySection | MySub; icon?: string }) => {
    const id = `${g}:${i}:${k ?? ""}`;
    const count = k == null ? m[g].length : m[g][i].subs.length;
    const pos = k ?? i;
    const shift = (by: number) => (k == null ? setGroup(g, (l) => move(l, i, i + by)) : setSec(g, i, (s) => ({ ...s, subs: move(s.subs, k, k + by) })));
    const update = (f: (x: MySection | MySub) => MySection | MySub) => (k == null ? setSec(g, i, (s) => f(s) as MySection) : setSub(g, i, k, (s) => f(s) as MySub));
    return (
      <div className={`me-row ${k != null ? "me-sub" : ""} ${item.hidden ? "off" : ""} ${over === id ? "over" : ""}`}
        onDragOver={(e) => { const d = drag.current; if (d && d.group === g && (k == null ? d.sub == null : d.sub != null && d.sec === i)) { e.preventDefault(); setOver(id); } }}
        onDragLeave={() => setOver((o) => (o === id ? null : o))}
        onDrop={(e) => { e.preventDefault(); drop(g, i, k); }}>
        <span className="me-grip" draggable title="Drag to move" aria-hidden
          onDragStart={(e) => { drag.current = { group: g, sec: i, sub: k }; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", id); }}
          onDragEnd={() => { drag.current = null; setOver(null); }}>⋮⋮</span>
        {icon && <NavIcon name={icon} />}
        <input className="me-name" value={item.label} maxLength={MAX_LABEL} aria-label={`Name for ${item.std}`} title={item.label !== item.std ? `Standard name: ${item.std}` : "Click to rename"}
          onChange={(e) => update((x) => ({ ...x, label: e.target.value }))}
          onBlur={(e) => { if (!e.target.value.trim()) update((x) => ({ ...x, label: x.std })); }} />
        <span className="me-btns">
          <button type="button" disabled={pos === 0} onClick={() => shift(-1)} aria-label={`Move ${item.label} up`} title="Move up">↑</button>
          <button type="button" disabled={pos === count - 1} onClick={() => shift(1)} aria-label={`Move ${item.label} down`} title="Move down">↓</button>
          <button type="button" onClick={() => update((x) => ({ ...x, hidden: !x.hidden }))} aria-pressed={item.hidden} aria-label={item.hidden ? `Show ${item.label}` : `Hide ${item.label}`} title={item.hidden ? "Hidden. Click to show" : "Hide"}>
            <Eye off={item.hidden} />
          </button>
        </span>
      </div>
    );
  };

  const list = (g: Group) => m[g].map((s, i) => (
    <div key={s.href} className="me-sec">
      {Row({ g, i, item: s, icon: s.icon })}
      {s.subs.length > 1 && !s.hidden && <div className="me-subs">{s.subs.map((x, k) => <div key={x.href}>{Row({ g, i, k, item: x })}</div>)}</div>}
    </div>
  ));

  return (
    <div className="me" role="region" aria-label="Edit menu">
      <p className="me-help">Drag ⋮⋮ or use the arrows to reorder. Click a name to rename it. The eye hides a page. Only you see these changes.</p>
      {list("top")}
      <div className="group">Menu</div>
      {list("main")}
      <div className="group">Bottom</div>
      {list("setup")}
      {error && <p className="me-err" role="alert">{error}</p>}
      <div className="me-foot">
        <button type="button" className="me-save" disabled={busy} onClick={() => run(() => saveSideMenu(toSaved(m)))}>{busy ? "Saving…" : "Save"}</button>
        <button type="button" className="me-cancel" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="me-reset" disabled={busy} onClick={() => run(resetSideMenu)} title="Back to the standard order, names and pages">Reset to standard</button>
      </div>
    </div>
  );
}

function Eye({ off }: { off: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden>
      <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" /><circle cx="8" cy="8" r="2" />
      {off && <path d="M2.5 13.5l11-11" />}
    </svg>
  );
}
