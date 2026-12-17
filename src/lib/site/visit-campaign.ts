// The ad campaign and ad group (ad set) a paid visit came from, by name, with their dashboard pages.
// Google visits use the click's gclid (GoogleAdClick); otherwise the ids in the link's campaign/content tags.
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { AD_NAME_COLS, AD_NAME_JOIN } from "./queries";

export type VisitCampaign = { campaign: { name: string; href: string } | null; adGroup: { name: string; href: string; label: string } | null };

const href = (key: string) => `/ads/${encodeURIComponent(key)}`;

/** Campaign and ad group names for each paid visit that has one. */
export async function visitCampaigns(ids: string[]): Promise<Map<string, VisitCampaign>> {
  const out = new Map<string, VisitCampaign>();
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return out;
  const rows = await prisma.$queryRaw<{ id: string; campaignKey: string | null; campaignName: string | null; adGroupKey: string | null; adGroupName: string | null }[]>`
    SELECT s.id, ${AD_NAME_COLS} FROM "WebSession" s ${AD_NAME_JOIN}
     WHERE s.id IN (${Prisma.join(uniq)}) AND right(s.channel, 5) = '_paid'`;
  for (const r of rows) {
    if (!r.campaignName && !r.adGroupName) continue;
    out.set(r.id, {
      campaign: r.campaignKey && r.campaignName ? { name: r.campaignName, href: href(r.campaignKey) } : null,
      adGroup: r.adGroupKey && r.adGroupName ? { name: r.adGroupName, href: href(r.adGroupKey), label: r.adGroupKey.startsWith("google:") ? "Ad group" : "Ad set" } : null,
    });
  }
  return out;
}

/** One line for lists and text: "campaign X › ad group Y". */
export function campaignShort(c: VisitCampaign | null | undefined): string | null {
  if (!c) return null;
  return [c.campaign && `campaign “${c.campaign.name}”`, c.adGroup && `${c.adGroup.label.toLowerCase()} “${c.adGroup.name}”`].filter(Boolean).join(" › ") || null;
}
