import { PageTitle } from "@/components/PageTitle";
import { ownerState } from "@/lib/connect/owner";
import { ViewOnly } from "@/components/shell/ViewOnly";
import { Shell, ago } from "@/components/Shell";
import { prisma } from "@/lib/db";
import { CARDS } from "@/lib/metrics";
import { SURVEY_OPTIONS } from "@/lib/survey";
import { PeopleSettings } from "@/components/shell/PeopleSettings";
import { brecxEnabled } from "@/lib/brecx";
import { currentUser, signinRequired } from "@/lib/users";
import { googleSigninScope, mailerState } from "@/lib/signin";
import { saveIncrementality, saveSurvey, saveTargets } from "../actions/settings";
import { channelLabel } from "@/lib/channels";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

export default async function Settings({ searchParams }: { searchParams: SP }) {
  const [settings, people, me, required, mailer, googleOk, surveyAnswers, { canEdit }] = await Promise.all([
    prisma.setting.findMany({ where: { key: { in: ["targets", "incrementality_factors", "survey_question", "attribution_model"] } } }),
    prisma.teamMember.findMany({ orderBy: { name: "asc" } }),
    currentUser(),
    signinRequired(),
    mailerState(),
    googleSigninScope(),
    prisma.surveyResponse.count(),
    ownerState(),
  ]);
  const brecx = brecxEnabled();
  const mailerErr = typeof searchParams.mailer_err === "string" ? searchParams.mailer_err : null;
  const get = <T,>(k: string, d: T) => (settings.find((s) => s.key === k)?.value as T) ?? d;
  const targets = get<Record<string, number>>("targets", {});
  const inc = get<Record<string, number>>("incrementality_factors", {});
  const model = get<{ house?: Record<string, number>; surveyN?: number; ranAt?: string } | null>("attribution_model", null);

  const surveyForm = (
    <form action={saveSurvey}>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="section">Thank-you page survey</h2>
        <button className="btn btn-primary">Save</button>
      </div>
      <label className="text-sm">Question <input name="question" defaultValue={get<string>("survey_question", "How did you first hear about us?")} maxLength={120} className="ml-2 w-96 max-w-full rounded border border-[var(--border)] bg-[var(--surface-1)] px-2 py-1" /></label>
      <p className="muted mt-2 text-xs">Answers: {SURVEY_OPTIONS.map((o) => o.answer).join(" · ")}. The survey shows after install of the Shopify app block (see shopify-app/README.md).</p>
    </form>
  );

  return (
    <Shell path="/settings" sp={searchParams}>
      <PageTitle>People &amp; targets</PageTitle>
      {!canEdit && <ViewOnly />}
      <fieldset disabled={!canEdit} className="min-w-0 space-y-4">

        <section id="people" className="card scroll-mt-16 p-4">
          <h2 className="section">People</h2>
          <p className="muted mb-2 text-xs">Everyone on this list can sign in and gets their own remembered dates and home screen. No passwords.</p>
          {mailerErr && <p role="alert" className="mb-2 text-xs text-[var(--bad-text)]">Mailbox not connected: {mailerErr}</p>}
          <PeopleSettings meId={me?.id ?? null} required={required} mailer={mailer} google={googleOk} brecx={brecx}
            people={people.map((p) => ({ id: p.id, name: p.name, email: p.email, lastSeen: p.lastSeenAt ? ago(p.lastSeenAt) : "never signed in", brecx: brecx && p.brecxId ? (p.brecxRole === "editor" ? "Editor" : "Viewer") : null }))} />
        </section>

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
            <h2 className="section">Incrementality (our model)</h2>
            <button className="btn btn-primary">Save</button>
          </div>
          <p className="muted mb-2 text-xs">From a lift or holdout test: the share of a channel&apos;s credited sales that would not have happened without it (1 = all of them). Leave empty if you haven&apos;t tested. Takes effect at the next nightly attribution run.</p>
          <div className="grid gap-x-6 gap-y-1.5 text-sm md:grid-cols-3">
            {["meta_paid", "google_paid", "tiktok_paid", "email", "sms", "affiliate"].map((ch) => (
              <label key={ch} className="flex items-center justify-between gap-2">
                <span>{channelLabel(ch)}</span>
                <input name={`i_${ch}`} type="number" step="0.01" min="0" max="2" defaultValue={inc[ch] ?? ""} className="w-24 rounded border border-[var(--border)] bg-[var(--surface-1)] px-2 py-1 text-right" />
              </label>
            ))}
          </div>
          {model?.ranAt && <p className="muted mt-2 text-xs">Last attribution run {ago(new Date(model.ranAt))} with {model.surveyN ?? 0} survey answers.</p>}
        </form>

        {surveyAnswers > 0 ? <section className="card p-4">{surveyForm}</section> : (
          <details className="card p-4">
            <summary className="cursor-pointer text-sm"><span className="section">Thank-you page survey</span> <span className="muted">off, no answers yet. Open to set it up.</span></summary>
            <div className="mt-3">{surveyForm}</div>
          </details>
        )}
      </fieldset>
    </Shell>
  );
}
