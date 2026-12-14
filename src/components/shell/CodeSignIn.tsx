"use client";
import { useState, useTransition } from "react";
import { emailMeACode, signInWithCode } from "@/app/actions/users";

/** Type your email, get a 6-digit code, type it in. For people who aren't signed in to Google on this computer. */
export function CodeSignIn({ next, ready }: { next: string; ready: boolean }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();

  const send = () => start(async () => {
    setErr("");
    const r = await emailMeACode(email);
    if (!r.ok) { setErr(r.error ?? "That didn't work."); return; }
    setSent(true); setCode("");
  });
  const check = () => start(async () => {
    setErr("");
    const r = await signInWithCode(email, code, next); // goes to the dashboard when the code is right
    if (r && !r.ok) setErr(r.error ?? "That didn't work.");
  });

  if (!ready) return <p className="muted text-xs">Signing in with an email code isn&apos;t switched on yet.</p>;
  return sent ? (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); check(); }}>
      <p className="text-sm">If <b>{email}</b> is on the dashboard&apos;s list, a 6-digit code is on its way. It works for 10 minutes.</p>
      <input className="input w-full text-center text-lg tracking-[0.4em]" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
        inputMode="numeric" autoComplete="one-time-code" placeholder="000000" aria-label="Code from the email" autoFocus />
      {err && <p role="alert" className="text-xs text-[var(--bad-text)]">{err}</p>}
      <button type="submit" className="btn btn-primary w-full" disabled={pending || code.length !== 6}>{pending ? "Checking…" : "Sign in"}</button>
      <div className="flex justify-between text-xs">
        <button type="button" className="ui-link" onClick={() => { setSent(false); setErr(""); }}>Use another email</button>
        <button type="button" className="ui-link" disabled={pending} onClick={send}>Send a new code</button>
      </div>
    </form>
  ) : (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <input className="input w-full" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" aria-label="Your email" autoComplete="email" required />
      {err && <p role="alert" className="text-xs text-[var(--bad-text)]">{err}</p>}
      <button type="submit" className="btn w-full" disabled={pending || !email.includes("@")}>{pending ? "Sending…" : "Email me a code"}</button>
    </form>
  );
}
