import { PageTitle } from "@/components/PageTitle";
import { DataTable } from "@/components/ui/DataTable";
import { ViewOnly } from "@/components/shell/ViewOnly";
import { Shell, ago } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import { prisma } from "@/lib/db";
import { getConn } from "@/lib/connect/store";
import { ownerState } from "@/lib/connect/owner";
import { getConfig, type Feed } from "@/lib/adsignals/config";
import { SEGMENTS } from "@/lib/adsignals/segments";
import type { CheckResult } from "@/lib/adsignals/check";
import { checkAdSignals, saveAdSignals } from "../actions/adsignals";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
type Preview = { at: string; channels: string[]; segments: { key: string; count: number }[]; optedOut: number; notCheckedYet: number };

const n = (x: number) => x.toLocaleString("en-US");
const Ok = ({ ok, yes = "Yes", no = "No" }: { ok: boolean | undefined; yes?: string; no?: string }) =>
  <span className={ok ? "text-[var(--good-text)]" : "text-[var(--bad-text)]"}>{ok ? yes : no}</span>;
const input = "rounded border border-[var(--border)] bg-[var(--surface-1)] px-2 py-1";

const FEED_TEXT: Record<Feed, { name: string; sends: string; warn?: string }> = {
  meta_audiences: { name: "Audiences to Meta", sends: "The ticked audiences as customer lists in the ticked Meta ad accounts, updated every hour. Sends email fingerprints only." },
  google_audiences: { name: "Audiences to Google", sends: "The ticked audiences as Customer Match lists in Google Ads, updated every hour. Sends email fingerprints only." },
  meta_purchases: { name: "Purchases to Meta (our server)", sends: "Each Online Store order from our own server through Meta's Conversions API: order id, time, value, email fingerprint, our visitor id (fingerprinted), the Meta ad click our pixel saw, and the shopper's browser.",
    warn: "Shopify's Facebook & Instagram app also sends every purchase to the same Meta dataset. Meta does not remove duplicates between two server senders, so while both are on Meta counts each sale twice. Lower that app's data sharing to Standard (browser only) before turning this on." },
  google_purchases: { name: "Purchases to Google (our server)", sends: "Each Online Store order from our own server into the chosen conversion action: order id, time, value, email fingerprint and the Google click id our pixel saw. Google joins it to the tag's purchase with the same order id and only adds the sales its tag missed.",
    warn: "Choose the conversion action the Google & YouTube app records purchases in. A different action would count each sale twice." },
};

