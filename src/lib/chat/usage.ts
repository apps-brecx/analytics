// The daily allowance shared by everything that spends the store's Claude account from the
// dashboard: questions in the Ask panel and visit breakdowns. Kept in one Setting row per day.
import { prisma } from "../db";
import { todayKey } from "../tz";
import type { Usage } from "./run";

export const DAILY_LIMIT = Number(process.env.AI_CHAT_DAILY_LIMIT) || 200;
const USAGE_KEY = "chat_usage";
export type Day = { day: string; questions: number; input: number; output: number; analyses?: number };

export async function usageToday(): Promise<Day> {
  const row = await prisma.setting.findUnique({ where: { key: USAGE_KEY } });
  const v = row?.value as Day | undefined;
  return v && v.day === todayKey() ? v : { day: todayKey(), questions: 0, input: 0, output: 0 };
}

/** questions counts toward the daily limit; a visit breakdown counts as one question. */
export async function addUsage(add: { questions?: number; analyses?: number; usage?: Usage }) {
  const d = await usageToday(), u = add.usage;
  const value: Day = { day: d.day, questions: d.questions + (add.questions ?? 0), input: d.input + (u ? u.input + u.cacheRead + u.cacheWrite : 0), output: d.output + (u?.output ?? 0), analyses: (d.analyses ?? 0) + (add.analyses ?? 0) };
  await prisma.setting.upsert({ where: { key: USAGE_KEY }, create: { key: USAGE_KEY, value }, update: { value } });
}
