// Customer journeys: the ordered touchpoints before each order, and the full
// session-by-session timeline for one order or visitor.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { utcBounds, type Range } from "./tz";

const DAY = 86_400_000;

export type OrderPath = { orderId: string; name: string; ts: number; netSales: number; isFirstOrder: boolean; channels: string[]; firstTs: number | null };

/** Collapse repeats (email, email, meta -> email, meta) and cap the length. */
export function collapse(chs: string[], max = 6): string[] {
  const out: string[] = [];
  for (const c of chs) if (out[out.length - 1] !== c) out.push(c);
  return out.length > max ? [...out.slice(0, 2), "…", ...out.slice(-(max - 3))] : out;
}

async function personKeys(visitorIds: string[]) {
  const vs = await prisma.visitor.findMany({ where: { id: { in: visitorIds } }, select: { id: true, personId: true } });
  const personOf = new Map(vs.map((v) => [v.id, v.personId]));
  const personIds = [...new Set(vs.map((v) => v.personId).filter(Boolean))] as string[];
  const siblings = personIds.length ? await prisma.visitor.findMany({ where: { personId: { in: personIds } }, select: { id: true, personId: true } }) : [];
  const visitorsOfPerson = new Map<string, string[]>();
  for (const s of siblings) visitorsOfPerson.set(s.personId!, [...(visitorsOfPerson.get(s.personId!) ?? []), s.id]);
  return { personOf, visitorsOfPerson };
}

export async function orderPaths(range: Range, channels: string[], windowDays = 30): Promise<{ paths: OrderPath[]; unseen: number }> {
  const b = utcBounds(range);
  const orders = await prisma.order.findMany({
    where: { processedAt: b, cancelledAt: null, test: false, channelKey: { in: channels } },
    select: { id: true, name: true, processedAt: true, netSales: true, isFirstOrder: true, visitorId: true },
    orderBy: { processedAt: "desc" },
  });
  const seen = orders.filter((o) => o.visitorId);
  const { personOf, visitorsOfPerson } = await personKeys(seen.map((o) => o.visitorId!));
  const allVisitors = new Set<string>();
  for (const o of seen) {
    const p = personOf.get(o.visitorId!);
    for (const v of p ? visitorsOfPerson.get(p) ?? [o.visitorId!] : [o.visitorId!]) allVisitors.add(v);
  }
  const tps = await prisma.touchpoint.findMany({
    where: { visitorId: { in: [...allVisitors] }, ts: { gte: new Date(b.gte.getTime() - windowDays * DAY), lt: b.lt } },
    select: { visitorId: true, ts: true, channel: true }, orderBy: { ts: "asc" },
  });
  const byVisitor = new Map<string, { ts: number; channel: string }[]>();
  for (const t of tps) byVisitor.set(t.visitorId!, [...(byVisitor.get(t.visitorId!) ?? []), { ts: t.ts.getTime(), channel: t.channel }]);
  const paths: OrderPath[] = seen.map((o) => {
    const p = personOf.get(o.visitorId!);
    const vids = p ? visitorsOfPerson.get(p) ?? [o.visitorId!] : [o.visitorId!];
    const ts = o.processedAt.getTime();
    const touches = vids.flatMap((v) => byVisitor.get(v) ?? []).filter((t) => t.ts <= ts && t.ts >= ts - windowDays * DAY).sort((a, z) => a.ts - z.ts);
    return { orderId: o.id, name: o.name, ts, netSales: Number(o.netSales), isFirstOrder: o.isFirstOrder, channels: touches.map((t) => t.channel), firstTs: touches[0]?.ts ?? null };
  });
  return { paths, unseen: orders.length - seen.length };
}

