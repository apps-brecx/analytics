"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import { signOut } from "@/app/actions/users";
import { Popover } from "../ui/Popover";

export function initials(name: string) {
  const w = name.split(" ").filter(Boolean);
  return ((w[0]?.[0] ?? "?") + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase();
}

/** The round button at the right end of the header: your initials when signed in, otherwise a link to Sign in. */
export function UserMenu({ me }: { me: { name: string; email: string } | null }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const path = usePathname();
  if (!me) {
    return (
      <Link href={`/signin?next=${encodeURIComponent(path)}`} className="who-btn" title="Sign in to keep your own dates and home screen" aria-label="Sign in">
        <PersonIcon />
      </Link>
    );
  }
  return (
    <>
      <button ref={btn} type="button" className="who-btn" aria-haspopup="dialog" aria-expanded={open} aria-label={`Signed in as ${me.name}`} title={me.name} onClick={() => setOpen(!open)}>
        {initials(me.name)}
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} label="Your account" className="ui-menu-pop">
        <div className="min-w-[14rem]">
          <div className="text-sm font-medium">{me.name}</div>
          <div className="muted mb-2 text-xs">{me.email}</div>
          <div className="space-y-0.5 border-t border-[var(--border)] pt-1.5">
            <Link href="/settings#people" className="who-row" onClick={() => setOpen(false)}>People and sign-in</Link>
            <form action={signOut}><button type="submit" className="who-row">Sign out</button></form>
          </div>
        </div>
      </Popover>
    </>
  );
}

function PersonIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden><circle cx="8" cy="5.5" r="2.75" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M2.75 14c.6-2.6 2.7-4 5.25-4s4.65 1.4 5.25 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>;
}
