import { Select } from "@/components/ui/Select";
import { PageHead } from "@/components/ui/PageHead";
import { DATA_TABS, PageTabs } from "@/components/ui/PageTabs";
import { getFilters } from "@/lib/filters";
import { DataTable } from "@/components/ui/DataTable";
import { Shell, ago } from "@/components/Shell";
import { Panel } from "@/components/Panel";
import { prisma } from "@/lib/db";
import { ownerState } from "@/lib/connect/owner";
import { BACKFILL_CHOICES, KLAVIYO_FIELDS, trackingConfig } from "@/lib/tracking-config";
import { SIGNALS, trackingStats } from "@/lib/tracking-stats";
import { klaviyoVisitsReady, VISIT_METRIC } from "@/lib/integrations/klaviyo-visits";
import { saveTracking } from "../actions/tracking";
import { InfoTip } from "@/components/ui/InfoTip";
import type { TermKey } from "@/lib/glossary";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

const fmt = (n: number) => n.toLocaleString("en-US");
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "0%");

function Kpi({ label, value, note, info }: { label: string; value: string; note?: string; info?: TermKey }) {
  return (
    <div className={`kpi bg-[var(--surface-1)] px-3.5 py-2.5 ${info ? "has-corner" : ""}`}>
      <div className="muted label-row text-xs"><span className="lbl">{label}</span>{info && <InfoTip corner term={info} />}</div>
      <div className="mt-0.5 kpi-v">{value}</div>
      {note && <div className="muted mt-0.5 text-xs">{note}</div>}
    </div>
  );
}

function Switch({ name, on, title, children, disabled }: { name: string; on: boolean; title: string; children: React.ReactNode; disabled?: boolean }) {
  return (
    <label className="flex items-start gap-3 border-b border-[var(--grid)] py-3 last:border-b-0">
      <input type="checkbox" name={name} defaultChecked={on} disabled={disabled} className="mt-1 h-4 w-4" />
      <span>
        <span className="font-medium">{title}</span> <span className={`text-xs ${on ? "text-[var(--good-text)]" : "muted"}`}>{on ? "On" : "Off"}</span>
        <span className="muted mt-0.5 block text-xs leading-relaxed">{children}</span>
      </span>
    </label>
  );
}

