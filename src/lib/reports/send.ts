// Scheduled report emails and report alerts. Run by the live scheduler every few minutes (lib/live/scheduler.ts):
// a schedule sends once its hour has come in the store's time zone; an alert checks its number as new data arrives
// and emails once when it crosses the line (then waits for the number to come back before it can email again).
import { prisma } from "../db";
import { fmt, delta } from "../format";
import { sendMailMessage } from "../mailer";
import { addDayKey, presetRange, previousPeriod, todayKey, STORE_TZ, type Preset } from "../tz";
import { toEngine, type Block } from "./blocks";
import { METRIC } from "./catalog";
import { runReport } from "./engine";
import { blocksOf } from "./store";
import { toCsv, toView } from "./view";

const BASE = (process.env.APP_URL || "https://analytics.syruvia.com").replace(/\/$/, "");
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const PRESET_WORD: Record<string, string> = { yesterday: "Yesterday", "7d": "Last 7 days", "14d": "Last 14 days", "30d": "Last 30 days", mtd: "Month to date", qtd: "Quarter to date", ytd: "Year to date" };

async function channelsOr(list: string[]) {
  if (list.length) return list;
  return (await prisma.salesChannel.findMany({ where: { included: true }, select: { key: true } })).map((c) => c.key);
}

/** Store-time parts of now: day key, hour, weekday (1 = Monday) and day of month. */
function storeNow(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: STORE_TZ, hour: "numeric", hourCycle: "h23", weekday: "short", day: "numeric" }).formatToParts(now).map((x) => [x.type, x.value]));
  return { day: todayKey(now), hour: Number(p.hour), weekday: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday) + 1, date: Number(p.day) };
}

/** Is this schedule due now, and not yet sent for this slot? */
export function due(s: { every: string; day: number; hour: number; lastSentAt: Date | null }, now = new Date()): boolean {
  const t = storeNow(now);
  if (t.hour < s.hour) return false;
  if (s.every === "weekly" && t.weekday !== s.day) return false;
  if (s.every === "monthly" && t.date !== s.day) return false;
  if (!s.lastSentAt) return true;
  return todayKey(s.lastSentAt) !== t.day;
}

/** Build and send one scheduled email (or a test of it). */
export async function sendReportEmail(scheduleId: string, opt: { test?: boolean } = {}) {
  const s = await prisma.reportSchedule.findUnique({ where: { id: scheduleId }, include: { report: true } });
  if (!s || s.report.deletedAt) return;
  const range = presetRange(s.range as Preset);
  const compare = previousPeriod(range);
  const channels = await channelsOr(s.channels);
  const blocks = blocksOf(s.report.blocks);
  const parts: { html: string; text: string; csv: string }[] = [];
  for (const b of blocks) parts.push(await blockSummary(b, { range, compare, channels }));
  const when = PRESET_WORD[s.range] ?? s.range;
  const link = `${BASE}/reports/${s.report.id}?range=${encodeURIComponent(s.range)}`;
  const subject = `${opt.test ? "[Test] " : ""}${s.report.name}: ${when.toLowerCase()}`;
  const html = `<div style="font-family:Inter,Arial,sans-serif;color:#111;max-width:680px">
    <h2 style="margin:0 0 4px">${esc(s.report.name)}</h2><div style="color:#666;font-size:13px;margin-bottom:16px">${esc(when)} (${range.from} to ${range.to}), compared with ${compare.from} to ${compare.to}</div>
    ${parts.map((p) => p.html).join("")}
    <p style="margin-top:20px"><a href="${link}" style="color:#2563eb">Open the full report</a></p>
    <p style="color:#888;font-size:12px">Sent by Syruvia Analytics because of a schedule on this report. The report's maker can stop it from Share &gt; Email on a schedule.</p></div>`;
  const text = `${s.report.name}\n${when} (${range.from} to ${range.to})\n\n${parts.map((p) => p.text).join("\n")}\nOpen the full report: ${link}\n`;
  const attachments = s.format === "csv" ? [{ name: `${s.report.name.replace(/[^\w -]+/g, "")}.csv`, type: "text/csv", content: parts.map((p) => p.csv).filter(Boolean).join("\n\n") }] : [];
  try {
    await sendMailMessage({ to: s.to, subject, text, html, attachments });
    if (!opt.test) await prisma.reportSchedule.update({ where: { id: s.id }, data: { lastSentAt: new Date(), lastError: null } });
  } catch (e) {
    await prisma.reportSchedule.update({ where: { id: s.id }, data: { lastError: (e as Error).message.slice(0, 300) } });
    throw e;
  }
}

