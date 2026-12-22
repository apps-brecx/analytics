"use client";
// Share a report: with the team or named people, by a read-only link, by email on a schedule, and alerts.
import React, { useEffect, useState } from "react";
import { Select } from "@/components/ui/Select";
import { METRIC } from "@/lib/reports/catalog";
import { blockMetrics } from "@/lib/reports/blocks";
import type { Person, ReportFull } from "@/lib/reports/store";
import { addAlert, addSchedule, removeAlert, removeSchedule, sendScheduleNow, setLink, setSharing, teamForSharing } from "@/app/actions/reports";
import { useReports } from "./ctx";
import { Modal, Toggle, say } from "./bits";

type Tab = "people" | "link" | "email" | "alerts";
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const hourLabel = (h: number) => `${h % 12 || 12}:00 ${h < 12 ? "AM" : "PM"}`;
const RANGES = [["yesterday", "Yesterday"], ["7d", "Last 7 days"], ["14d", "Last 14 days"], ["30d", "Last 30 days"], ["mtd", "Month to date"], ["qtd", "Quarter to date"], ["ytd", "Year to date"]] as const;

export function ShareDialog({ report, onClose }: { report: ReportFull; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("people");
  return (<Modal title={`Share "${report.name}"`} onClose={onClose} wide>
    <div className="tabs rb-tabs" role="tablist">{([["people", "People"], ["link", "Link"], ["email", "Email on a schedule"], ["alerts", "Alerts"]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={`tab ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>{l}</button>)}</div>
    <div className="panel-body space-y-3">
      {tab === "people" && <PeopleTab report={report} />}
      {tab === "link" && <LinkTab report={report} />}
      {tab === "email" && <ScheduleTab report={report} />}
      {tab === "alerts" && <AlertsTab report={report} />}
    </div>
    <div className="rb-mfoot"><button className="btn btn-primary" onClick={onClose}>Done</button></div>
  </Modal>);
}

function PeopleTab({ report }: { report: ReportFull }) {
  const [team, setTeam] = useState(report.team);
  const [people, setPeople] = useState<Person[]>(report.people);
  const [all, setAll] = useState<{ id: string; name: string }[] | null>(null);
  const [me, setMe] = useState<string | null>(null);
  useEffect(() => { teamForSharing().then((r) => { if (r.ok) { setAll(r.people); setMe(r.me); } else say(r.error); }); }, []);
  const savePeople = async (next: Person[]) => { const before = people; setPeople(next); const r = await setSharing(report.id, { people: next }); if (!r.ok) { setPeople(before); say(r.error); } };
  return (<>
    <div className="rb-row"><div className="flex-1"><b>Everyone who can open the dashboard</b><div className="muted text-xs">Your team, and anyone who can open the dashboard while sign-in isn&apos;t required</div></div>
      <Select ariaLabel="Team access" value={team} onChange={async (v) => { setTeam(v); const r = await setSharing(report.id, { team: v }); if (!r.ok) say(r.error); }} options={[{ value: "none", label: "No access" }, { value: "view", label: "Can view" }, { value: "edit", label: "Can edit" }]} /></div>
    {people.map((p) => <div key={p.id} className="rb-row"><div className="flex-1">{p.name}</div>
      <Select ariaLabel={`${p.name} access`} value={p.role} onChange={(v) => savePeople(v === "remove" ? people.filter((y) => y.id !== p.id) : people.map((y) => (y.id === p.id ? { ...y, role: v as Person["role"] } : y)))} options={[{ value: "view", label: "Can view" }, { value: "edit", label: "Can edit" }, { value: "remove", label: "Remove" }]} /></div>)}
    {all == null ? <div className="rb-skel" style={{ height: 32 }} /> : all.filter((u) => u.id !== me && !people.some((p) => p.id === u.id)).length ? (
      <div className="rb-row"><Select ariaLabel="Add a person" placeholder="Add a person…" value="" onChange={(v) => { const u = all.find((x) => x.id === v); if (u) savePeople([...people, { id: u.id, name: u.name, role: "view" }]); }} options={all.filter((u) => u.id !== me && !people.some((p) => p.id === u.id)).map((u) => ({ value: u.id, label: u.name }))} />
        <span className="muted text-xs">People come from Settings &gt; People. Shopper names and emails stay hidden from anyone who can&apos;t see them already.</span></div>
    ) : <div className="muted text-xs">To share with one person by name, add them in Settings &gt; People first. They see it once they sign in.</div>}
  </>);
}

function LinkTab({ report }: { report: ReportFull }) {
  const [token, setToken] = useState(report.linkToken);
  const [pw, setPw] = useState("");
  const [hasPw, setHasPw] = useState(report.linkHasPassword);
  const [exp, setExp] = useState<string>(report.linkExpires ? "keep" : "never");
  const link = token && typeof window !== "undefined" ? `${location.origin}/r/${token}` : "";
  const turn = async (on: boolean) => { const r = await setLink(report.id, { on }); if (r.ok) { setToken(r.token); if (!on) setHasPw(false); } else say(r.error); };
  return (<>
    <Toggle on={!!token} set={turn} label={<b>Anyone with the link can view</b>} />
    <div className="muted text-xs">For someone outside the team, like an agency or a partner. The link shows the report&apos;s charts and tables only (never single orders or shoppers), can&apos;t change anything, and follows the dates the viewer picks.</div>
    {token && <>
      <div className="rb-row"><input className="input flex-1" readOnly value={link} onFocus={(e) => e.currentTarget.select()} /><button className="btn" onClick={() => { navigator.clipboard?.writeText(link).then(() => say("Link copied.")); }}>Copy link</button></div>
      <div className="rb-row">
        <label className="rb-field flex-1">Password {hasPw ? "(set)" : "(optional)"}<span className="flex gap-2"><input className="input flex-1" type="password" value={pw} placeholder={hasPw ? "Type a new one to change it" : "No password"} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
          <button className="btn btn-sm" disabled={!pw} onClick={async () => { const r = await setLink(report.id, { on: true, password: pw }); if (r.ok) { setHasPw(true); setPw(""); say("Password set. Send it separately from the link."); } else say(r.error); }}>Set</button>
          {hasPw && <button className="btn btn-sm" onClick={async () => { const r = await setLink(report.id, { on: true, password: null }); if (r.ok) { setHasPw(false); say("Password removed."); } else say(r.error); }}>Remove</button>}</span></label>
        <label className="rb-field">Link stops working<Select ariaLabel="Expiry" value={exp} onChange={async (v) => { setExp(v); if (v === "keep") return; const r = await setLink(report.id, { on: true, expiresDays: v === "never" ? null : Number(v) }); if (!r.ok) say(r.error); else say(v === "never" ? "The link doesn't run out." : `The link stops working in ${v} days.`); }}
          options={[...(report.linkExpires ? [{ value: "keep", label: `On ${new Date(report.linkExpires).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` }] : []), { value: "never", label: "Never" }, { value: "7", label: "In 7 days" }, { value: "30", label: "In 30 days" }, { value: "90", label: "In 90 days" }]} /></label>
      </div>
      <div className="muted text-xs">Turning the link off and on again makes a new address; the old one stops working.</div>
    </>}
  </>);
}

function ScheduleTab({ report }: { report: ReportFull }) {
  const { ctx } = useReports();
  const [list, setList] = useState(report.scheduleList);
  const [d, setD] = useState({ every: "weekly", day: 1, hour: 8, to: "me", format: "summary", range: "7d" });
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    const r = await addSchedule(report.id, { ...d, channels: ctx.channels });
    setBusy(false);
    if (!r.ok) { say(r.error); return; }
    say("Scheduled. It's sent from the mailbox set up for sign-in codes.");
    setList([...list, { id: `new${Date.now()}`, ...d, to: d.to.split(/[,\s]+/), lastSentAt: null, lastError: null }]);
  };
  return (<>
    {list.map((s) => <div key={s.id} className="rb-row rb-listrow"><div className="flex-1"><b>{s.every === "daily" ? "Every day" : s.every === "weekly" ? `Every ${DAYS[s.day - 1]}` : `Monthly on day ${s.day}`} at {hourLabel(s.hour)}</b>
      <div className="muted text-xs">{RANGES.find((r) => r[0] === s.range)?.[1] ?? s.range} · {s.format === "csv" ? "summary + CSV attached" : "summary + link"}{s.to.length ? ` · to ${s.to.join(", ")}` : ""}{s.lastSentAt ? ` · last sent ${new Date(s.lastSentAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}</div>
      {s.lastError && <div className="rb-err text-xs">Last try failed: {s.lastError}</div>}</div>
      {!s.id.startsWith("new") && <button className="btn btn-sm" onClick={async () => { const r = await sendScheduleNow(report.id, s.id); say(r.ok ? "Test sent. Check the inbox." : r.error); }}>Send a test</button>}
      <button className="ui-link" onClick={async () => { const r = await removeSchedule(report.id, s.id); if (r.ok) setList(list.filter((y) => y.id !== s.id)); else say(r.error); }}>Stop</button></div>)}
    <div className="rb-form">
      <label className="rb-field">How often<Select ariaLabel="How often" value={d.every} onChange={(v) => setD({ ...d, every: v })} options={[{ value: "daily", label: "Every day" }, { value: "weekly", label: "Every week" }, { value: "monthly", label: "Every month" }]} /></label>
      {d.every === "weekly" && <label className="rb-field">Day<Select ariaLabel="Day" value={String(d.day)} onChange={(v) => setD({ ...d, day: Number(v) })} options={DAYS.map((v, i) => ({ value: String(i + 1), label: v }))} /></label>}
      {d.every === "monthly" && <label className="rb-field">Day of the month<Select ariaLabel="Day of the month" value={String(d.day)} onChange={(v) => setD({ ...d, day: Number(v) })} options={Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} /></label>}
      <label className="rb-field">Time (New York)<Select ariaLabel="Time" value={String(d.hour)} onChange={(v) => setD({ ...d, hour: Number(v) })} options={[6, 7, 8, 9, 10, 12, 15, 17, 20].map((h) => ({ value: String(h), label: hourLabel(h) }))} /></label>
      <label className="rb-field">Dates in the email<Select ariaLabel="Dates" value={d.range} onChange={(v) => setD({ ...d, range: v })} options={RANGES.map(([value, label]) => ({ value, label }))} /></label>
      <label className="rb-field">What&apos;s in it<Select ariaLabel="Format" value={d.format} onChange={(v) => setD({ ...d, format: v })} options={[{ value: "summary", label: "Summary + link" }, { value: "csv", label: "Summary + CSV attached" }]} /></label>
      <label className="rb-field rb-wide">Send to<input className="input" value={d.to} onChange={(e) => setD({ ...d, to: e.target.value })} placeholder="me, or email addresses with commas" /></label>
    </div>
    <div className="flex flex-wrap items-center gap-2"><button className="btn btn-primary" disabled={busy} onClick={add}>Add schedule</button><span className="muted text-xs">Uses the sales channels picked at the top now. Numbers are worked out fresh when it sends.</span></div>
  </>);
}

function AlertsTab({ report }: { report: ReportFull }) {
  const { ctx } = useReports();
  const [list, setList] = useState(report.alertList);
  const nums = blockMetrics(report.blocks);
  const opts = (nums.length ? nums : ["netSales", "orders", "roas"]).filter((k) => METRIC.has(k)).map((k) => ({ value: k, label: METRIC.get(k)!.label }));
  const [d, setD] = useState({ metric: opts[0]?.value ?? "netSales", op: "below", value: "", days: 1, to: "me" });
  const m = METRIC.get(d.metric);
  const unit = d.op === "drop_pct" ? "%" : m?.fmt === "money" ? "$" : m?.fmt === "pct" ? "% (e.g. 2.5)" : m?.fmt === "ratio" ? "x" : "";
  const shown = (a: { metric: string; op: string; value: number }) => { const mm = METRIC.get(a.metric); if (a.op === "drop_pct") return `${mm?.label} down by more than ${a.value}% vs a week before`; const v = mm?.fmt === "money" ? `$${a.value}` : mm?.fmt === "pct" ? `${(a.value * 100).toFixed(1)}%` : mm?.fmt === "ratio" ? `${a.value}x` : String(a.value); return `${mm?.label} ${a.op} ${v}`; };
  const add = async () => {
    const raw = Number(d.value);
    if (!Number.isFinite(raw) || d.value === "") { say("Type the value to watch for."); return; }
    const value = d.op !== "drop_pct" && m?.fmt === "pct" ? raw / 100 : raw;
    const r = await addAlert(report.id, { metric: d.metric, op: d.op, value, days: d.days, to: d.to, channels: ctx.channels });
    if (!r.ok) { say(r.error); return; }
    say("Alert added. It's checked as new data comes in.");
    setList([...list, { id: `new${Date.now()}`, metric: d.metric, op: d.op, value, days: d.days, to: [d.to], lastFiredAt: null }]);
  };
  return (<>
    <div className="muted text-xs">Get an email when a number crosses a line, checked on each finished day as new data comes in. You get one email, and it can go off again once the number comes back.</div>
    {list.map((a) => <div key={a.id} className="rb-row rb-listrow"><div className="flex-1"><b>{shown(a)}</b><div className="muted text-xs">For {a.days} day{a.days === 1 ? "" : "s"} in a row{a.to.length ? ` · email ${a.to.join(", ")}` : ""}{a.lastFiredAt ? ` · went off ${new Date(a.lastFiredAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}</div></div>
      <button className="ui-link" onClick={async () => { const r = await removeAlert(report.id, a.id); if (r.ok) setList(list.filter((y) => y.id !== a.id)); else say(r.error); }}>Remove</button></div>)}
    <div className="rb-form">
      <label className="rb-field">When<Select ariaLabel="Number" value={d.metric} onChange={(v) => setD({ ...d, metric: v })} options={opts} search /></label>
      <label className="rb-field">Is<Select ariaLabel="Above or below" value={d.op} onChange={(v) => setD({ ...d, op: v })} options={[{ value: "below", label: "Below" }, { value: "above", label: "Above" }, { value: "drop_pct", label: "Down by more than %" }]} /></label>
      <label className="rb-field">Value {unit && <span className="muted">({unit})</span>}<input className="input" inputMode="decimal" value={d.value} onChange={(e) => setD({ ...d, value: e.target.value })} /></label>
      <label className="rb-field">For<Select ariaLabel="Days in a row" value={String(d.days)} onChange={(v) => setD({ ...d, days: Number(v) })} options={[1, 2, 3, 7].map((v) => ({ value: String(v), label: `${v} day${v === 1 ? "" : "s"} in a row` }))} /></label>
      <label className="rb-field rb-wide">Email<input className="input" value={d.to} onChange={(e) => setD({ ...d, to: e.target.value })} placeholder="me, or email addresses with commas" /></label>
    </div>
    <button className="btn btn-primary" onClick={add}>Add alert</button>
  </>);
}
