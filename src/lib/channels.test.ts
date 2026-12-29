import { describe, expect, it } from "vitest";
import { classifyLanding, touchPlatform, salesChannelKey, salesChannelName } from "./channels";

describe("sales channels", () => {
  it("keys and names", () => {
    expect(salesChannelKey("Facebook & Instagram")).toBe("facebook_and_instagram");
    expect(salesChannelKey("Faire: Sell Wholesale")).toBe("faire_sell_wholesale");
    expect(salesChannelName({ sourceName: "web" })).toBe("Online Store");
    expect(salesChannelName({ channelInformation: { channelDefinition: { channelName: "Temu" } } })).toBe("Temu");
  });
});

describe("classifyLanding", () => {
  const c = (url: string, referrer?: string) => classifyLanding({ url, referrer }).channel;
  it("uses UTMs first", () => {
    expect(c("https://syruvia.com/?utm_source=facebook&utm_medium=paid&utm_campaign=x&fbclid=1")).toBe("meta_paid");
    expect(c("https://syruvia.com/?utm_source=ig&utm_medium=social")).toBe("organic_social");
    expect(c("https://syruvia.com/?utm_source=klaviyo&utm_medium=email")).toBe("email");
    expect(c("https://syruvia.com/?utm_source=klaviyo&utm_medium=sms")).toBe("sms");
    expect(c("https://syruvia.com/?utm_source=google&utm_medium=cpc&gclid=a")).toBe("google_paid");
    expect(c("https://syruvia.com/?utm_source=tiktok&utm_medium=paid&ttclid=a")).toBe("tiktok_paid");
    expect(c("https://syruvia.com/?utm_source=shopmy&utm_medium=referral")).toBe("affiliate");
    expect(c("https://syruvia.com/?utm_source=affiliate&utm_medium=impact")).toBe("affiliate");
    expect(c("https://syruvia.com/?utm_source=shopify_email&utm_medium=email")).toBe("email");
  });
  it("falls back to click ids", () => {
    expect(c("https://syruvia.com/?gclid=abc")).toBe("google_paid");
    expect(c("https://syruvia.com/?ttclid=abc")).toBe("tiktok_paid");
    expect(c("https://syruvia.com/?fbclid=abc")).toBe("meta_paid");
  });
  it("falls back to referrer", () => {
    expect(c("https://syruvia.com/", "https://www.google.com/")).toBe("organic_search");
    expect(c("https://syruvia.com/", "https://chatgpt.com/")).toBe("ai_assistant");
    expect(c("https://syruvia.com/", "https://l.instagram.com/")).toBe("organic_social");
    expect(c("https://syruvia.com/", "https://someblog.net/post")).toBe("referral");
    expect(c("https://syruvia.com/", "https://syruvia.com/collections/all")).toBe("direct");
    expect(c("https://syruvia.com/")).toBe("direct");
  });
});

describe("classifyLanding on real Syruvia landing addresses (Dec 2026)", () => {
  const k = (url: string, referrer?: string) => classifyLanding({ url, referrer });
  it("Google Shopping link with the feed's tags first and the ad's tags appended: paid, ad's campaign", () => {
    const r = k("https://syruvia.com/products/banana-syrup?utm_medium=product_sync&utm_source=google&utm_content=sag_organic&utm_campaign=sag_organic&utm_source=google&utm_medium=shopping&utm_campaign=24331529437&utm_content=206496405728&gad_source=1&gad_campaignid=24331529437&gbraid=x&gclid=y", "https://syruvia.com/");
    expect(r.channel).toBe("google_paid");
    expect(r.medium).toBe("shopping");
    expect(r.campaign).toBe("24331529437");
    expect(r.campaignId).toBe("24331529437");
  });
  it("Google free listing (feed tags, no ad parameters) is organic, not referral", () => {
    expect(k("https://syruvia.com/products/x?utm_medium=product_sync&utm_source=google&utm_campaign=sag_organic", "https://www.google.com/").channel).toBe("organic_search");
  });
  it("Google ad without a click id still counts as paid (shopping medium or gad_ parameters)", () => {
    expect(k("https://syruvia.com/pages/custom-pack?utm_source=google&utm_medium=shopping&utm_campaign=24471796043").channel).toBe("google_paid");
    expect(k("https://syruvia.com/?gad_source=1&gad_campaignid=24481120039").channel).toBe("google_paid");
  });
  it("an affiliate's own Google ad through an Impact link stays affiliate", () => {
    expect(k("https://syruvia.com/?irpid=4785823&utm_source=affiliate&utm_medium=impact&utm_campaign=Online+Tracking+Link&gad_source=1&gad_campaignid=23879455599&gclid=z", "https://www.google.com/").channel).toBe("affiliate");
  });
  it("Meta sources are matched as words", () => {
    expect(k("https://syruvia.com/?utm_source=fb&utm_medium=paid_social&fbclid=a").channel).toBe("meta_paid");
    expect(k("https://syruvia.com/?utm_source=meta%20ads&utm_medium=sales&fbclid=a").channel).toBe("meta_paid");
    expect(k("https://syruvia.com/?utm_source=th&utm_medium=paid_social&fbclid=a").channel).toBe("meta_paid");
    expect(k("https://syruvia.com/?utm_source=instagram&utm_medium=bio%20link&fbclid=a").channel).toBe("organic_social");
    expect(k("https://syruvia.com/?utm_source=igshopping&utm_medium=social").channel).toBe("organic_social");
    // "shop_campaigns" contains "an" but is Shopify's Shop Campaigns, not Meta
    expect(k("https://syruvia.com/?utm_source=shop_campaigns&utm_medium=paid").channel).toBe("other_paid");
  });
  it("Gmail is email, not search", () => {
    expect(k("https://syruvia.com/pages/bfcm-live", "android-app://com.google.android.gm/").channel).toBe("email");
    expect(k("https://syruvia.com/", "https://mail.google.com/").channel).toBe("email");
  });
});


describe("touchPlatform", () => {
  const p = (query: string) => touchPlatform(classifyLanding({ url: `https://syruvia.com/?${query}` }));
  it("counts only Klaviyo's own emails and texts as Klaviyo", () => {
    expect(p("utm_source=shopify_email&utm_medium=email")).toBeNull();
    expect(p("utm_source=vip&utm_medium=email")).toBeNull();
    expect(p("utm_source=Klaviyo&utm_medium=sms")).toBe("klaviyo");
    expect(p("utm_source=klaviyo&utm_medium=email")).toBe("klaviyo");
    expect(p("_kx=abc")).toBe("klaviyo");
    expect(p("utm_source=winter_sale&utm_medium=email&_kx=abc")).toBe("klaviyo");
  });
  it("gives the other channels their platform", () => {
    expect(p("utm_source=facebook&utm_medium=paid&fbclid=1")).toBe("meta");
    expect(p("")).toBeNull();
  });
});
