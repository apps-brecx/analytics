// On the dashboard only: passes a press of Replay on to background.js, and tells the page the helper is here.
const say = (data) => window.postMessage({ from: "sa-replay-helper", ...data }, location.origin);
window.addEventListener("message", (e) => {
  if (e.source !== window || e.origin !== location.origin || !e.data || e.data.to !== "sa-replay-helper") return;
  if (e.data.ask === "here") return say({ here: true });
  if (e.data.ask === "open") {
    try { chrome.runtime.sendMessage({ url: e.data.url, w: e.data.w, h: e.data.h, sw: screen.availWidth, sh: screen.availHeight }, (r) => say({ opened: !chrome.runtime.lastError && !!(r && r.ok), id: e.data.id })); }
    catch { say({ opened: false, id: e.data.id }); } // the helper was updated or removed since this page was opened
  }
});
