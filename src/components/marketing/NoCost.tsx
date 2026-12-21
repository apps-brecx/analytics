import Link from "next/link";

/**
 * Channels whose cost comes from a connection we may not have yet. With no cost loaded the cell says
 * so, instead of a dash that reads as "free".
 */
const COST_SOURCE: Record<string, { from: string; why: string }> = {
  affiliate: { from: "Impact", why: "Affiliate commissions come from Impact, which isn't connected yet, so this channel's cost is unknown, not zero." },
};

export function SpendCell({ channel, spend, children }: { channel: string; spend: number; children: React.ReactNode }) {
  const src = COST_SOURCE[channel];
  if (spend || !src) return <>{children}</>;
  return <Link href="/connections" className="muted text-xs underline" title={src.why}>cost unknown</Link>;
}
