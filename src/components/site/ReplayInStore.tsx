"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Popover } from "@/components/ui/Popover";
import { copyText } from "@/components/url/UrlText";
import { recordedAt, replayLink, scenarioAt, type Scenario, type Scene } from "@/lib/site/scenario";
import type { RecEvent } from "@/lib/site/player-timeline";
import type { TimelineItem } from "./ReplayPlayer";

/** Chrome doesn't let any web page open an incognito window. The small helper in helper/replay-in-incognito
 *  does it for this page; without it, the link is copied to paste into one. */
const HELPER = "/app/syruvia-replay-helper.zip";

function useHelper() {
  const [here, setHere] = useState(false);
  useEffect(() => {
    const on = (e: MessageEvent) => { if (e.source === window && e.data?.from === "sa-replay-helper" && e.data.here) setHere(true); };
    window.addEventListener("message", on);
    window.postMessage({ to: "sa-replay-helper", ask: "here" }, window.location.origin);
    return () => window.removeEventListener("message", on);
  }, []);
  return here;
}

function openWithHelper(url: string, s: Scenario): Promise<boolean> {
  return new Promise((done) => {
    const id = Math.random().toString(36).slice(2);
    const end = (ok: boolean) => { clearTimeout(t); window.removeEventListener("message", on); done(ok); };
    const on = (e: MessageEvent) => { if (e.source === window && e.data?.from === "sa-replay-helper" && e.data.id === id) end(!!e.data.opened); };
    const t = setTimeout(() => end(false), 2500);
    window.addEventListener("message", on);
    window.postMessage({ to: "sa-replay-helper", ask: "open", id, url, w: s.w, h: s.h }, window.location.origin);
  });
}

function inWords(s: Scenario): string {
  const n = s.items.reduce((a, i) => a + i.q, 0);
  const cart = s.cart === "unknown" ? "an empty cart (theirs isn't known here)" : n ? `their ${n} item${n === 1 ? "" : "s"} in the cart` : "an empty cart";
  return `${s.path === "/checkout" ? "A new checkout" : s.path.split("?")[0]} with ${cart}${s.codes.length ? `, code ${s.codes.join(", ")}` : ""}${s.w ? `, ${s.w} × ${s.h} screen` : ""}`;
}

/** Under the step you clicked: opens the store the way this shopper had it just before that step. */
export function ReplayInStore({ item, scene, events }: { item: TimelineItem; scene: Scene; events: RecEvent[] | null }) {
  const helper = useHelper();
  const btn = useRef<HTMLAnchorElement>(null);
  const [help, setHelp] = useState<null | "copied" | "manual">(null);
  const [opened, setOpened] = useState(false);
  const { s, url } = useMemo(() => {
    // a page's own step: look at that page once it was drawn, not at the page before it
    const at = item.kind === "page" ? events?.find((e) => e.type === 2 && e.timestamp >= item.t && e.timestamp < item.t + 30_000)?.timestamp : undefined;
    const rec = events ? recordedAt(events, at != null ? at + 1 : item.t) : null;
    const sc = scenarioAt(scene, { t: item.t, kind: item.kind, label: item.label, checkout: item.kind === "checkout" || !!item.ck }, rec?.spot ?? null, rec?.items ?? null);
    return { s: sc, url: replayLink(sc) };
  }, [item, scene, events]);
  useEffect(() => { setHelp(null); setOpened(false); }, [item]);

  const press = async (e: React.MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return; // the browser's own ways of opening a link
    e.preventDefault();
    if (helper && (await openWithHelper(url, s))) { setHelp(null); setOpened(true); setTimeout(() => setOpened(false), 4000); return; }
    setHelp((await copyText(url)) ? "copied" : "manual");
  };
  const mac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
  return (
    <div className="rp-replay">
      {/* a real link, so right-click > "Open link in incognito window" works too */}
      <a ref={btn} href={url} className="btn" onClick={press} aria-haspopup={helper ? undefined : "dialog"}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" /></svg>
        Replay
      </a>
      <span className="muted min-w-0 text-xs">{opened ? "Opened in an incognito window" : inWords(s)}</span>
      <Popover open={!!help} onClose={() => setHelp(null)} anchor={btn} label="Open in incognito" className="rp-replay-pop">
        <div className="flex flex-col gap-3 text-sm">
          <div>
            <div className="font-semibold">{help === "copied" ? "Link copied" : "Open it in incognito"}</div>
            <p className="mt-1">{help === "copied" ? <>Press <b>{mac ? "⌘ Shift N" : "Ctrl Shift N"}</b> for an incognito window, then paste it in the address bar.</> : <>Right-click Replay and choose <b>Open link in incognito window</b>.</>}</p>
          </div>
          <div className="border-t border-[var(--border)] pt-3">
            <div className="font-semibold">Make it one click</div>
            <p className="mt-1">Chrome doesn&apos;t let a web page open incognito by itself. A small helper does it, once per computer:</p>
            <ol className="mt-1 list-decimal pl-5">
              <li><a className="link" href={HELPER} download>Download the helper</a> and unzip it.</li>
              <li>Open <span className="select-all font-medium">chrome://extensions</span> and turn on Developer mode.</li>
              <li>Click Load unpacked, pick the unzipped folder, then reload this page.</li>
            </ol>
          </div>
        </div>
      </Popover>
    </div>
  );
}
