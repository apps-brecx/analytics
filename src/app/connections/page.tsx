import { Shell, ago } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import { origin } from "@/lib/connect/origin";
import { ownerState } from "@/lib/connect/owner";
import { PROVIDERS, USER_FACING, appCreds, check, redirectUrl, type Provider } from "@/lib/connect/providers";
import { status, type Status } from "@/lib/connect/status";
import { chooseAccounts, disconnectProvider, joinOwner, runCheck, saveSetup } from "../actions/connections";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: SP[string]) => (Array.isArray(v) ? v[0] : v);

const PILL: Record<Status["state"], string> = {
  connected: "bg-[var(--good-text)]/10 text-[var(--good-text)]",
  ready: "bg-[var(--accent)]/10 text-[var(--accent)]",
  setup: "bg-[var(--grid)] muted",
  problem: "bg-[var(--bad-text)]/10 text-[var(--bad-text)]",
};

export default async function Connections({ searchParams }: { searchParams: SP }) {
  const base = origin();
  const setupMode = one(searchParams.setup) === "1";
  // Shopify: our app is already installed on the store, so it connects as soon as its credentials exist.
  const shop = await status("shopify");
  if (shop.state === "ready" && !shop.conn.meta.check) await check("shopify");
  const [owner, statuses, apps] = await Promise.all([ownerState(), Promise.all(PROVIDERS.map((p) => status(p.id))), Promise.all(PROVIDERS.map((p) => appCreds(p.id)))]);
  const err = one(searchParams.err);
  const ok = one(searchParams.ok);
  const facing = PROVIDERS.map((p, i) => ({ p, s: statuses[i], appReady: Boolean(apps[i].clientId && apps[i].clientSecret) })).filter((x) => USER_FACING.includes(x.p.id));
  const internal = PROVIDERS.map((p, i) => ({ p, s: statuses[i], appReady: false })).filter((x) => !USER_FACING.includes(x.p.id));
  const connected = facing.filter((x) => x.s.state === "connected").length;

  return (
    <Shell path="/connections" sp={searchParams}>
      <div>
        <h1 className="page">Connections</h1>
        <p className="muted mt-1 text-sm">{connected} of {facing.length} connected. Press Connect, sign in on the platform&apos;s own page and approve. That&apos;s it. Veeqo has no sign-in page for this, so it takes a key pasted once.</p>
      </div>

      {err && <div role="alert" className="card border-[var(--bad-text)] p-3 text-sm text-[var(--bad-text)]">{err}</div>}
      {ok && <div className="card p-3 text-sm text-[var(--good-text)]">{PROVIDERS.find((p) => p.id === ok)?.name} is connected.</div>}

      {!owner.isOwner && (
        <form action={joinOwner} className="card flex flex-wrap items-end gap-3 p-4">
          <div className="min-w-[16rem] flex-1">
            <h2 className="section">This browser can look but not change connections</h2>
            <p className="muted mt-1 text-xs">Connections were set up from another browser. Enter the owner code shown there to make changes here.</p>
          </div>
          <input name="code" className="input w-64" placeholder="Owner code" autoComplete="off" aria-label="Owner code" />
          <SubmitButton>Use code</SubmitButton>
        </form>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        {facing.map(({ p, s, appReady }) => <ProviderCard key={p.id} p={p} s={s} base={base} canEdit={owner.isOwner} appReady={appReady} setupMode={setupMode} />)}
      </div>

      <section className="card p-4">
        <h2 className="section mb-2">Run by Claude behind the scenes</h2>
        <table className="data">
          <tbody>
            {internal.map(({ p, s }) => (
              <tr key={p.id}><td>{p.name}</td><td className="muted text-xs">{p.brings}</td><td className={`text-xs ${s.state === "connected" ? "text-[var(--good-text)]" : "muted"}`}>{s.state === "connected" ? "Working" : "Claude is setting this up"}</td></tr>
            ))}
          </tbody>
        </table>
        {setupMode && owner.isOwner && <div className="mt-3 grid gap-4 xl:grid-cols-2">{internal.map(({ p, s }) => <section key={p.id} id={p.id} className="card scroll-mt-20 space-y-2 p-4"><h2 className="section">{p.name}</h2><SetupForm p={p} s={s} fill={(t) => t} /></section>)}</div>}
      </section>

      {owner.isOwner && owner.claimed && owner.code && (
        <details className="card p-4 text-sm">
          <summary className="cursor-pointer font-medium">Change connections from another device</summary>
          <p className="muted mt-2 text-xs">Only this browser can change connections. To allow another browser, open this page there and enter this owner code. Keep it private.</p>
          <code className="mt-2 inline-block rounded bg-[var(--grid)] px-2 py-1 text-xs">{owner.code}</code>
        </details>
      )}
    </Shell>
  );
}

function ProviderCard({ p, s, base, canEdit, appReady, setupMode }: { p: Provider; s: Status; base: string; canEdit: boolean; appReady: boolean; setupMode: boolean }) {
  const c = s.conn;
  const redirect = redirectUrl(base, p.id);
  const signedIn = p.oauth && (Boolean(c.secrets.accessToken || c.secrets.refreshToken) || (p.id === "shopify" && s.state === "connected"));
  const accounts = c.meta.accounts ?? [];
  const selected = new Set(c.meta.selected ?? []);
  const fill = (t: string) => t.replaceAll("{redirect}", redirect).replaceAll("{origin}", base);

  return (
    <section id={p.id} className="card scroll-mt-20 space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="section">{p.name}</h2>
          <p className="muted text-xs">{p.brings}</p>
        </div>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${PILL[s.state]}`}>{s.label}</span>
      </div>

      {(c.meta.who || c.meta.check) && (
        <p className="muted text-xs">
          {c.meta.who && <>Signed in as <span className="text-[var(--text-primary)]">{c.meta.who}</span>. </>}
          {c.meta.check && <>Last check {ago(new Date(c.meta.check.at))}: {c.meta.check.message}.</>}
          {c.meta.expiresAt && <> Sign-in lasts until {new Date(c.meta.expiresAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" })}.</>}
        </p>
      )}

      {p.oauth && (
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && appReady && !(p.id === "shopify" && signedIn) && (
            <a href={`/api/connect/${p.id}/start`} className="btn btn-primary">{signedIn ? "Reconnect" : `Connect ${p.name.replace(" Ads", "")}`}</a>
          )}
          {canEdit && signedIn && (
            <form action={runCheck}><input type="hidden" name="provider" value={p.id} /><SubmitButton className="btn">Refresh accounts</SubmitButton></form>
          )}
          {canEdit && signedIn && p.id !== "shopify" && (
            <form action={disconnectProvider}><input type="hidden" name="provider" value={p.id} /><SubmitButton className="btn">Disconnect</SubmitButton></form>
          )}
          {!appReady && <span className="muted text-xs">The Connect button appears here as soon as Claude finishes registering Syruvia&apos;s app with {p.name.replace(" Ads", "")}.</span>}
        </div>
      )}

      {!p.oauth && canEdit && (s.state === "connected" ? (
        <div className="flex flex-wrap items-center gap-2">
          <form action={runCheck}><input type="hidden" name="provider" value={p.id} /><SubmitButton className="btn">Check now</SubmitButton></form>
          <form action={disconnectProvider}><input type="hidden" name="provider" value={p.id} /><SubmitButton className="btn">Disconnect</SubmitButton></form>
        </div>
      ) : (
        <form action={saveSetup} className="space-y-2">
          <input type="hidden" name="provider" value={p.id} />
          <Steps p={p} fill={fill} />
          <div className="flex flex-wrap items-end gap-2">
            {p.fields.map((f) => (
              <label key={f.key} className="block min-w-[16rem] flex-1 text-xs">
                <span className="muted">{f.label}</span>
                <input name={f.key} type={f.secret ? "password" : "text"} placeholder={f.placeholder ?? ""} autoComplete="off" spellCheck={false} required={!f.optional} className="input mt-0.5 w-full" />
              </label>
            ))}
            <SubmitButton className="btn btn-primary">Connect {p.name}</SubmitButton>
          </div>
        </form>
      ))}

      {accounts.length > 0 && (
        <form action={chooseAccounts} className="space-y-2">
          <input type="hidden" name="provider" value={p.id} />
          <div className="text-xs font-medium">Ad accounts to include</div>
          <div className="grid gap-1 text-sm sm:grid-cols-2">
            {accounts.map((a) => (
              <label key={a.id} className="flex items-center gap-2">
                <input type="checkbox" name="account" value={a.id} defaultChecked={selected.has(a.id)} disabled={!canEdit} />
                <span>{a.name} <span className="muted text-xs">{a.id}</span></span>
              </label>
            ))}
          </div>
          {canEdit && <SubmitButton className="btn">Save accounts</SubmitButton>}
        </form>
      )}

      {setupMode && canEdit && p.oauth && (
        <details open={!appReady && s.state !== "connected"}>
          <summary className="muted cursor-pointer text-xs">Setup (Claude only)</summary>
          <div className="mt-2"><SetupForm p={p} s={s} fill={fill} /></div>
        </details>
      )}
    </section>
  );
}

function Steps({ p, fill }: { p: Provider; fill: (t: string) => string }) {
  return (
    <>
      <ol className="ml-4 list-decimal space-y-1 text-xs">
        {p.setup.map((t, i) => <li key={i}>{fill(t)}</li>)}
      </ol>
      {p.setupLink && <a href={p.setupLink.href} target="_blank" rel="noopener" className="mt-1 inline-block text-xs text-[var(--accent)] underline">{p.setupLink.label}</a>}
    </>
  );
}

function SetupForm({ p, s, fill }: { p: Provider; s: Status; fill: (t: string) => string }) {
  const c = s.conn;
  return (
    <form action={saveSetup} className="space-y-2">
      <input type="hidden" name="provider" value={p.id} />
      <Steps p={p} fill={fill} />
      {p.oauth && (
        <p className="text-xs">Redirect URL: <code className="select-all rounded bg-[var(--grid)] px-1.5 py-0.5">{fill("{redirect}")}</code></p>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        {p.fields.map((f) => {
          const saved = c.secrets[f.key];
          const shown = saved && !f.secret ? saved : "";
          const hint = saved ? (f.secret ? `Saved (ends ${saved.slice(-4)}); leave blank to keep` : "") : f.placeholder ?? "";
          return (
            <label key={f.key} className="block text-xs">
              <span className="muted">{f.label}</span>
              <input name={f.key} type={f.secret ? "password" : "text"} defaultValue={shown} placeholder={hint} autoComplete="off" spellCheck={false} className="input mt-0.5 w-full" />
            </label>
          );
        })}
      </div>
      <SubmitButton>Save</SubmitButton>
    </form>
  );
}
