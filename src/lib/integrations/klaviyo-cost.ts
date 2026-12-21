// Klaviyo's monthly plan cost, with no one typing it in.
// Klaviyo's API reports the plan size (billing-usage: active profiles cap, email sends cap, included
// SMS credits) but not the price, and Klaviyo isn't billed through Shopify. So the cost is an ESTIMATE:
// the plan size from the API, priced from Klaviyo's published list prices (klaviyo.com/pricing, read
// 2026-12-21). The tier is re-read every hour, so an auto-upgrade is picked up on its own. A plan we
// can't price (not in the table, or not the Email plan) gives no number at all: never $0 or an old price.
import { prisma } from "../db";
import { addDayKey, todayKey } from "../tz";
import { k } from "./klaviyo";

export const KLAVIYO_COST_LABEL = "Klaviyo plan (estimate from Klaviyo list price)";

/** Klaviyo Email plan list price per month (USD) by active-profile cap, from klaviyo.com/pricing on 2026-12-21. */
export const EMAIL_PLAN_PRICE: Record<number, number> = {
  500: 20, 1000: 30, 1500: 45, 2500: 60, 3000: 70, 3500: 80, 5000: 100, 5500: 110, 6000: 130, 6500: 140,
  10000: 150, 10500: 175, 11000: 200, 11500: 225, 12000: 250, 12500: 275, 13000: 300, 13500: 325, 15000: 350,
  20000: 375, 25000: 400, 26000: 425, 27000: 450, 28000: 475, 30000: 500, 35000: 550, 40000: 600, 45000: 650,
  50000: 720, 55000: 790, 60000: 860, 65000: 930, 70000: 1000, 75000: 1070, 80000: 1140, 85000: 1205, 90000: 1265,
  95000: 1325, 100000: 1380, 105000: 1440, 110000: 1495, 115000: 1555, 120000: 1610, 125000: 1670, 130000: 1725,
  135000: 1785, 140000: 1840, 145000: 1900, 150000: 1955,
};

type Usage = { id: string; attributes: { usage_max: number | null; period_start: string | null; period_end: string | null } };

/**
 * Monthly list price for the plan the usage describes, or null when it can't be priced.
 * The Email plan comes with $5 of SMS credit and 10 email sends per profile; anything else
 * (Marketing plan, paid SMS, custom plans) isn't in the table and stays unknown.
 */
export function planPrice(usage: Usage[]): { monthly: number; profiles: number } | null {
  const max = (id: string) => usage.find((u) => u.id === id)?.attributes.usage_max ?? null;
  const profiles = max("active_profiles"), sends = max("email_sends"), sms = max("sms_credits");
  if (!profiles || !(profiles in EMAIL_PLAN_PRICE)) return null;
  if (sends != null && sends !== profiles * 10) return null;
  if (sms != null && sms > 5) return null;
  return { monthly: EMAIL_PLAN_PRICE[profiles], profiles };
}

/** Days in the month of a day key. */
const monthDays = (day: string) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).getUTCDate();

/**
 * Live task: prices the current plan and spreads it over each day of the current billing period up
 * to today (monthly price / days in that month), replacing earlier estimate rows for those days.
 * Unknown plan -> the period's estimate rows are removed and Setting klaviyo_cost says why.
 */
export async function klaviyoCostLive() {
  const res = await k<{ data: Usage[] }>("/billing-usage/");
  const price = planPrice(res.data);
  const periodStart = res.data.find((u) => u.id === "active_profiles")?.attributes.period_start?.slice(0, 10) ?? todayKey();
  const from = periodStart > addDayKey(todayKey(), -40) ? periodStart : addDayKey(todayKey(), -40);
  const to = todayKey();
  const days: string[] = [];
  for (let d = from; d <= to; d = addDayKey(d, 1)) days.push(d);
  await prisma.$transaction([
    prisma.manualSpend.deleteMany({ where: { channel: "email", label: KLAVIYO_COST_LABEL, date: { gte: new Date(from), lte: new Date(to) } } }),
    ...(price ? [prisma.manualSpend.createMany({ data: days.map((d) => ({ channel: "email", label: KLAVIYO_COST_LABEL, date: new Date(d), amount: Math.round((price.monthly / monthDays(d)) * 100) / 100 })) })] : []),
  ]);
  const value = price ? { known: true, monthly: price.monthly, profiles: price.profiles, from, at: new Date().toISOString() } : { known: false, why: "Klaviyo's plan isn't in Klaviyo's published Email plan prices", at: new Date().toISOString() };
  await prisma.setting.upsert({ where: { key: "klaviyo_cost" }, create: { key: "klaviyo_cost", value }, update: { value } });
  return value;
}
