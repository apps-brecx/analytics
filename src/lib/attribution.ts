// Attribution models. Pure functions, no database.
//
// The rule that makes this different from ad platforms: for every order and
// every model, the weights of its touchpoints add up to exactly 1, so total
// credited revenue always equals real revenue. Nothing is double counted.
// The one deliberate exception is "triple" (Triple Attribution), which credits
// the whole order to every channel touched, the way ad platforms count, so it
// can be held up against their claims. Its totals run above real sales.
import { MARKETING_CHANNELS } from "./channels";

export type Touch = {
  ts: number;            // ms
  channel: string;       // marketing channel key
  platform?: string | null;
  campaignId?: string | null;
  adsetId?: string | null;
  adId?: string | null;
  isClick?: boolean;
};

export type Credit = Omit<Touch, "ts" | "isClick"> & { weight: number };

export const WINDOWS = [1, 7, 30, 90];
export const RULE_MODELS = ["first_click", "last_click", "last_non_direct", "linear", "linear_paid", "time_decay", "position", "triple"] as const;
// Display order: the models that split each order once, then Triple Attribution, which overlaps.
export const ALL_MODELS = ["first_click", "last_click", "last_non_direct", "linear", "linear_paid", "time_decay", "position", "markov", "house", "triple"] as const;
export type Model = (typeof ALL_MODELS)[number];
/** Models that may credit one order more than once (so their totals are not real sales). */
export const OVERLAPPING_MODELS: readonly Model[] = ["triple"];

export const MODEL_LABELS: Record<Model, string> = {
  first_click: "First click",
  last_click: "Last click",
  last_non_direct: "Last non-direct click",
  linear: "Linear",
  linear_paid: "Linear paid",
  time_decay: "Time decay",
  position: "Position based (40/20/40)",
  triple: "Triple Attribution",
  markov: "Data-driven (Markov)",
  house: "Our model",
};
/** "Our model" or "Last click model", for headings. */
export const modelTitle = (m: Model) => (m === "house" ? "Our model" : `${MODEL_LABELS[m]} model`);
/** "our model" or "the Last click model", inside a sentence. */
export const byModel = (m: Model) => (m === "house" ? "our model" : `the ${MODEL_LABELS[m]} model`);

/** One or two plain sentences per model, shown when you hover a model wherever one is chosen. */
export const MODEL_HELP: Record<Model, string> = {
  first_click: "All credit goes to the first click that brought the customer in. Shows what starts journeys.",
  last_click: "All credit goes to the last click before the order, even a direct visit. Shows what closes sales.",
  last_non_direct: "All credit goes to the last click that was not a direct visit, so typing in the site address does not take credit from the ad or email before it.",
  linear: "Credit is split equally across every click before the order. A direct visit (typed address, bookmark) only counts when nothing else was clicked.",
  linear_paid: "Credit is split equally across the paid ad clicks only (Meta, Google, TikTok...). Orders with no ad click are split across their other clicks; a direct visit only counts when nothing else was clicked.",
  triple: "Each channel the customer clicked gets the whole order, credited to its last ad. Counts like the ad platforms do, so one order can count for several channels and the total is more than real sales.",
  time_decay: "Every click gets credit, and more the closer it was to the order: a click 7 days earlier counts half as much. A direct visit (typed address, bookmark) only counts when nothing else was clicked.",
  position: "40% to the first click, 40% to the last, and the other 20% shared by the clicks in between. A direct visit (typed address, bookmark) only counts when nothing else was clicked.",
  markov: "Credit by how much sales would drop if the channel were taken out of real customer journeys, including journeys that did not end in an order. A direct visit (typed address, bookmark) only counts when nothing else was clicked.",
  house: "Our own model. Half of each order goes to the last click before it, and the other half is split by Data-driven, corrected with post-purchase survey answers when there are any. Every order counts exactly once. A direct visit (typed address, bookmark) only counts when nothing else was clicked.",
};

const DAY = 86_400_000;

/** Touchpoints that count for an order: clicks within the window before it. */
export function eligibleTouches(touches: Touch[], orderTs: number, windowDays: number): Touch[] {
  const from = orderTs - windowDays * DAY;
  return touches
    .filter((t) => t.ts <= orderTs && t.ts >= from && t.isClick !== false)
    .sort((a, b) => a.ts - b.ts);
}

const DIRECT: Credit = { channel: "direct", weight: 1 };
const isPaid = (t: Touch) => Boolean((MARKETING_CHANNELS as Record<string, { paid: boolean }>)[t.channel]?.paid);

function toCredit(t: Touch, weight: number): Credit {
  return { channel: t.channel, platform: t.platform ?? null, campaignId: t.campaignId ?? null, adsetId: t.adsetId ?? null, adId: t.adId ?? null, weight };
}

