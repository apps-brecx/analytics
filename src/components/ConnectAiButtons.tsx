"use client";
import { useState } from "react";
import { copyText } from "@/components/url/UrlText";
import { CHATGPT_PAGE, claudeLink, cursorLink, vscodeLink } from "@/lib/mcp/links";

/** One button per AI app. Each opens the app with the address filled in, or as close to that as the app allows. */
export function ConnectAiButtons({ address }: { address: string }) {
  const [chatgpt, setChatgpt] = useState<"copied" | "blocked" | null>(null);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <a href={claudeLink(address)} target="_blank" rel="noreferrer" className="btn btn-primary">Connect Claude</a>
        <button type="button" className="btn" onClick={async () => {
          // Copied before the new tab takes the focus, or the browser refuses.
          setChatgpt((await copyText(address)) ? "copied" : "blocked");
          window.open(CHATGPT_PAGE, "_blank", "noopener,noreferrer");
        }}>Connect ChatGPT</button>
        <a href={cursorLink(address)} className="btn">Connect Cursor</a>
        <a href={vscodeLink(address)} className="btn">Connect VS Code</a>
      </div>
      {chatgpt && <p role="status" className="text-sm">{chatgpt === "copied" ? "Address copied." : "Copy the address below."} In ChatGPT press the plus button, then Add custom MCP server, paste it as the Server URL and choose OAuth.</p>}
    </div>
  );
}
