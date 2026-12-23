"use client";
import { useEffect } from "react";

/**
 * Lets people highlight text inside links and clickable rows. Dragging over a link selects its text
 * (links are not draggable, see globals.css), and the click that ends a selection does not open the link.
 */
export function SelectGuard() {
  useEffect(() => {
    let downX = 0, downY = 0;
    const down = (e: MouseEvent) => { downX = e.clientX; downY = e.clientY; };
    const click = (e: MouseEvent) => {
      if (e.button !== 0 || e.detail === 0) return; // keyboard "clicks" always go through
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) return;
      const t = e.target as Element | null;
      if (t?.closest?.("button, input, select, textarea, .url-btn")) return;
      const moved = Math.abs(e.clientX - downX) + Math.abs(e.clientY - downY) > 4;
      const inside = t && (sel.anchorNode && (t.contains(sel.anchorNode) || sel.anchorNode.contains?.(t)) || sel.containsNode(t, true));
      // a drag that selected text, or a double/triple click that selected a word or line
      if (inside && (moved || e.detail >= 2)) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener("mousedown", down, true);
    window.addEventListener("click", click, true);
    return () => { window.removeEventListener("mousedown", down, true); window.removeEventListener("click", click, true); };
  }, []);
  return null;
}
