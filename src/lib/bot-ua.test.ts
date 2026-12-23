import { describe, expect, it } from "vitest";
import { turnAway } from "./bot-ua";

const SHOPPER = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const IN_APP = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0.0.0";

describe("turnAway", () => {
  it("answers a bot that names itself with nothing", () => {
    expect(turnAway("/sv/l.js", "Lightpanda/1.0", false)).toBe("script");
    expect(turnAway("/sv/r.js", "Lightpanda/1.0", false)).toBe("script");
    expect(turnAway("/sv/e", "Lightpanda/1.0", false)).toBe("send");
    expect(turnAway("/api/rec", "Mozilla/5.0 (compatible; Bytespider; x)", true)).toBe("send");
  });
  it("never gives an empty script to the store's route, which keeps one copy for every shopper", () => {
    expect(turnAway("/sv/l.js", "Lightpanda/1.0", true)).toBeNull();
  });
  it("lets shoppers and unnamed browsers through", () => {
    for (const ua of [SHOPPER, IN_APP, "", null]) for (const p of ["/sv/l.js", "/sv/e", "/sv/re"]) expect(turnAway(p, ua, false)).toBeNull();
  });
  it("leaves every other address alone", () => {
    expect(turnAway("/api/webhooks/shopify", "Shopify-Captain-Hook", false)).toBeNull();
    expect(turnAway("/api/health", "curl/8", false)).toBeNull();
  });
});
