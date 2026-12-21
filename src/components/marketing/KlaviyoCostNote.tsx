import { prisma } from "@/lib/db";
import { fmt } from "@/lib/format";

/**
 * Small line under Email's spend: says that part of it is Klaviyo's plan priced from Klaviyo's list
 * price (an estimate), or that Klaviyo's cost is unknown. Nothing when Klaviyo's cost was never read.
 */
export async function KlaviyoCostNote() {
  const s = (await prisma.setting.findUnique({ where: { key: "klaviyo_cost" } }))?.value as { known?: boolean; monthly?: number; profiles?: number; why?: string } | undefined;
  if (!s) return null;
  if (s.known) return <span className="muted block text-xs" title={`Includes Klaviyo's plan for ${fmt(s.profiles ?? 0, "int")} contacts at ${fmt(s.monthly ?? 0, "money")}/month: Klaviyo's published list price for that plan size, spread over the days. Klaviyo's API gives the plan size but not the price, so a discount wouldn't show.`}>incl. Klaviyo estimate</span>;
  return <span className="block text-xs" style={{ color: "var(--warn-text)" }} title={`${s.why ?? "Klaviyo's plan can't be priced"}, so Klaviyo's cost is left out rather than guessed.`}>Klaviyo cost unknown</span>;
}
