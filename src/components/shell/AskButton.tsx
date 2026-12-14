"use client";
import { NavIcon } from "./NavIcon";

/**
 * Opens the question panel (components/chat/ChatPanel), which listens for "ask:open".
 * The crosshair half starts picking a chart, table or row on the page ("ask:pick").
 */
export function AskButton() {
  return (
    <span className="ask-split" role="group" aria-label="Ask a question">
      <button type="button" className="btn btn-primary" onClick={() => window.dispatchEvent(new Event("ask:open"))}>
        <NavIcon name="ask" size={14} /><span className="hidden sm:inline">Ask a question</span>
      </button>
      <button type="button" className="btn btn-primary" title="Pick a chart, table or row on this page to ask about" aria-label="Pick something on this page to ask about"
        onClick={() => window.dispatchEvent(new Event("ask:pick"))}>
        <NavIcon name="pick" size={14} />
      </button>
    </span>
  );
}
