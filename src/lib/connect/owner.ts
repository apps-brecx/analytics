// Who may change settings and see single-shopper records.
//
// History: an "owner browser" lock used to live here (first browser wins; clearing cookies lost it).
// It is gone for good, and so is the single dashboard password. Now there are people who sign in
// with Google or their Brecx account (src/lib/users.ts):
// - While "Require sign-in" is off (the default), every browser can do everything, as before.
// - Once it is on, only signed-in people can see or change anything.
//
// - Someone Brecx lets in as a viewer (src/lib/brecx.ts) sees everything and keeps their own things (home
//   screen, lists, reports), but can't change what everyone sees, or send data out of the dashboard.
//
// The exported names (ownerState, requireOwner) are kept so callers need no change.
import { canView, currentUser, signinRequired } from "../users";

export async function ownerState() {
  return { claimed: await signinRequired(), isOwner: await canView(), canEdit: await canEdit(), code: null as string | null };
}

/** Throws unless this browser may make changes (anyone, unless sign-in is required). */
export async function requireOwner() {
  if (!(await canView())) throw new Error("Sign in first: open the Sign in page.");
}

async function canEdit() {
  return (await canView()) && (await currentUser())?.role !== "viewer";
}

/** Throws unless this browser may change things for everyone: requireOwner(), and not a viewer. */
export async function requireEditor() {
  await requireOwner();
  if (!(await canEdit())) throw new Error("You can look but not change this. Ask a workspace admin for the Editor level on the Brecx admin page.");
}