export default async function AdSignals({ searchParams }: { searchParams: SP }) {
  const [checkRow, previewRow, lastRow, audiences, sent, cfg, metaConn, owner] = await Promise.all([
    prisma.setting.findUnique({ where: { key: "ad_signals_check" } }),
    prisma.setting.findUnique({ where: { key: "ad_signals_preview" } }),
    prisma.setting.findUnique({ where: { key: "ad_signals_last_run" } }),
    prisma.adAudience.findMany({ orderBy: [{ platform: "asc" }, { accountId: "asc" }] }),
    prisma.$queryRaw<{ platform: string; n: number; last: Date | null }[]>`SELECT platform, count(*)::int n, max("sentAt") last FROM "AdConversionSent" GROUP BY 1`,
    getConfig(),
    getConn("meta"),
    ownerState(),
  ]);
  const check = (checkRow?.value ?? null) as CheckResult | null;
  const pv = (previewRow?.value ?? null) as Preview | null;
  const last = (lastRow?.value ?? null) as ({ at: string } & Record<string, unknown>) | null;
  const metaAccounts = metaConn.meta.accounts ?? [];
  const metaChosen = new Set(cfg.metaAccounts.length ? cfg.metaAccounts : metaConn.meta.selected ?? []);
  const actions = (check?.google.accounts ?? []).flatMap((a) => a.actions).filter((x) => x.category === "PURCHASE" || x.id === cfg.googleAction);
  const err = typeof searchParams.err === "string" ? searchParams.err : null;

  return (
    <Shell path="/ad-signals" sp={searchParams}>
      <div className="flex items-center justify-between">
        <PageTitle>Ad signals</PageTitle>
        {owner.canEdit && <form action={checkAdSignals}><SubmitButton label="Check now" pending="Checking…" className="btn" /></form>}
      </div>
      <p className="muted max-w-3xl text-sm">
        Feeds from this dashboard&apos;s own data to Meta and Google: audiences built from our orders and our own pixel, and purchases sent from our own server.
        Only email fingerprints (SHA-256, the format both platforms require) and order details leave the database: never names, emails, addresses or phone numbers.
        Every feed starts off and sends nothing until you turn it on here.
      </p>
      {err && <p className="card border-[var(--bad-text)] p-3 text-sm text-[var(--bad-text)]">{err}</p>}
      {searchParams.saved && <p className="card p-3 text-sm text-[var(--good-text)]">Saved. Changes are sent at the next hourly run, or press Check now.</p>}

      <form action={saveAdSignals} className="flex flex-col gap-4">
        <fieldset disabled={!owner.canEdit} className="contents">
          <section className="card overflow-x-auto p-4">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="section">Feeds</h2>
              <SubmitButton label="Save" pending="Saving…" />
            </div>
            {owner.isOwner && !owner.canEdit && <ViewOnly />}
            {!owner.isOwner && <p className="mb-2 text-xs text-[var(--bad-text)]"><a href="/signin?next=/ad-signals" className="underline">Sign in</a> to change these.</p>}
            <DataTable>
              <thead><tr><th>On</th><th>Feed</th><th>What it sends</th></tr></thead>
              <tbody>
                {(Object.keys(FEED_TEXT) as Feed[]).map((f) => (
                  <tr key={f}>
                    <td><input type="checkbox" name={`feed_${f}`} defaultChecked={cfg.feeds[f]} aria-label={FEED_TEXT[f].name} /></td>
                    <td className="whitespace-nowrap">{FEED_TEXT[f].name}</td>
                    <td className="text-xs">{FEED_TEXT[f].sends}{FEED_TEXT[f].warn && <div className="mt-1 text-[var(--bad-text)]">{FEED_TEXT[f].warn}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
            {!cfg.googleTermsAt && (
              <label className="mt-3 flex items-start gap-2 text-xs">
                <input type="checkbox" name="google_terms" className="mt-0.5" />
                <span>Needed for audiences to Google: I accept Google&apos;s <a className="underline" href="https://support.google.com/adspolicy/answer/6299717" target="_blank" rel="noreferrer">Customer Match policy</a> for this account, and the store&apos;s privacy policy tells customers their data may be shared with ad platforms.</span>
              </label>
            )}
            {cfg.googleTermsAt && <p className="muted mt-2 text-xs">Google Customer Match policy accepted {ago(new Date(cfg.googleTermsAt))}.</p>}
          </section>

          <section className="card overflow-x-auto p-4">
            <h2 className="section mb-1">Audiences</h2>
            <p className="muted mb-2 text-xs">
              Built from your own store channels ({pv?.channels.map((c) => c.replace(/_and_/g, " & ").replace(/_/g, " ")).join(", ") ?? "online store, shop, facebook & instagram, meta ai & muse"}), US buyers, plus our pixel for &quot;close to buying&quot;.
              Always left out: {pv ? n(pv.optedOut) : "–"} customers who asked not to have their data sold or shared, and {pv ? n(pv.notCheckedYet) : "–"} whose choice is not checked yet (checked in batches every hour).
              {pv && <> Counted {ago(new Date(pv.at))}.</>}
            </p>
            <DataTable>
              <thead><tr><th>Send</th><th>Audience</th><th>Who</th><th>Use it for</th><th className="text-right">People</th></tr></thead>
              <tbody>
                {SEGMENTS.map((s) => (
                  <tr key={s.key}>
                    <td><input type="checkbox" name="segment" value={s.key} defaultChecked={cfg.segments.includes(s.key)} aria-label={s.name} /></td>
                    <td>{s.name}</td><td className="text-xs">{s.rule}</td><td className="text-xs">{s.use}</td>
                    <td className="text-right">{pv ? n(pv.segments.find((x) => x.key === s.key)?.count ?? 0) : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
            <p className="muted mt-2 text-xs">Meta and Google need about 100 matched people before an audience can be used, and Google needs 1,000 for Search.</p>
          </section>

          <section className="card grid gap-4 p-4 md:grid-cols-2">
            <div>
              <h2 className="section mb-2">Meta</h2>
              <div className="text-xs font-medium">Ad accounts that get the audiences</div>
              {metaAccounts.length ? metaAccounts.map((a) => (
                <label key={a.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="meta_account" value={a.id} defaultChecked={metaChosen.has(a.id)} />{a.name} <span className="muted text-xs">{a.id}</span></label>
              )) : <p className="muted text-sm">Meta is not connected.</p>}
              <label className="mt-3 block text-xs font-medium">Dataset (pixel) for purchases
                <input name="meta_dataset" defaultValue={cfg.metaDataset} className={`${input} ml-2 w-44`} />
              </label>
              <p className="muted mt-1 text-xs">1018497116435738 is &quot;Syruvia Shopify&quot;, the dataset your ads optimize on.</p>
            </div>
            <div>
              <h2 className="section mb-2">Google</h2>
              <label className="block text-xs font-medium">Conversion action for purchases
                <select name="google_action" defaultValue={cfg.googleAction} className={`${input} ml-2 max-w-full`}>
                  <option value="">Not chosen</option>
                  {actions.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.primary ? "primary" : "secondary"}, {n(Math.round(a.conv30))} in 30 days)</option>)}
                </select>
              </label>
              {!actions.length && <p className="muted mt-1 text-xs">The list fills in after the first check reads Google Ads.</p>}
              <label className="mt-2 block text-xs font-medium">Order id sent as
                <select name="google_txid" defaultValue={cfg.googleTxid} className={`${input} ml-2`}><option value="id">Shopify order id</option><option value="name">Order number</option></select>
              </label>
              <label className="mt-2 block text-xs font-medium">Value sent
                <select name="google_value" defaultValue={cfg.googleValue} className={`${input} ml-2`}><option value="subtotal">Products after discounts</option><option value="total">Order total</option></select>
              </label>
              <p className="muted mt-1 text-xs">These two must match what the Google &amp; YouTube app&apos;s tag sends, or Google cannot join our purchase to the tag&apos;s.</p>
            </div>
          </section>
        </fieldset>
      </form>

      <section className="card overflow-x-auto p-4">
        <h2 className="section mb-2">Readiness {check && <span className="muted text-xs font-normal">checked {ago(new Date(check.at))}</span>}</h2>
        {!check ? <p className="muted text-sm">Not checked yet. Press Check now.</p> : (
          <DataTable>
            <tbody>
              <tr><td>Meta sign-in can manage audiences and send events</td><td>{check.meta.ok ? <Ok ok={check.meta.canManage} no="No: press Connect Meta again on the Connections page" /> : <span className="text-[var(--bad-text)]">{check.meta.error}</span>}</td></tr>
              {(check.meta.accounts ?? []).map((a) => (
                <tr key={a.id}><td>Meta Custom Audience terms: {a.name}</td><td>{a.termsAccepted ? <Ok ok yes="Accepted" /> : <a className="text-[var(--bad-text)] underline" href={`https://business.facebook.com/ads/manage/customaudiences/tos/?act=${a.id}`} target="_blank" rel="noreferrer">Not accepted: open Meta&apos;s terms</a>}</td></tr>
              ))}
              <tr><td>Google sign-in can upload</td><td>{check.google.ok ? <Ok ok={check.google.canUpload} no="No: press Connect Google Ads again on the Connections page" /> : <span className="text-[var(--bad-text)]">{check.google.error}</span>}</td></tr>
              {(check.google.accounts ?? []).filter((a) => a.error).map((a) => (
                <tr key={a.id}><td>Google Ads {a.id}</td><td className="text-[var(--bad-text)]">{a.error}</td></tr>
              ))}
            </tbody>
          </DataTable>
        )}
      </section>

      <section className="card overflow-x-auto p-4">
        <h2 className="section mb-2">What was sent</h2>
        {audiences.length === 0 && !sent.length ? <p className="muted text-sm">Nothing has been sent.</p> : (
          <DataTable>
            <thead><tr><th>Platform</th><th>Account</th><th>Audience or feed</th><th className="text-right">People / orders</th><th>Updated</th><th>Problem</th></tr></thead>
            <tbody>
              {audiences.map((a) => (
                <tr key={a.id}><td>{a.platform === "meta" ? "Meta" : "Google"}</td><td>{a.accountId}</td><td>{SEGMENTS.find((s) => s.key === a.segment)?.name ?? a.segment}</td>
                  <td className="text-right">{n(a.size)}</td><td>{a.syncedAt ? ago(a.syncedAt) : "never"}</td><td className="max-w-[24rem] truncate text-xs text-[var(--bad-text)]" title={a.error ?? ""}>{a.error}</td></tr>
              ))}
              {sent.map((s) => (
                <tr key={s.platform}><td>{s.platform === "meta" ? "Meta" : "Google"}</td><td></td><td>Purchases</td><td className="text-right">{n(s.n)}</td><td>{s.last ? ago(s.last) : ""}</td><td></td></tr>
              ))}
            </tbody>
          </DataTable>
        )}
        {last && <p className="muted mt-2 truncate text-xs" title={JSON.stringify(last)}>Last run {ago(new Date(last.at))}.</p>}
      </section>

      {(check?.google.accounts ?? []).filter((a) => a.actions.length).map((a) => (
        <section key={a.id} className="card overflow-x-auto p-4">
          <h2 className="section mb-1">Google Ads {a.id}: conversion actions today</h2>
          <p className="muted mb-2 text-xs">Read from Google Ads, nothing changed. Last 30 days, all conversions.</p>
          <DataTable>
            <thead><tr><th>Action</th><th>Id</th><th>Made by</th><th>Category</th><th>Bidding</th><th className="text-right">Conv. 30d</th><th className="text-right">Value 30d</th></tr></thead>
            <tbody>
              {a.actions.map((x) => (
                <tr key={x.id}><td>{x.name}{x.id === cfg.googleAction && <span className="ml-2 text-xs text-[var(--good-text)]">chosen</span>}</td><td className="text-xs">{x.id}</td>
                  <td className="text-xs">{x.type.toLowerCase().replace(/_/g, " ")}</td><td className="text-xs">{x.category.toLowerCase().replace(/_/g, " ")}</td>
                  <td>{x.primary ? "Primary" : "Secondary"}</td><td className="text-right">{x.conv30.toLocaleString("en-US")}</td>
                  <td className="text-right">{x.value30.toLocaleString("en-US", { style: "currency", currency: "USD" })}</td></tr>
              ))}
            </tbody>
          </DataTable>
        </section>
      ))}
    </Shell>
  );
}
