"use client";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Chevron, Popover, useNarrow } from "./Popover";
import { TipCard } from "./Tip";

/** `hint` is a short second line always shown; `tip` is a longer explanation shown beside the option you point at. */
export type Option = { value: string; label: string; hint?: string; tip?: string };

/**
 * The dashboard's dropdown: a button that opens our own list (never the browser's). Works by mouse, touch and keyboard
 * (arrows, Home/End, type to jump, Enter to choose, Escape to close). Give it `name` to send its value with a form, or
 * `value` + `onChange` to control it. `search` adds a filter box for long lists.
 */
export function Select({ options, value, defaultValue, onChange, name, id, ariaLabel, prefix, className = "", search = false, placeholder = "Choose…", disabled = false, wide = false, display }: {
  options: Option[]; value?: string; defaultValue?: string; onChange?: (v: string) => void; name?: string; id?: string; ariaLabel: string;
  /** Small grey text before the chosen value, e.g. "Model". */
  prefix?: string; className?: string; search?: boolean; placeholder?: string; disabled?: boolean;
  /** Let long option text use a wider list instead of being cut off. */
  wide?: boolean;
  /** Text shown on the button instead of the chosen option's label (e.g. a shorter name). */
  display?: string;
}) {
  const uid = useId();
  const listId = `${uid}-list`;
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const hidden = useRef<HTMLInputElement>(null);
  const [inner, setInner] = useState(defaultValue ?? options[0]?.value ?? "");
  const current = value ?? inner;
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const typed = useRef({ text: "", at: 0 });
  const narrow = useNarrow();
  const [tipAt, setTipAt] = useState<{ top: number; left: number; right: number; bottom: number } | null>(null);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? options.filter((o) => o.label.toLowerCase().includes(t) || o.hint?.toLowerCase().includes(t)) : options;
  }, [options, q]);
  const selected = options.find((o) => o.value === current);

  const show = () => {
    if (disabled) return;
    setQ("");
    setActive(Math.max(0, options.findIndex((o) => o.value === current)));
    setOpen(true);
  };
  const hide = (refocus = true) => { setOpen(false); if (refocus) btn.current?.focus(); };
  const choose = (o: Option | undefined) => {
    if (!o) return;
    hide();
    if (o.value === current) return;
    if (value === undefined) setInner(o.value);
    onChange?.(o.value);
  };

  // A form's reset button should put the dropdown back too.
  useEffect(() => {
    const form = hidden.current?.form;
    if (!form) return;
    const reset = () => setInner(defaultValue ?? options[0]?.value ?? "");
    form.addEventListener("reset", reset);
    return () => form.removeEventListener("reset", reset);
  }, [defaultValue, options]);

  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, shown.length]);

  // The explanation card sits beside the list, level with the option you point at (mouse or arrow keys).
  const tip = open && !narrow ? shown[active]?.tip : undefined;
  useLayoutEffect(() => {
    if (!tip) { setTipAt(null); return; }
    const place = () => {
      const row = list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.getBoundingClientRect();
      const box = list.current?.parentElement?.getBoundingClientRect();
      if (!row || !box || !box.width) return;
      setTipAt((o) => (o && o.top === row.top && o.left === box.left && o.right === box.right ? o : { top: row.top, bottom: row.bottom, left: box.left, right: box.right }));
    };
    place();
    const raf = requestAnimationFrame(place); // the list is placed under its button one frame after it opens
    return () => cancelAnimationFrame(raf);
  }, [tip, active]);

  const onKey = (e: React.KeyboardEvent) => {
    const typing = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") { e.preventDefault(); show(); }
      else if (typing && !search) { show(); jump(e.key); }
      return;
    }
    const n = shown.length;
    const move = (i: number) => { e.preventDefault(); if (n) setActive(Math.max(0, Math.min(n - 1, i))); };
    if (e.key === "ArrowDown") move(active + 1);
    else if (e.key === "ArrowUp") move(active - 1);
    else if (e.key === "Home" && !search) move(0);
    else if (e.key === "End" && !search) move(n - 1);
    else if (e.key === "PageDown") move(active + 8);
    else if (e.key === "PageUp") move(active - 8);
    else if (e.key === "Enter" || (e.key === " " && !search)) { e.preventDefault(); choose(shown[active]); }
    else if (e.key === "Tab") hide(false);
    else if (typing && !search) { e.preventDefault(); jump(e.key); }
  };
  /** Type letters to jump to the option that starts with them. */
  const jump = (ch: string) => {
    const now = Date.now(), t = typed.current;
    t.text = now - t.at > 600 ? ch : t.text + ch;
    t.at = now;
    const needle = t.text.toLowerCase();
    const from = t.text.length === 1 ? active + 1 : active;
    for (let k = 0; k < options.length; k++) {
      const i = (from + k) % options.length;
      if (options[i].label.toLowerCase().startsWith(needle)) { setActive(i); return; }
    }
  };

  return (
    <>
      {name && <input ref={hidden} type="hidden" name={name} value={current} />}
      <button ref={btn} type="button" id={id} disabled={disabled} role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={listId} aria-label={ariaLabel}
        aria-activedescendant={open && !search && shown[active] ? `${uid}-o${active}` : undefined}
        aria-describedby={tip && tipAt ? `${uid}-tip` : undefined}
        className={`input ui-trigger ${open ? "open" : ""} ${className}`} onClick={() => (open ? hide() : show())} onKeyDown={onKey}>
        {prefix && <span className="muted ui-prefix">{prefix}</span>}
        <span className={`truncate ${selected ? "" : "muted"}`}>{display ?? selected?.label ?? placeholder}</span>
        <Chevron open={open} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} label={ariaLabel} role="presentation" trapFocus={false} matchWidth className={`ui-list-pop ${wide ? "wide" : ""}`}>
        {search && (
          <div className="ui-search">
            <input autoFocus className="input w-full" placeholder="Search…" aria-label={`Search ${ariaLabel}`} value={q} role="combobox" aria-expanded aria-controls={listId} aria-autocomplete="list"
              aria-activedescendant={shown[active] ? `${uid}-o${active}` : undefined}
              onChange={(e) => { setQ(e.target.value); setActive(0); }} onKeyDown={onKey} />
          </div>
        )}
        <div ref={list} id={listId} role="listbox" aria-label={ariaLabel} className="ui-list">
          {shown.map((o, i) => (
            <div key={o.value} id={`${uid}-o${i}`} data-i={i} role="option" aria-selected={o.value === current}
              className={`ui-option ${i === active ? "active" : ""} ${o.value === current ? "selected" : ""}`}
              onPointerDown={(e) => e.preventDefault()} onMouseMove={() => i !== active && setActive(i)} onClick={() => choose(o)}>
              <span className="min-w-0 flex-1">
                <span className="ui-option-label">{o.label}</span>
                {o.hint && <span className="ui-option-hint">{o.hint}</span>}
                {o.tip && narrow && <span className="ui-option-tip">{o.tip}</span>}
              </span>
              <Check on={o.value === current} />
            </div>
          ))}
          {!shown.length && <div className="muted px-3 py-2 text-sm">Nothing matches.</div>}
        </div>
      </Popover>
      {tip && tipAt && <TipCard id={`${uid}-tip`} at={tipAt} side="right"><b>{shown[active].label}</b>{tip}</TipCard>}
    </>
  );
}

export function Check({ on }: { on: boolean }) {
  return <svg className="ui-check" width="14" height="14" viewBox="0 0 14 14" aria-hidden style={{ visibility: on ? "visible" : "hidden" }}><path d="M2.5 7.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
