// Opens a replay link in an incognito window, at the shopper's screen size (as far as this screen allows).
const num = (v, d) => (Number.isFinite(v) && v > 0 && v < 10000 ? Math.round(v) : d);
chrome.runtime.onMessage.addListener((m, _from, reply) => {
  let url;
  try { url = new URL(m.url); } catch { reply({ ok: false }); return; }
  if (url.origin !== "https://syruvia.com" || !url.hash.startsWith("#sa_replay=")) { reply({ ok: false }); return; }
  const w = num(m.w, 1280), h = num(m.h, 800), phone = w < 600;
  const size = { width: Math.min(w + 16, num(m.sw, 1280)), height: Math.min(h + (phone ? 70 : 130), num(m.sh, 800)) };
  // a phone's page goes in a small window without tabs: ordinary windows can't be that narrow
  chrome.windows.create({ url: url.href, incognito: true, focused: true, type: phone ? "popup" : "normal", ...size })
    .then(() => reply({ ok: true }), () => reply({ ok: false }));
  return true;
});
