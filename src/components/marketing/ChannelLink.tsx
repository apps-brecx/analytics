import Link from "next/link";
import { channelLabel } from "@/lib/channels";
import { channelHref } from "@/lib/marketing-links";

/** A marketing channel's name that opens its channel page (plain text for channels without one). */
export function ChannelLink({ channel, keep = "", label, className = "rec-link" }: { channel: string; keep?: string; label?: React.ReactNode; className?: string }) {
  const href = channelHref(channel, keep);
  const text = label ?? channelLabel(channel);
  return href ? <Link className={className} href={href}>{text}</Link> : <>{text}</>;
}
