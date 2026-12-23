"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Popover } from "../ui/Popover";

/** Android and desktop Chrome offer the install themselves; the page keeps the offer until someone presses our button. */
type Offer = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
type W = Window & { __installOffer?: Offer | null };
const EVENT = "sa:install";
const HIDE_KEY = "sa_install_hidden";
/** Runs before anything else on the page, because the browser can make its offer before the page's code has loaded. */
export const CATCH_OFFER = `addEventListener("beforeinstallprompt",function(e){e.preventDefault();window.__installOffer=e;dispatchEvent(new Event("${EVENT}"))});addEventListener("appinstalled",function(){window.__installOffer=null;dispatchEvent(new Event("${EVENT}"))});`;

const subscribe = (cb: () => void) => { window.addEventListener(EVENT, cb); return () => window.removeEventListener(EVENT, cb); };
const inApp = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

function useInstall() {
  const offer = useSyncExternalStore(subscribe, () => (window as W).__installOffer ?? null, () => null);
  const [installed, setInstalled] = useState(true); // until the browser says otherwise, so the button never flashes in the app
  useEffect(() => setInstalled(inApp()), []);
  const install = async () => {
    if (!offer) return false;
    await offer.prompt();
    const { outcome } = await offer.userChoice;
    (window as W).__installOffer = null; // an offer can be used once; the browser makes a new one
    window.dispatchEvent(new Event(EVENT));
    if (outcome === "accepted") setInstalled(true);
    return true;
  };
  return { installed, install };
}

/** The steps for phones whose browser has no install button of its own to press. */
function Steps() {
  const apple = isApple();
  const steps = apple
    ? [<>Open this page in <b>Safari</b>.</>, <>Tap the <b>Share</b> button <ShareIcon />.</>, <>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</>]
    : [<>Open this page in <b>Chrome</b>.</>, <>Tap the <b>⋮</b> menu at the top right.</>, <>Tap <b>Add to Home screen</b>, then <b>Install</b>.</>];
  return <ol className="app-steps">{steps.map((s, i) => <li key={i}><span className="app-step-n">{i + 1}</span><span>{s}</span></li>)}</ol>;
}

/** A line in the phone menu that puts the dashboard on the phone as an app. Not shown inside the app itself. */
export function InstallRow() {
  const { installed, install } = useInstall();
  const [steps, setSteps] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  if (installed) return null;
  return (
    <>
      <button ref={btn} type="button" className="pm-app" onClick={async () => { if (!(await install())) setSteps(true); }}>
        <AppIcon size={36} />
        <span className="min-w-0 flex-1"><b>Get the app</b><small>Opens full screen from your home screen</small></span>
        <span className="btn btn-primary">Install</span>
      </button>
      <Popover open={steps} onClose={() => setSteps(false)} anchor={btn} label="Get the app" className="ui-menu-pop"><Steps /></Popover>
    </>
  );
}

/** The same offer once at the top of Home on phones, until it is used or closed. */
export function InstallBanner() {
  const { installed, install } = useInstall();
  const [hidden, setHidden] = useState(true);
  const [steps, setSteps] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => { try { setHidden(localStorage.getItem(HIDE_KEY) === "1"); } catch { /* private mode: never shown */ } }, []);
  const hide = () => { setHidden(true); try { localStorage.setItem(HIDE_KEY, "1"); } catch { /* private mode */ } };
  if (installed || hidden) return null;
  return (
    <section className="app-banner md:hidden" aria-label="Get the app">
      <AppIcon size={40} />
      <span className="min-w-0 flex-1"><b>Get the app</b><small>Full screen, from your home screen</small></span>
      <button ref={btn} type="button" className="btn btn-primary" onClick={async () => { if (!(await install())) setSteps(true); }}>Install</button>
      <button type="button" className="ui-icon-btn" aria-label="Don't show this again" onClick={hide}><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden><path d="M4 4l8 8M12 4l-8 8" /></svg></button>
      <Popover open={steps} onClose={() => setSteps(false)} anchor={btn} label="Get the app" className="ui-menu-pop"><Steps /></Popover>
    </section>
  );
}

/** Starts the app's helper (public/sw.js), which shows a proper screen when the phone is offline. */
export function AppHelper() {
  useEffect(() => { if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {}); }, []);
  return null;
}

// eslint-disable-next-line @next/next/no-img-element
const AppIcon = ({ size }: { size: number }) => <img src="/icon-192.png" alt="" width={size} height={size} className="shrink-0" />;
const ShareIcon = () => <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="inline-block align-[-3px]"><path d="M8 10V1.8M5.2 4.4L8 1.6l2.8 2.8M5 6.5H3.5v8h9v-8H11" /></svg>;
