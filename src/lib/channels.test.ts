import { describe, expect, it } from "vitest";
import { classifyLanding, salesChannelKey, salesChannelName } from "./channels";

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
