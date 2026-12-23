// Identity stitching: which browsers (visitors) belong to one shopper (person).
//
// A browser's own id (_sa_vid) dies when cookies are cleared, and Safari wipes it after 7 days
// without a visit. Every time a shopper shows something that identifies them, we record it as a
// key: their email or phone (hashed), Shopify customer id, Klaviyo email click id (hashed), or
// Shopify's own browser id (clientId, from the Shopify pixel). When a key turns up on a second
// browser, both browsers join one Person, so the visits before and after count as one journey.
//
// Rules that keep two real people apart:
// - Two persons with different emails are never merged. A shared device moves to whoever
//   identified on it most recently.
// - Shopify's browser id ("client") and our own earlier id for the same browser ("browser") are weak keys: it only joins anonymous visitors or an
//   anonymous visitor to a known person, never two known people.
import { createHash } from "node:crypto";
import { prisma } from "./db";
import { settleMatches } from "./signal-match";

export type KeyKind = "email" | "phone" | "customer" | "client" | "kx" | "browser";
export type Key = { kind: KeyKind; value: string };

const HEX64 = /^[a-f0-9]{64}$/;
const SAFE = /^[A-Za-z0-9_.:-]{6,128}$/;
/** Our own earlier visitor id for this browser, recovered from a backup copy in the browser. */
const BROWSER = /^[A-Za-z0-9_-]{8,64}$/;
/** Weak keys only join anonymous visitors, or an anonymous visitor to a known person. */
export const WEAK: KeyKind[] = ["client", "browser"];

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const hashEmail = (e?: string | null) => (e && /@/.test(e) ? sha256(e.trim().toLowerCase()) : null);
/** Phone numbers hash on their digits; 10-digit US numbers get their country code first. */
export function hashPhone(p?: string | null) {
  if (!p) return null;
  let d = String(p).replace(/\D/g, "");
  if (d.length === 10) d = "1" + d;
  return d.length >= 8 && d.length <= 15 ? sha256(d) : null;
}

/** Drop anything malformed; one entry per kind+value. */
export function cleanKeys(keys: (Key | null | undefined | false)[]): Key[] {
  const out = new Map<string, Key>();
  for (const k of keys) {
    if (!k || typeof k.value !== "string") continue;
    const v = k.kind === "email" || k.kind === "phone" || k.kind === "kx" ? k.value.toLowerCase() : k.value;
    const ok = k.kind === "email" || k.kind === "phone" || k.kind === "kx" ? HEX64.test(v) : k.kind === "customer" ? /^\d{1,20}$/.test(v) : k.kind === "client" ? SAFE.test(v) : k.kind === "browser" ? BROWSER.test(v) : false;
    if (ok) out.set(`${k.kind}:${v}`, { kind: k.kind, value: v });
  }
  return [...out.values()];
}

export type Candidate = { id: string; emailHash: string | null; createdAt: Date };
export type Plan = { target: Candidate | null; createWithEmail: string | null; mergeIds: string[]; setEmail: string | null };

/**
 * Decide which person this visitor belongs to, given the persons its keys point at.
 * `presentedEmail` is the email this visitor just identified with (directly, or through a
 * customer id or Klaviyo click), if any. `own` is the visitor's current person.
 */
export function planLink(cands: Candidate[], own: string | null, presentedEmail: string | null, onlyWeak: boolean): Plan {
  const byAge = [...cands].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const anon = byAge.filter((c) => !c.emailHash);
  const known = byAge.filter((c) => c.emailHash);
  let target: Candidate | null = null;
  if (presentedEmail) {
    target = known.find((c) => c.emailHash === presentedEmail) ?? null;
    if (!target) {
      // Give the email to an anonymous person if there is one, else start a new person.
      target = anon[0] ?? null;
      return { target, createWithEmail: target ? null : presentedEmail, mergeIds: anon.slice(target ? 1 : 0).map((c) => c.id), setEmail: target ? presentedEmail : null };
    }
  } else if (known.length) {
    const emails = new Set(known.map((c) => c.emailHash));
    const mine = known.find((c) => c.id === own);
    // A weak key (Shopify's browser id) shared with someone else's known person: keep what we have.
    if (onlyWeak && mine && emails.size > 1) target = mine;
    else target = mine ?? known[0];
  } else {
    target = anon[0] ?? null;
  }
  return { target, createWithEmail: null, mergeIds: anon.filter((c) => c.id !== target?.id).map((c) => c.id), setEmail: null };
}

/**
 * Record keys for a visitor and join it to the right person. Safe to call often:
 * when nothing new is learned it makes two small reads.
 */
