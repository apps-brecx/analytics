import { afterEach, expect, it, vi } from "vitest";
import { shopifyGql, SlowDown } from "./shopify";

vi.mock("../connect/creds", () => ({ shopifyCreds: async () => ({ shop: "x.myshopify.com", accessToken: "t" }) }));
afterEach(() => vi.unstubAllGlobals());
const answers = (body: object, status = 200) => { const f = vi.fn(async () => new Response(JSON.stringify(body), { status })); vi.stubGlobal("fetch", f); return f; };

it("an impatient query gives up at once when Shopify says to slow down, whichever way it says so", async () => {
  const f = answers({ errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }] });
  await expect(shopifyGql("{}", {}, { patient: false })).rejects.toBeInstanceOf(SlowDown); expect(f).toHaveBeenCalledTimes(1);
  const g = answers({ errors: [{ message: "Rate limited. Please retry later." }] });
  await expect(shopifyGql("{}", {}, { patient: false })).rejects.toBeInstanceOf(SlowDown); expect(g).toHaveBeenCalledTimes(1);
  const h = answers({}, 429);
  await expect(shopifyGql("{}", {}, { patient: false })).rejects.toBeInstanceOf(SlowDown); expect(h).toHaveBeenCalledTimes(1);
});
it("other errors stay what they are", async () => {
  answers({ errors: [{ message: "Access denied" }] });
  await expect(shopifyGql("{}", {}, { patient: false })).rejects.toThrow("Access denied");
});
