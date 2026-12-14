import { Shell, ago } from "@/components/Shell";
import { prisma } from "@/lib/db";
import { CARDS, SECTIONS } from "@/lib/metrics";
import { JOBS } from "@/lib/jobs";
import { SURVEY_OPTIONS } from "@/lib/survey";
import { PROVIDERS } from "@/lib/connect/providers";
import { status } from "@/lib/connect/status";
import { PeopleSettings } from "@/components/shell/PeopleSettings";
import { currentUser, signinRequired } from "@/lib/users";
import { googleSigninReady, mailerState } from "@/lib/signin";
import { saveBoard, saveIncrementality, saveSurvey, saveTargets } from "../actions/settings";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

export default async function Settings({ searchParams }: { searchParams: SP }) {
  const [settings, syncs, conns, people, me, required, mailer, googleOk] = await Promise.all([
    prisma.setting.findMany({ where: { key: { in: ["targets", "board_cards", "incrementality_factors", "survey_question", "attribution_model"] } } }),
    prisma.syncStatus.findMany(),
    Promise.all(PROVIDERS.map((p) => status(p.id))),
    prisma.teamMember.findMany({ orderBy: { name: "asc" } }),
    currentUser(),
    signinRequired(),
    mailerState(),
    googleSigninReady(),
  ]);
  const mailerErr = typeof searchParams.mailer_err === "string" ? searchParams.mailer_err : null;
  const get = <T,>(k: string, d: T) => (settings.find((s) => s.key === k)?.value as T) ?? d;
  const targets = get<Record<string, number>>("targets", {});
  const board = new Set(get<string[]>("board_cards", []));
  const inc = get<Record<string, number>>("incrementality_factors", {});
  const model = get<{ house?: Record<string, number>; surveyN?: number; ranAt?: string } | null>("attribution_model", null);
  const sync = new Map(syncs.map((s) => [s.source, s]));

  return (
    <Shell path="/settings" sp={searchParams}>
      <h1 className="page">Settings</h1>

      <section id="people" className="card scroll-mt-16 p-4">
        <h2 className="section">People</h2>
        <p className="muted mb-2 text-xs">Everyone on this list can sign in and gets their own remembered dates and home screen. No passwords.</p>
        {mailerErr && <p role="alert" className="mb-2 text-xs text-[var(--bad-text)]">Mailbox not connected: {mailerErr}</p>}
        <PeopleSettings meId={me?.id ?? null} required={required} mailer={mailer} googleOk={googleOk}
          people={people.map((p) => ({ id: p.id, name: p.name, email: p.email, lastSeen: p.lastSeenAt ? ago(p.lastSeenAt) : "never signed in" }))} />
      </section>

      <section className="card overflow-x-auto p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="section">Connections</h2>
          <a href="/connections" className="btn btn-primary">Manage connections</a>
        </div>
        <table className="data">
          <thead><tr><th>Source</th><th>Brings in</th><th>Status</th></tr></thead>
          <tbody>
            {PROVIDERS.map((p, i) => (
              <tr key={p.id}>
                <td><a href={`/connections#${p.id}`} className="underline">{p.name}</a></td><td className="muted text-xs">{p.brings}</td>
                <td className={`text-xs ${conns[i].state === "connected" ? "text-[var(--good-text)]" : conns[i].state === "problem" ? "text-[var(--bad-text)]" : "muted"}`}>{conns[i].label}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card overflow-x-auto p-4">
        <h2 className="section mb-2">Scheduled syncs</h2>
        <table className="data">
          <thead><tr><th>Job</th><th>Runs</th><th>Last run</th><th>Result</th></tr></thead>
          <tbody>
            {Object.entries(JOBS).map(([name, j]) => {
              const s = sync.get(name) ?? sync.get(name.split("-")[0]);
              return (
                <tr key={name}>
                  <td>{name}</td><td>{j.every}</td>
                  <td>{s?.ranAt ? ago(s.ranAt) : <span className="muted">never</span>}</td>
                  <td className="max-w-[28rem] truncate text-xs" title={s?.message ?? ""}>{s ? (s.ok ? (s.rows ? `${s.rows} rows` : s.message ?? "ok") : <span className="text-[var(--bad-text)]">{s.message}</span>) : ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <form action={saveBoard} className="card p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="section">My board: cards pinned to the top of Summary</h2>
          <button className="btn btn-primary">Save board</button>
        </div>
        <div className="grid gap-x-6 gap-y-1 text-sm md:grid-cols-2 xl:grid-cols-4">
          {SECTIONS.map((sec) => (
            <fieldset key={sec} className="mb-2">
              <legend className="muted mb-1 text-xs font-medium uppercase">{sec}</legend>
              {CARDS.filter((c) => c.section === sec).map((c) => (
                <label key={c.key} className="flex items-center gap-2"><input type="checkbox" name="card" value={c.key} defaultChecked={board.has(c.key)} />{c.label}</label>
              ))}
            </fieldset>
          ))}
        </div>
      </form>

      <form action={saveTargets} className="card p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="section">Targets (shown as a bar on each card, for the selected period)</h2>
          <button className="btn btn-primary">Save targets</button>
        </div>
        <div className="grid gap-x-6 gap-y-1.5 text-sm md:grid-cols-2 xl:grid-cols-3">
          {CARDS.filter((c) => ["Store", "Profit", "Marketing"].includes(c.section)).map((c) => (
            <label key={c.key} className="flex items-center justify-between gap-2">
              <span>{c.label}</span>
              <input name={`t_${c.key}`} type="number" step="any" defaultValue={targets[c.key] ?? ""} className="w-28 rounded border border-[var(--border)] bg-[var(--surface-1)] px-2 py-1 text-right" />
            </label>
          ))}
        </div>
      </form>

      <form action={saveIncrementality} className="card p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="section">Incrementality (House model)</h2>
          <button className="btn btn-primary">Save</button>
        </div>
        <p className="muted mb-2 text-xs">From a lift or holdout test: the share of a channel&apos;s credited sales that would not have happened without it (1 = all of them). Leave empty if you haven&apos;t tested. Takes effect at the next nightly attribution run.</p>
        <div className="grid gap-x-6 gap-y-1.5 text-sm md:grid-cols-3">
          {["meta_paid", "google_paid", "tiktok_paid", "email", "sms", "affiliate"].map((ch) => (
            <label key={ch} className="flex items-center justify-between gap-2">
              <span>{ch.replace("_paid", " ads").replace("_", " ")}</span>
              <input name={`i_${ch}`} type="number" step="0.01" min="0" max="2" defaultValue={inc[ch] ?? ""} className="w-24 rounded border border-[var(--border)] bg-[var(--surface-1)] px-2 py-1 text-right" />
            </label>
          ))}
        </div>
        {model?.ranAt && <p className="muted mt-2 text-xs">Last attribution run {ago(new Date(model.ranAt))} with {model.surveyN ?? 0} survey answers.</p>}
      </form>

      <form action={saveSurvey} className="card p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="section">Thank-you page survey</h2>
          <button className="btn btn-primary">Save</button>
        </div>
        <label className="text-sm">Question <input name="question" defaultValue={get<string>("survey_question", "How did you first hear about us?")} maxLength={120} className="ml-2 w-96 max-w-full rounded border border-[var(--border)] bg-[var(--surface-1)] px-2 py-1" /></label>
        <p className="muted mt-2 text-xs">Answers: {SURVEY_OPTIONS.map((o) => o.answer).join(" · ")}. The survey shows after install of the Shopify app block (see shopify-app/README.md).</p>
      </form>
    </Shell>
  );
}