export async function linkVisitor(visitorId: string, raw: (Key | null | undefined | false)[]): Promise<string | null> {
  let keys = cleanKeys(raw);
  if (!keys.length) return null;
  const v = await prisma.visitor.findUnique({ where: { id: visitorId }, select: { personId: true } });
  if (!v) return null;

  // A customer id brings that customer's email with it.
  const cust = keys.find((k) => k.kind === "customer");
  if (cust && !keys.some((k) => k.kind === "email")) {
    const c = await prisma.customer.findUnique({ where: { id: cust.value }, select: { emailHash: true } });
    if (c?.emailHash) keys = cleanKeys([...keys, { kind: "email", value: c.emailHash }]);
  }

  const rows = await prisma.identityKey.findMany({ where: { OR: keys.map((k) => ({ kind: k.kind, value: k.value })) } });
  const emails = keys.filter((k) => k.kind === "email").map((k) => k.value);
  const legacy = emails.length ? await prisma.person.findMany({ where: { emailHash: { in: emails } }, select: { id: true } }) : [];
  const otherVisitors = [...new Set(rows.filter((r) => !r.personId && r.visitorId && r.visitorId !== visitorId).map((r) => r.visitorId!))];
  const ov = otherVisitors.length ? await prisma.visitor.findMany({ where: { id: { in: otherVisitors } }, select: { id: true, personId: true } }) : [];
  const personIds = new Set([v.personId, ...rows.map((r) => r.personId), ...legacy.map((p) => p.id), ...ov.map((o) => o.personId)].filter(Boolean) as string[]);
  const onlyWeak = keys.every((k) => WEAK.includes(k.kind));
  const now = new Date();

  // First sighting of a weak key on a browser with no person: just remember which browser had it.
  if (!personIds.size && !ov.length && onlyWeak) {
    await prisma.identityKey.createMany({ data: keys.map((k) => ({ ...k, visitorId })), skipDuplicates: true });
    return null;
  }

  const cands = personIds.size ? await prisma.person.findMany({ where: { id: { in: [...personIds] } }, select: { id: true, emailHash: true, createdAt: true } }) : [];
  const presented = emails[0] ?? null;
  const plan = planLink(cands, v.personId, presented, onlyWeak);

  let targetId: string;
  if (plan.target) targetId = plan.target.id;
  else {
    const p = await prisma.person.create({ data: { emailHash: plan.createWithEmail, customerId: cust?.value ?? null } });
    targetId = p.id;
  }
  if (plan.mergeIds.length) {
    await prisma.visitor.updateMany({ where: { personId: { in: plan.mergeIds } }, data: { personId: targetId } });
    await prisma.identityKey.updateMany({ where: { personId: { in: plan.mergeIds } }, data: { personId: targetId } });
    await prisma.person.deleteMany({ where: { id: { in: plan.mergeIds }, emailHash: null } });
  }
  if (plan.setEmail || (cust && plan.target && !plan.target.emailHash)) {
    await prisma.person.update({ where: { id: targetId }, data: { ...(plan.setEmail ? { emailHash: plan.setEmail } : {}), ...(cust ? { customerId: cust.value } : {}) } }).catch(() => {});
  }
  // This browser, and browsers that only shared a key so far, join the target.
  const join = [visitorId, ...ov.filter((o) => !o.personId || plan.mergeIds.includes(o.personId)).map((o) => o.id)];
  await prisma.visitor.updateMany({ where: { id: { in: join } }, data: { personId: targetId } });
  if (presented) {
    await prisma.visitor.updateMany({ where: { id: visitorId }, data: { saidEmail: presented } });
    await settleMatches(visitorId, presented);
  }

  // Keys: new ones go to the target; ones that only pointed at a browser, or at a merged
  // person, move to it. A key that belongs to another known person stays with them.
  await prisma.identityKey.createMany({ data: keys.map((k) => ({ ...k, personId: targetId })), skipDuplicates: true });
  const movable = rows.filter((r) => !r.personId || r.personId === targetId || plan.mergeIds.includes(r.personId));
  if (movable.length) await prisma.identityKey.updateMany({ where: { OR: movable.map((r) => ({ kind: r.kind, value: r.value })) }, data: { personId: targetId, lastSeen: now } });
  return targetId;
}

/** The visitor a person was most recently seen as, at or before a moment (for orders the pixel missed). */
export async function latestVisitorBefore(personKeys: Key[], at: Date): Promise<string | null> {
  const keys = cleanKeys(personKeys);
  if (!keys.length) return null;
  const rows = await prisma.identityKey.findMany({ where: { OR: keys.map((k) => ({ kind: k.kind, value: k.value })), personId: { not: null } }, select: { personId: true } });
  const emails = keys.filter((k) => k.kind === "email").map((k) => k.value);
  const legacy = emails.length ? await prisma.person.findMany({ where: { emailHash: { in: emails } }, select: { id: true } }) : [];
  const ids = [...new Set([...rows.map((r) => r.personId!), ...legacy.map((p) => p.id)])];
  if (!ids.length) return null;
  const s = await prisma.webSession.findFirst({
    where: { visitor: { personId: { in: ids } }, startedAt: { lte: at, gte: new Date(at.getTime() - 90 * 86_400_000) }, isBot: false },
    orderBy: { startedAt: "desc" }, select: { visitorId: true },
  });
  return s?.visitorId ?? null;
}
