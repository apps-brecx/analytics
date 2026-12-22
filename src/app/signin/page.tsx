import Link from "next/link";
import { currentUser, safeNext, signinRequired } from "@/lib/users";
import { brecxEnabled } from "@/lib/brecx";
import { googleSigninReady, mailerState } from "@/lib/signin";
import { CodeSignIn } from "@/components/shell/CodeSignIn";
import { signOut, signOutEverywhere } from "../actions/users";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: SP[string]) => (Array.isArray(v) ? v[0] : v);

/** The sign-in page. Drawn on its own (no menu or numbers), since it is what people see before they are let in. */
export default async function SignIn({ searchParams }: { searchParams: SP }) {
  const [me, required, google, mail] = await Promise.all([currentUser(), signinRequired(), googleSigninReady(), mailerState()]);
  const next = safeNext(one(searchParams.next));
  const err = one(searchParams.err);
  const brecx = brecxEnabled();
  const brecxHref = `/api/auth/brecx?next=${encodeURIComponent(next)}${one(searchParams.choose) === "1" ? "&choose=1" : ""}`;
  const out = one(searchParams.out) === "1";

  return (
    <div className="signin-page">
      <div className="signin-card">
        <div className="mb-5 flex items-center gap-2">
          <span className="grid h-7 w-7 place-items-center rounded-md bg-[var(--accent)] text-[13px] font-bold text-white" aria-hidden>S</span>
          <span className="text-sm font-semibold">Syruvia Analytics</span>
        </div>
        {me ? (
          <div className="space-y-4">
            <div>
              <h1 className="text-base font-semibold">You&apos;re signed in</h1>
              <p className="muted mt-0.5 text-sm">{me.name} · {me.email}</p>
            </div>
            <Link href={next} className="btn btn-primary w-full">Open the dashboard</Link>
            <div className="flex justify-between text-xs">
              <form action={signOut}><button type="submit" className="ui-link">Sign out</button></form>
              <form action={signOutEverywhere}><button type="submit" className="ui-link" title="Signs you out on every browser and phone, for example after losing a laptop">Sign out on all devices</button></form>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <h1 className="text-base font-semibold">Sign in</h1>
              <p className="muted mt-0.5 text-sm">You stay signed in on this browser for over a year.</p>
            </div>
            {out && <p className="text-sm text-[var(--good-text)]" role="status">Signed out.</p>}
            {err && <p className="text-sm text-[var(--bad-text)]" role="alert">{err}</p>}
            {brecx && <>
              <a href={`${brecxHref}&google=1`} className="btn btn-primary w-full gap-2 py-2">
                <span className="rounded-full bg-white p-0.5"><GoogleIcon /></span> Continue with Google
              </a>
              <a href={brecxHref} className="btn w-full py-2">Continue with your Brecx account</a>
            </>}
            <OtherWays folded={brecx}>
              {google && (
                <a href={`/api/auth/google?next=${encodeURIComponent(next)}`} className="btn w-full gap-2 py-2">
                  <GoogleIcon /> {brecx ? "Google, without a Brecx account" : "Continue with Google"}
                </a>
              )}
              {google && <div className="signin-or"><span>or</span></div>}
              <CodeSignIn next={next} ready={mail.ready} />
            </OtherWays>
            {!required && <p className="muted border-t border-[var(--border)] pt-3 text-xs">Signing in is optional for now: it keeps your own dates and home screen. <Link href={next} className="ui-link">Continue without signing in</Link></p>}
          </div>
        )}
      </div>
    </div>
  );
}

/** The dashboard's own sign-in: folded away once people sign in with their Brecx account. */
function OtherWays({ folded, children }: { folded: boolean; children: React.ReactNode }) {
  if (!folded) return <>{children}</>;
  return (
    <details>
      <summary className="muted cursor-pointer text-xs">Another way to sign in</summary>
      <div className="mt-4 space-y-4">{children}</div>
    </details>
  );
}

function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