/** Merge credits that point at the same channel/campaign/adset/ad. */
export function mergeCredits(cs: Credit[]): Credit[] {
  const m = new Map<string, Credit>();
  for (const c of cs) {
    const k = [c.channel, c.platform, c.campaignId, c.adsetId, c.adId].join("|");
    const prev = m.get(k);
    if (prev) prev.weight += c.weight; else m.set(k, { ...c });
  }
  return [...m.values()];
}

export function ruleCredits(model: (typeof RULE_MODELS)[number], touches: Touch[], orderTs: number, halfLifeDays = 7): Credit[] {
  const t = touches;
  if (!t.length) return [DIRECT];
  switch (model) {
    case "first_click": return [toCredit(t[0], 1)];
    case "last_click": return [toCredit(t[t.length - 1], 1)];
    case "last_non_direct": {
      const nd = [...t].reverse().find((x) => x.channel !== "direct");
      return [toCredit(nd ?? t[t.length - 1], 1)];
    }
    case "linear": return mergeCredits(t.map((x) => toCredit(x, 1 / t.length)));
    case "linear_paid": {
      const paid = t.filter(isPaid);
      const use = paid.length ? paid : t;
      return mergeCredits(use.map((x) => toCredit(x, 1 / use.length)));
    }
    case "triple": {
      // Last touch of each channel gets the full order. Direct only counts when nothing else was clicked.
      const last = new Map<string, Touch>();
      for (const x of t) last.set(x.channel, x);
      if (last.size > 1) last.delete("direct");
      return [...last.values()].map((x) => toCredit(x, 1));
    }
    case "time_decay": {
      const w = t.map((x) => Math.pow(0.5, (orderTs - x.ts) / (halfLifeDays * DAY)));
      const s = w.reduce((a, b) => a + b, 0);
      return mergeCredits(t.map((x, i) => toCredit(x, w[i] / s)));
    }
    case "position": {
      if (t.length === 1) return [toCredit(t[0], 1)];
      if (t.length === 2) return mergeCredits([toCredit(t[0], 0.5), toCredit(t[1], 0.5)]);
      const mid = 0.2 / (t.length - 2);
      return mergeCredits(t.map((x, i) => toCredit(x, i === 0 || i === t.length - 1 ? 0.4 : mid)));
    }
  }
}

// ------------------------------------------------------------------ Markov

export type Path = { channels: string[]; converted: boolean; count?: number };

/**
 * Removal effect per channel from a first-order Markov chain over journeys
 * (converting and not). Returns each channel's share of the total removal
 * effect, which sums to 1.
 */
export function markovWeights(paths: Path[]): Record<string, number> {
  const START = "__start", CONV = "__conv", NULL = "__null";
  const trans = new Map<string, Map<string, number>>();
  const add = (a: string, b: string, n: number) => {
    const row = trans.get(a) ?? new Map<string, number>();
    row.set(b, (row.get(b) ?? 0) + n);
    trans.set(a, row);
  };
  const channels = new Set<string>();
  for (const p of paths) {
    const seq = p.channels.filter((c, i, arr) => i === 0 || arr[i - 1] !== c); // collapse repeats
    if (!seq.length) continue;
    seq.forEach((c) => channels.add(c));
    const n = p.count ?? 1;
    const full = [START, ...seq, p.converted ? CONV : NULL];
    for (let i = 0; i < full.length - 1; i++) add(full[i], full[i + 1], n);
  }
  const probs = new Map<string, Map<string, number>>();
  for (const [a, row] of trans) {
    const tot = [...row.values()].reduce((x, y) => x + y, 0);
    probs.set(a, new Map([...row].map(([b, n]) => [b, n / tot])));
  }
  const convProb = (removed: string | null): number => {
    // value iteration: v(s) = sum p(s,t) v(t); v(conv)=1, v(null)=0, v(removed)=0
    const states = [START, ...channels];
    const v = new Map<string, number>(states.map((s) => [s, 0]));
    for (let it = 0; it < 200; it++) {
      let delta = 0;
      for (const s of states) {
        if (s === removed) continue;
        let val = 0;
        for (const [t, p] of probs.get(s) ?? []) {
          if (t === CONV) val += p;
          else if (t === NULL || t === removed) continue;
          else val += p * (v.get(t) ?? 0);
        }
        delta = Math.max(delta, Math.abs(val - (v.get(s) ?? 0)));
        v.set(s, val);
      }
      if (delta < 1e-9) break;
    }
    return v.get(START) ?? 0;
  };
  const base = convProb(null);
  const effects: Record<string, number> = {};
  if (base <= 0) return effects;
  let total = 0;
  for (const c of channels) {
    const e = Math.max(0, 1 - convProb(c) / base);
    effects[c] = e;
    total += e;
  }
  if (total <= 0) return effects;
  for (const c of Object.keys(effects)) effects[c] /= total;
  return effects;
}

