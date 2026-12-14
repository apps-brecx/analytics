import { Shell } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import { ownerState, passwordRequired } from "@/lib/connect/owner";
import { signIn, signOutAction } from "../actions/signin";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: SP[string]) => (Array.isArray(v) ? v[0] : v);

export default async function SignIn({ searchParams }: { searchParams: SP }) {
  const { isOwner } = await ownerState();
  const next = one(searchParams.next) ?? "/";
  const wrong = one(searchParams.err) === "1";
  const out = one(searchParams.out) === "1";

  return (
    <Shell path="/signin" sp={searchParams}>
      <div className="mx-auto w-full max-w-md space-y-4 pt-6">
        <h1 className="page">Sign in</h1>
        {!passwordRequired() ? (
          <p className="muted text-sm">No dashboard password is set, so every browser can already make changes.</p>
        ) : isOwner ? (
          <div className="card space-y-3 p-4 text-sm">
            <p>This browser is signed in. You can change settings and see shopper records.</p>
            <form action={signOutAction}><SubmitButton className="btn">Sign out</SubmitButton></form>
          </div>
        ) : (
          <form action={signIn} className="card space-y-3 p-4">
            <p className="muted text-sm">Type the dashboard password once. This browser then stays signed in for over a year. If cookies get cleared, just sign in again.</p>
            {wrong && <p role="alert" className="text-sm text-[var(--bad-text)]">That password is not right.</p>}
            {out && <p className="text-sm text-[var(--good-text)]">Signed out.</p>}
            <input type="hidden" name="next" value={next} />
            <input type="password" name="password" className="input w-full" placeholder="Dashboard password" autoComplete="current-password" aria-label="Dashboard password" autoFocus required />
            <SubmitButton>Sign in</SubmitButton>
          </form>
        )}
      </div>
    </Shell>
  );
}
