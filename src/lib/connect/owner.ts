// Who may change settings and see single-shopper records.
//
// History: an "owner browser" lock used to live here (first browser wins; clearing cookies lost it).
// It is gone for good, and so is the single dashboard password. Now there are people with their own
// sign-in (src/lib/users.ts):
// - While "Require sign-in" is off (the default), every browser can do everything, as before.
// - Once it is on, only signed-in people can see or change anything.
//
// The exported names (ownerState, requireOwner) are kept so callers need no change.
import { canView, signinRequired } from "../users";

export async function ownerState() {
  return { claimed: await signinRequired(), isOwner: await canView(), code: null as string | null };
}

/** Throws unless this browser may make changes (anyone, unless sign-in is required). */
export async function requireOwner() {
  if (!(await canView())) throw new Error("Sign in first: open the Sign in page.");
}