/**
 * Split one order across its touchpoints using channel weights (Markov removal
 * effects, optionally multiplied by survey and incrementality factors). Within
 * a channel, credit is split evenly across that channel's touchpoints.
 */
export function weightedCredits(touches: Touch[], channelWeight: Record<string, number>, fallbackModel: (typeof RULE_MODELS)[number] = "linear", orderTs = Date.now()): Credit[] {
  if (!touches.length) return [DIRECT];
  const byChannel = new Map<string, Touch[]>();
  for (const t of touches) byChannel.set(t.channel, [...(byChannel.get(t.channel) ?? []), t]);
  const raw = [...byChannel.keys()].map((c) => [c, channelWeight[c] ?? 0] as const);
  const sum = raw.reduce((a, [, w]) => a + w, 0);
  if (sum <= 0) return ruleCredits(fallbackModel, touches, orderTs);
  const out: Credit[] = [];
  for (const [c, w] of raw) {
    const ts = byChannel.get(c)!;
    for (const t of ts) out.push(toCredit(t, w / sum / ts.length));
  }
  return mergeCredits(out);
}

/**
 * House channel factors: Markov weight x survey correction x incrementality
 * factor. Survey correction = (survey share / click-credit share), smoothed
 * and capped to [0.5, 2] so a small survey sample can't swing it wildly.
 */
export function houseFactors(opts: {
  markov: Record<string, number>;
  surveyShare?: Record<string, number>;   // share of survey answers mapped to channel
  clickShare?: Record<string, number>;    // share of last-non-direct credit by channel
  surveyN?: number;                        // number of survey answers
  incremental?: Record<string, number>;   // from tests / MMM, default 1
}): Record<string, number> {
  const { markov, surveyShare = {}, clickShare = {}, surveyN = 0, incremental = {} } = opts;
  const trust = Math.min(1, surveyN / 400); // full trust at 400+ answers
  const out: Record<string, number> = {};
  for (const [c, w] of Object.entries(markov)) {
    let corr = 1;
    const s = surveyShare[c], k = clickShare[c];
    if (s != null && k != null && k > 0) {
      const raw = Math.min(2, Math.max(0.5, s / k));
      corr = 1 + (raw - 1) * trust;
    }
    out[c] = w * corr * (incremental[c] ?? 1);
  }
  return out;
}

/**
 * Models that share an order across several clicks. In these, a direct visit (typing the address,
 * a bookmark) only gets credit when the whole journey was direct: coming back on your own after an
 * ad or email does not take part of the sale from it. Same rule as Google Analytics.
 * First click, Last click and Last non-direct keep their literal meaning.
 */
export const SKIP_DIRECT_MODELS: readonly Model[] = ["linear", "linear_paid", "time_decay", "position", "markov", "house"];

/**
 * The part of each order our model gives straight to the last click that wasn't a direct visit; the channel weights
 * split the rest. Weights alone ignore which click closed the sale, and leave a channel that is new with almost nothing.
 */
export const HOUSE_LAST_CLICK = 0.5;

/**
 * Credits for one order under any model. `noTouch` is the channel an order gets when no click
 * was seen at all: "direct" for the website, "shop_app" for orders placed in the Shop app.
 */
export function creditsFor(model: Model, touches: Touch[], orderTs: number, windowDays: number, weights?: { markov?: Record<string, number>; house?: Record<string, number> }, noTouch = "direct"): Credit[] {
  let t = eligibleTouches(touches, orderTs, windowDays);
  if (!t.length) return [{ channel: noTouch, weight: 1 }];
  if (SKIP_DIRECT_MODELS.includes(model) && t.some((x) => x.channel !== "direct")) t = t.filter((x) => x.channel !== "direct");
  if (model === "markov") return weightedCredits(t, weights?.markov ?? {}, "linear", orderTs);
  if (model === "house") {
    const scale = (cs: Credit[], by: number) => cs.map((c) => ({ ...c, weight: c.weight * by }));
    return mergeCredits([
      ...scale(ruleCredits("last_non_direct", t, orderTs), HOUSE_LAST_CLICK),
      ...scale(weightedCredits(t, weights?.house ?? weights?.markov ?? {}, "position", orderTs), 1 - HOUSE_LAST_CLICK),
    ]);
  }
  return ruleCredits(model, t, orderTs);
}
