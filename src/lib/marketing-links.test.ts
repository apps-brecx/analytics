import { describe, expect, it } from "vitest";
import { adIdsFromUrl, channelHref, emailCampaignName, sourceHref, sourceOf, type Visit } from "./marketing-links";

const v = (url: string | null, ref: string | null = null, utm: Partial<Visit> = {}): Visit => ({ at: new Date(), url, ref, source: null, medium: null, campaign: null, content: null, term: null, from: "pixel", ...utm });

describe("channel links", () => {
  it("links channels and platforms to their page", () => {
    expect(channelHref("meta_paid")).toBe("/marketing/meta");
    expect(channelHref("meta", "?range=7d")).toBe("/marketing/meta?range=7d");
    expect(channelHref("affiliate")).toBe("/marketing/affiliates");
    expect(channelHref("nope")).toBeNull();
    expect(sourceHref("email", "Shopify Email|Black Friday", "?range=7d")).toBe("/marketing/email?range=7d&src=Shopify%20Email%7CBlack%20Friday");
  });
});

describe("sourceOf", () => {
  it("names the Impact partner from the link, and says when it came through the partner's Google ad", () => {
    const s = sourceOf("affiliate", v("https://syruvia.com/?im_ref=x&irpid=4785823&irgwc=1&utm_source=affiliate&utm_medium=impact&utm_campaign=Online+Tracking+Link&gclid=abc"));
    expect(s.key).toBe("impact:4785823");
    expect(s.label).toBe("Impact partner 4785823");
    expect(s.note).toMatch(/Google ad/);
    expect(sourceOf("affiliate", v("https://syruvia.com/?irpid=4785823"), { "impact:4785823": "Coupon Site" }).label).toBe("Coupon Site");
  });
  it("falls back to the site the shopper came from when Shopify's record has no partner number", () => {
    const s = sourceOf("affiliate", v("https://syruvia.com/?utm_source=affiliate&utm_medium=impact&utm_campaign=Online+Tracking+Link", "https://www.google.com/"));
    expect(s.key).toBe("impact:?:google.com");
    expect(s.label).toBe("Impact partner via Google search");
  });
  it("uses the Sipfluence creator code", () => {
    expect(sourceOf("affiliate", v(null, null, { source: "sipfluence", medium: "affiliate", campaign: "KARI" })).label).toBe("Sipfluence: KARI");
  });
  it("splits email by sender and campaign, without the message id", () => {
    const s = sourceOf("email", v(null, null, { source: "shopify_email", medium: "email", campaign: "Ready to win? Black Friday deals are LIVE_196005789980" }));
    expect(s).toMatchObject({ group: "Shopify Email", label: "Ready to win? Black Friday deals are LIVE" });
    expect(emailCampaignName("Weekly (01J8ZK3M4N5P6Q7R8S9T0V1W2X)")).toBe("Weekly");
  });
  it("names referral and social sites", () => {
    expect(sourceOf("referral", v("https://syruvia.com/", "https://burstingball.com/best")).label).toBe("burstingball.com");
    expect(sourceOf("organic_social", v("https://syruvia.com/", "https://l.instagram.com/")).label).toBe("Instagram");
    expect(sourceOf("affiliate", null).key).toBe("unknown");
  });
});

describe("adIdsFromUrl", () => {
  it("reads Google's ad group (utm_content) and ad (tw_adid)", () => {
    expect(adIdsFromUrl("google", "https://syruvia.com/?utm_campaign=24471796043&utm_content=203107487198&tw_adid=834047805971")).toEqual({ adsetId: "203107487198", adId: "834047805971" });
    expect(adIdsFromUrl("google", "https://syruvia.com/?utm_content=sag_organic")).toEqual({ adsetId: null, adId: null });
  });
  it("reads Meta's ad_id and adset_id", () => {
    expect(adIdsFromUrl("meta", "https://syruvia.com/?ad_id=1&adset_id=2")).toEqual({ adsetId: "2", adId: "1" });
  });
});