async function blockSummary(b: Block, ctx: { range: { from: string; to: string }; compare: { from: string; to: string }; channels: string[] }) {
  if (b.kind !== "chart" || !b.spec) {
    const t = b.text ?? "";
    return { html: b.kind === "heading" ? `<h3 style="margin:18px 0 6px">${esc(t)}</h3>` : `<p style="color:#444">${esc(t)}</p>`, text: `${t}\n`, csv: "" };
  }
  try {
    const res = await runReport(toEngine(b.spec), ctx);
    const v = toView(res);
    const title = b.spec.title || "Chart";
    const head = `<h3 style="margin:18px 0 6px;font-size:15px">${esc(title)}</h3>`;
    // Totals with change for each series (up to 8), then the top rows for breakdown charts.
    const rows = v.series.slice(0, 8).map((s) => {
      const d = delta(s.total ?? 0, s.prevTotal);
      return `<tr><td style="padding:3px 10px 3px 0">${esc(s.label)}</td><td style="padding:3px 10px;text-align:right;font-weight:600">${fmt(s.total, s.fmt)}</td><td style="padding:3px 0;text-align:right;color:${d == null ? "#888" : (d >= 0) === (s.good !== "down") ? "#15803d" : "#b91c1c"}">${d == null ? "" : `${d >= 0 ? "+" : ""}${(d * 100).toFixed(1)}%`}</td></tr>`;
    });
    let extra = "";
    if (res.across?.kind === "dim") {
      const s0 = v.series[0];
      extra = `<table style="border-collapse:collapse;font-size:13px;margin-top:6px">${v.labels.slice(0, 10).map((l, i) => `<tr><td style="padding:2px 10px 2px 0;color:#444">${esc(l)}</td><td style="text-align:right">${fmt(s0.values[i], s0.fmt)}</td></tr>`).join("")}</table>`;
    }
    const text = `${title}\n${v.series.slice(0, 8).map((s) => `  ${s.label}: ${fmt(s.total, s.fmt)}`).join("\n")}\n`;
    return { html: `${head}<table style="border-collapse:collapse;font-size:14px">${rows.join("")}</table>${extra}`, text, csv: `${title}\n${toCsv(v)}` };
  } catch (e) {
    return { html: `<p style="color:#b91c1c">${esc(b.spec.title)}: couldn't be worked out (${esc((e as Error).message)})</p>`, text: `${b.spec.title}: couldn't be worked out\n`, csv: "" };
  }
}

/** Value of an alert's number for one finished day. */
async function dayValue(metric: string, day: string, channels: string[]) {
  const r = await runReport({ metrics: [metric] }, { range: { from: day, to: day }, channels });
  return r.totals["*"]?.[metric] ?? null;
}

/** Check every alert against the last finished days; email once when one crosses its line. */
export async function checkAlerts(now = new Date()) {
  const alerts = await prisma.reportAlert.findMany({ include: { report: { select: { id: true, name: true, deletedAt: true } } } });
  const today = todayKey(now);
  let fired = 0;
  for (const a of alerts) {
    if (a.report.deletedAt || !METRIC.has(a.metric)) continue;
    const m = METRIC.get(a.metric)!;
    const channels = await channelsOr(a.channels);
    const days = Array.from({ length: a.days }, (_, i) => addDayKey(today, -1 - i));
    if (a.lastFiredAt && todayKey(a.lastFiredAt) === today) continue;
    const vals: (number | null)[] = [];
    for (const d of days) {
      if (a.op === "drop_pct") {
        const [v, before] = await Promise.all([dayValue(a.metric, d, channels), dayValue(a.metric, addDayKey(d, -7), channels)]);
        const ch = delta(v ?? 0, before);
        vals.push(ch == null ? null : -ch * 100);
      } else vals.push(await dayValue(a.metric, d, channels));
    }
    const hit = vals.every((v) => v != null && (a.op === "above" ? v > a.value : a.op === "below" ? v < a.value : v > a.value));
    if (!hit) {
      if (a.lastFiredAt) await prisma.reportAlert.update({ where: { id: a.id }, data: { lastFiredAt: null, lastValue: vals[0] } });
      continue;
    }
    if (a.lastFiredAt) continue; // already told; wait until it comes back over the line
    const latest = a.op === "drop_pct" ? `down ${vals[0]!.toFixed(1)}% vs the same day a week before` : fmt(vals[0], m.fmt);
    const rule = a.op === "drop_pct" ? `down by more than ${a.value}%` : `${a.op} ${fmt(a.value, m.fmt)}`;
    const span = a.days === 1 ? `yesterday (${days[0]})` : `${a.days} days in a row (${days.at(-1)} to ${days[0]})`;
    const link = `${BASE}/reports/${a.report.id}`;
    try {
      await sendMailMessage({
        to: a.to, subject: `Alert: ${m.label} is ${rule}`,
        text: `${m.label} was ${rule} ${span}. Latest: ${latest}.\n\nReport: ${a.report.name}\n${link}\n`,
        html: `<div style="font-family:Inter,Arial,sans-serif"><p><b>${esc(m.label)}</b> was ${esc(rule)} ${esc(span)}. Latest: <b>${esc(latest)}</b>.</p><p><a href="${link}">Open "${esc(a.report.name)}"</a></p><p style="color:#888;font-size:12px">You get this once; it can go off again after the number comes back.</p></div>`,
      });
      await prisma.reportAlert.update({ where: { id: a.id }, data: { lastFiredAt: now, lastValue: vals[0] } });
      fired++;
    } catch (e) { console.error("[reports] alert email failed", (e as Error).message); }
  }
  return { alerts: alerts.length, fired };
}

/** Send every schedule that is due. */
export async function sendDueReports(now = new Date()) {
  const list = await prisma.reportSchedule.findMany({ where: { report: { deletedAt: null } } });
  let sent = 0, failed = 0;
  for (const s of list) {
    if (!due(s, now)) continue;
    try { await sendReportEmail(s.id); sent++; } catch (e) { failed++; console.error("[reports] schedule email failed", (e as Error).message); }
  }
  // Reports and saved cards deleted more than 30 days ago are gone for good.
  await prisma.report.deleteMany({ where: { deletedAt: { lt: new Date(now.getTime() - 30 * 86_400_000) } } });
  await prisma.savedCard.deleteMany({ where: { deletedAt: { lt: new Date(now.getTime() - 30 * 86_400_000) } } });
  return { schedules: list.length, sent, failed };
}