export default async function Tracking({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const [cfg, st, owner, wait, sync] = await Promise.all([
    trackingConfig(), trackingStats(), ownerState(), klaviyoVisitsReady(),
    prisma.syncStatus.findUnique({ where: { source: "klaviyo-visits" } }),
  ]);
  const v = st.visitors;
  const keyOf = new Map(st.keys.map((k) => [k.kind, k]));
  const canEdit = owner.canEdit;

  return (
    <Shell path="/tracking" sp={searchParams}>
      <PageHead title="Data quality" sub="Our own script on syruvia.com sends every visit to our own server (t.syruvia.com) and database. Shopify signals and Klaviyo are optional, below." />
      <PageTabs f={f} active="/tracking" tabs={DATA_TABS} label="Data quality" />

      <div className="kpis grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
        <Kpi info="eventsReceived" label="Events received, last 24 h" value={fmt(st.events.site + st.events.checkout)} note={st.events.last ? `last ${ago(st.events.last)}` : "none yet"} />
        <Kpi info="trackVisitors" label="Visitors, last 30 days" value={fmt(v.visitors)} note={`${fmt(v.sessions)} visits`} />
        <Kpi info="knownByEmail" label="Known by email" value={fmt(v.known)} note={`${pct(v.known, v.visitors)} of visitors`} />
        <Kpi info="browsersJoined" label="Browsers joined to another" value={fmt(v.joined)} note="same shopper on more than one browser or device" />
        <Kpi info="onSafari" label="On Safari or iPhone" value={pct(v.iphone, v.visitors)} note="their ID lasts 7 days between visits" />
        <Kpi info="peopleWithEmail" label="People with an email, all time" value={fmt(st.people)} />
      </div>

      <Panel title="What we collect" right={<span>last 24 hours</span>}>
        <DataTable>
          <thead><tr><th>Source</th><th>What it sends</th><th>Where it goes</th><th className="num">Events</th><th>Status</th></tr></thead>
          <tbody>
            <tr>
              <td className="font-medium">Our site script (p.js)</td>
              <td className="muted text-xs">Page views, product and collection views, searches, add to cart, clicks, scrolls, errors, speed; emails typed into forms (hashed); signed-in customer number; Klaviyo email-click id from the link</td>
              <td className="muted text-xs">t.syruvia.com, our database</td>
              <td className="num">{fmt(st.events.site)}</td><td className="text-xs text-[var(--good-text)]">Always on</td>
            </tr>
            <tr>
              <td className="font-medium">Our checkout code</td>
              <td className="muted text-xs">Checkout steps and the purchase; email and phone at checkout (hashed). Runs in Shopify&apos;s tracking slot, because Shopify allows no other code on checkout pages</td>
              <td className="muted text-xs">t.syruvia.com, our database</td>
              <td className="num">{fmt(st.events.checkout)}</td><td className="text-xs text-[var(--good-text)]">Always on</td>
            </tr>
          </tbody>
        </DataTable>
      </Panel>

      <Panel title="How shoppers are recognized" right={<span>a shopper&apos;s browsers join into one person when any of these match</span>}>
        <DataTable>
          <thead><tr><th>Signal</th><th>Comes from</th><th className="num">People</th><th>Last seen</th></tr></thead>
          <tbody>
            {Object.entries(SIGNALS).map(([kind, s]) => {
              const k = keyOf.get(kind);
              return (
                <tr key={kind}>
                  <td>{s.label}</td><td className="muted text-xs">{s.from}</td>
                  <td className="num">{k ? fmt(k.people) : "0"}</td>
                  <td className="text-xs">{k?.last ? ago(k.last) : <span className="muted">not yet</span>}</td>
                </tr>
              );
            })}
            <tr>
              <td>Same internet connection and device</td><td className="muted text-xs">Our server and our site script, when a browser lost our ID (cleared cookies)</td>
              <td className="num">{fmt(st.match.likely + st.match.confirmed)}</td>
              <td className="text-xs">{st.match.last ? ago(st.match.last) : <span className="muted">not yet</span>}</td>
            </tr>
            <tr>
              <td>Same phone, inside Facebook, Instagram or TikTok and in its own browser</td><td className="muted text-xs">Our server and our site script</td>
              <td className="num">{fmt(st.app.likely + st.app.confirmed)}</td><td className="text-xs"><span className="muted">{st.app.likely + st.app.confirmed ? `${fmt(st.app.confirmed)} proved right, ${fmt(st.app.wrong)} wrong` : "not yet"}</span></td>
            </tr>
            <tr>
              <td>Clicked a Shopify email</td><td className="muted text-xs">Shopify&apos;s list of who clicked, matched by the second</td>
              <td className="num">{fmt(st.emailClicks.named)}</td>
              <td className="text-xs"><span className="muted">{st.emailClicks.right + st.emailClicks.wrong ? `test on known shoppers: ${fmt(st.emailClicks.right)} right, ${fmt(st.emailClicks.wrong)} wrong` : "not yet"}{st.emailClicks.proven ? "" : " (names nobody until the test is passed)"}</span></td>
            </tr>
          </tbody>
        </DataTable>
        <p className="muted px-[10px] pt-2 text-xs">Connection and device: {fmt(st.match.likely)} likely matches now, {fmt(st.match.confirmed)} proved right by the same email later, {fmt(st.match.wrong)} proved wrong by a different email and taken apart, {fmt(st.match.undone)} taken apart because the earlier browser came back.{!st.match.trusted && " New matching has stopped by itself, because too many turned out wrong."} Accuracy test on returning shoppers whose ID we still have, last 30 days: {st.match.test.right + st.match.test.wrong ? `${pct(st.match.test.right, st.match.test.right + st.match.test.wrong)} right (${fmt(st.match.test.right)} right, ${fmt(st.match.test.wrong)} wrong), and ${fmt(st.match.test.none)} left unmatched` : "no results yet"}. Learned so far: {fmt(st.match.browsers)} browsers on {fmt(st.match.connections)} connections.</p>
        <p className="muted px-[10px] py-2 text-xs">Emails and phone numbers are stored only as one-way hashes. Two people with different emails are never merged; a shared device follows whoever identified on it last.</p>
      </Panel>

      <form action={saveTracking} className="grid gap-3 xl:grid-cols-2">
        <Panel title="Recognize shoppers after cleared cookies" pad right={canEdit ? <button className="btn btn-primary">Save</button> : undefined}>
          <div className="text-sm">
            <Switch name="signalMatch" on={cfg.signalMatch} title="Match by internet connection and device" disabled={!canEdit}>
              When a shopper clears their cookies and comes back, we find their earlier visits by internet address together with device model, screen, processor, language, time zone and browser. On phone carriers and other shared addresses the visits must also share an ad click or a rarely viewed product. If two shoppers fit, nobody is matched. A match shows as likely, and is never used for ad audiences until the shopper gives an email. It goes to Klaviyo only while matches like it keep proving at least 95% right. The address itself is not stored, only a scrambled version for 60 days. Visitors in Europe and those who refused marketing are left out.
            </Switch>
          </div>
        </Panel>
        <Panel title="Shopify signals (optional)" pad right={canEdit ? <button className="btn btn-primary">Save</button> : owner.isOwner ? <span className="muted">View access</span> : <a href="/signin?next=/tracking" className="link">Sign in to change these</a>}>
          <div className="text-sm">
            <Switch name="shopifyBrowserId" on={cfg.shopifyBrowserId} title="Shopify's browser id" disabled={!canEdit}>
              Safari and every iPhone browser delete our ID after 7 days without a visit. Shopify&apos;s own browser ID lasts longer there, so with this on, a returning iPhone shopper is recognized as the same person. With it off, they count as a new visitor until they give an email, sign in or click a Klaviyo email. Then their earlier visits are joined back up.
            </Switch>
            <Switch name="shopifyCheckouts" on={cfg.shopifyCheckouts} title="Shopify checkouts" disabled={!canEdit}>
              Shopify&apos;s server tells ours the email, phone and customer the moment they are typed at checkout. This catches shoppers whose browser blocks our checkout code. It is used only to recognize them and adds no events.
            </Switch>
            <Switch name="shopifyOrders" on={cfg.shopifyOrders} title="Shopify orders" disabled={!canEdit}>
              The email and customer on each Shopify order are joined to the visitor who placed it. Online-store orders that our script never tied to a browser get that shopper&apos;s most recent visit, matched by email. This changes attribution for those orders.
            </Switch>
          </div>
        </Panel>

        <Panel title="Klaviyo sync" pad right={canEdit ? <button className="btn btn-primary">Save</button> : undefined}>
          <div className="text-sm">
            <Switch name="sendVisits" on={cfg.klaviyo.sendVisits} title={`Send visits to Klaviyo as "${VISIT_METRIC}"`} disabled={!canEdit}>
              One event per visit, only for shoppers Klaviyo already has a profile for (matched by hashed email; no new profiles are created). Visits where the shopper refused marketing are never sent. Klaviyo&apos;s own tracking already sends product views, so we don&apos;t send those again. What you do with the data in Klaviyo is up to you.
            </Switch>
            <Switch name="recognizeClicks" on={cfg.klaviyo.recognizeClicks} title="Recognize shoppers from Klaviyo email clicks" disabled={!canEdit}>
              When someone arrives from a Klaviyo email, ask Klaviyo whose link it was, so a new browser is recognized from the click alone.
            </Switch>
            <fieldset className="border-b border-[var(--grid)] py-3" disabled={!canEdit}>
              <legend className="font-medium">What each visit includes</legend>
              <div className="mt-1 grid gap-1 md:grid-cols-2">
                {KLAVIYO_FIELDS.map((f) => (
                  <label key={f.key} className="flex items-center gap-2 text-xs"><input type="checkbox" name={`f_${f.key}`} defaultChecked={cfg.klaviyo.fields.includes(f.key)} />{f.label}</label>
                ))}
              </div>
            </fieldset>
            <label className="flex items-center gap-2 py-3 text-xs">
              When a shopper is first recognized, also send their earlier visits from
              <Select name="backfillDays" ariaLabel="Earlier visits to send" defaultValue={String(cfg.klaviyo.backfillDays)} disabled={!canEdit} options={BACKFILL_CHOICES.map((d) => ({ value: String(d), label: d === 0 ? "no earlier visits" : `the last ${d} days` }))} />
            </label>
            <div className="muted border-t border-[var(--grid)] pt-2 text-xs">
              Likely matches, sent once 50 were checked and at least 95% were right: {([["cleared", "cleared cookies"], ["app", "app and browser"], ["email", "Shopify email clicks"]] as const).map(([k, label]) => {
                const g = st.gate[k], n = g.right + g.wrong;
                return `${label} ${g.open ? "sending" : "not yet"} (${n ? `${fmt(g.right)} of ${fmt(n)} right` : "none checked"})`;
              }).join(" · ")}<br />
              Status: {wait ? wait : sync?.ranAt ? <>last run {ago(sync.ranAt)}: {sync.message}</> : "waiting for the first run (every 15 minutes)"}
              {" · "}{fmt(st.klaviyo.sent)} visits sent in the last 30 days · {fmt(st.klaviyo.profiles)} Klaviyo profiles matched by hashed email
            </div>
          </div>
        </Panel>
      </form>
    </Shell>
  );
}
