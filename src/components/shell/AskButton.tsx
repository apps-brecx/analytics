"use client";
import { NavIcon } from "./NavIcon";

/** Opens the question panel (components/chat/ChatPanel), which listens for this event. */
export function AskButton() {
  return (
    <button type="button" className="btn" onClick={() => window.dispatchEvent(new Event("ask:open"))}>
      <NavIcon name="ask" size={14} />Ask a question
    </button>
  );
}
