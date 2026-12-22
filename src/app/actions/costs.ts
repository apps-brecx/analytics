"use server";
import { requireEditor } from "@/lib/connect/owner";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { applyCosts } from "@/lib/costs";

const KINDS = ["fixed_monthly", "one_time", "pct_revenue", "per_order", "per_item", "payment_pct", "shipping_per_order", "channel_pct"];

export async function addExpense(fd: FormData) {
  await requireEditor();
  const kind = String(fd.get("kind"));
  const amount = Number(fd.get("amount"));
  const name = String(fd.get("name") || "").trim().slice(0, 80);
  if (!KINDS.includes(kind) || !Number.isFinite(amount) || !name) return;
  const rule = await prisma.expenseRule.create({ data: {
    name, kind, amount, category: String(fd.get("category") || "other"),
    fixedAdd: Number(fd.get("fixedAdd") || 0) || 0, gateway: (fd.get("gateway") as string) || null,
    channelKeys: String(fd.get("channels") || "").split(",").map((s) => s.trim()).filter(Boolean),
    startDate: new Date(String(fd.get("startDate") || new Date().toISOString().slice(0, 10))),
    endDate: fd.get("endDate") ? new Date(String(fd.get("endDate"))) : null,
  } });
  if (kind === "payment_pct" || kind === "shipping_per_order") await applyCosts({ OR: [{ paymentFees: null }, { shippingCost: null }, { shippingSource: "rule" }] });
  if (kind === "channel_pct" && rule.channelKeys.length) await applyCosts({ channelKey: { in: rule.channelKeys } });
  revalidatePath("/", "layout");
}

export async function deleteExpense(fd: FormData) {
  await requireEditor();
  const rule = await prisma.expenseRule.delete({ where: { id: String(fd.get("id")) } }).catch(() => null);
  if (rule?.kind === "channel_pct" && rule.channelKeys.length) await applyCosts({ channelKey: { in: rule.channelKeys } });
  revalidatePath("/", "layout");
}

export async function addManualSpend(fd: FormData) {
  await requireEditor();
  const amount = Number(fd.get("amount"));
  if (!Number.isFinite(amount)) return;
  await prisma.manualSpend.create({ data: { channel: String(fd.get("channel") || "affiliate"), label: String(fd.get("label") || "").slice(0, 80), date: new Date(String(fd.get("date"))), amount } });
  revalidatePath("/", "layout");
}

export async function deleteManualSpend(fd: FormData) {
  await requireEditor();
  await prisma.manualSpend.delete({ where: { id: String(fd.get("id")) } }).catch(() => {});
  revalidatePath("/", "layout");
}

/** A manual unit cost for a SKU from a date; beats Inventory Hub for that SKU from then on. */
export async function setManualCost(fd: FormData) {
  await requireEditor();
  const sku = String(fd.get("sku") || "").trim().toLowerCase();
  const cost = Number(fd.get("cost"));
  const from = String(fd.get("from") || new Date().toISOString().slice(0, 10));
  if (!sku || !Number.isFinite(cost) || cost < 0) return;
  await prisma.unitCost.upsert({
    where: { sku_effectiveFrom_source: { sku, effectiveFrom: new Date(from), source: "manual" } },
    create: { sku, effectiveFrom: new Date(from), cost, source: "manual", note: String(fd.get("note") || "").slice(0, 200) || null },
    update: { cost, note: String(fd.get("note") || "").slice(0, 200) || null },
  });
  await applyCosts({ lines: { some: { sku: { equals: sku, mode: "insensitive" } } }, processedAt: { gte: new Date(from) } });
  revalidatePath("/", "layout");
}

export async function setDefaultMargin(fd: FormData) {
  await requireEditor();
  const v = Number(fd.get("pct"));
  if (!Number.isFinite(v)) return;
  await prisma.setting.upsert({ where: { key: "default_margin_pct" }, create: { key: "default_margin_pct", value: v }, update: { value: v } });
  revalidatePath("/costs");
}