export function summarizePaths(paths: OrderPath[]) {
  const top = new Map<string, { path: string[]; orders: number; revenue: number; days: number; newCustomers: number }>();
  const lengths = new Map<number, number>();
  const firstLast = new Map<string, Map<string, number>>();
  let touches = 0, days = 0, withTouches = 0;
  for (const p of paths) {
    if (!p.channels.length) continue;
    withTouches++;
    touches += p.channels.length;
    const d = p.firstTs ? (p.ts - p.firstTs) / DAY : 0;
    days += d;
    const c = collapse(p.channels);
    const k = c.join(">");
    const t = top.get(k) ?? { path: c, orders: 0, revenue: 0, days: 0, newCustomers: 0 };
    t.orders++; t.revenue += p.netSales; t.days += d; if (p.isFirstOrder) t.newCustomers++;
    top.set(k, t);
    const len = Math.min(p.channels.length, 10);
    lengths.set(len, (lengths.get(len) ?? 0) + 1);
    const f = p.channels[0], l = p.channels[p.channels.length - 1];
    const row = firstLast.get(f) ?? new Map<string, number>();
    row.set(l, (row.get(l) ?? 0) + 1);
    firstLast.set(f, row);
  }
  return {
    top: [...top.values()].sort((a, b) => b.orders - a.orders),
    lengths: [...lengths.entries()].sort((a, b) => a[0] - b[0]).map(([len, orders]) => ({ touches: len === 10 ? "10+" : String(len), orders })),
    firstLast,
    avgTouches: withTouches ? touches / withTouches : 0,
    avgDays: withTouches ? days / withTouches : 0,
    singleTouchShare: withTouches ? (lengths.get(1) ?? 0) / withTouches : 0,
    withTouches,
  };
}

export type TimelineSession = {
  id: string; visitorId: string; startedAt: Date; endedAt: Date; channel: string; source: string | null; campaign: string | null; landingPage: string | null;
  device: string | null; pageviews: number; engagedMs: number; maxStep: number; orderId: string | null;
  events: { ts: Date; type: string; path: string | null }[];
};

/** Every session of the person behind an order or visitor, oldest first. */
export async function timeline(opts: { orderId?: string; visitorId?: string }) {
  let visitorId = opts.visitorId ?? null;
  const order = opts.orderId ? await prisma.order.findUnique({ where: { id: opts.orderId }, include: { lines: true, credits: { where: { model: "house", window: 30 } } } }) : null;
  const survey = order ? await prisma.surveyResponse.findUnique({ where: { orderId: order.id } }) : null;
  if (order) visitorId = order.visitorId;
  if (!visitorId) return { order, survey, sessions: [] as TimelineSession[], visitors: [] as string[], orders: [] as { id: string; name: string; processedAt: Date; netSales: Prisma.Decimal }[] };
  const v = await prisma.visitor.findUnique({ where: { id: visitorId } });
  const visitors = v?.personId ? (await prisma.visitor.findMany({ where: { personId: v.personId }, select: { id: true } })).map((x) => x.id) : [visitorId];
  const until = order ? new Date(order.processedAt.getTime() + 3_600_000) : new Date();
  const sessions = await prisma.webSession.findMany({ where: { visitorId: { in: visitors }, startedAt: { lte: until } }, orderBy: { startedAt: "desc" }, take: 60 });
  const events = await prisma.event.findMany({
    where: { sessionId: { in: sessions.map((s) => s.id) }, type: { notIn: ["scroll", "web_vital", "page_hidden", "engaged"] } },
    select: { sessionId: true, ts: true, type: true, path: true }, orderBy: { ts: "asc" }, take: 2000,
  });
  const ev = new Map<string, TimelineSession["events"]>();
  for (const e of events) ev.set(e.sessionId, [...(ev.get(e.sessionId) ?? []), e]);
  const orders = await prisma.order.findMany({ where: { visitorId: { in: visitors } }, select: { id: true, name: true, processedAt: true, netSales: true }, orderBy: { processedAt: "asc" } });
  return {
    order, survey, visitors, orders,
    sessions: sessions.reverse().map((s) => ({ ...s, events: ev.get(s.id) ?? [] })) as TimelineSession[],
  };
}
