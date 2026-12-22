/** Said above things a viewer can see but not change (lib/connect/owner.ts requireEditor). */
export function ViewOnly() {
  return <p className="muted text-xs" role="note">You have view access. To change things here, ask a workspace admin for the Editor level on the Brecx Team page.</p>;
}
