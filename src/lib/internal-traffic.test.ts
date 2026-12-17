import { describe, expect, it } from "vitest";
import { ipKey, normalIp, showIp } from "./internal-traffic";

describe("team addresses", () => {
  it("reads IPv4 and IPv4-in-IPv6", () => {
    expect(normalIp(" 73.12.5.200 ")).toBe("73.12.5.200");
    expect(normalIp("::ffff:73.12.5.200")).toBe("73.12.5.200");
    expect(normalIp("300.1.1.1")).toBeNull();
    expect(normalIp("hello")).toBeNull();
  });
  it("writes IPv6 out in full and matches the whole home/office network", () => {
    const a = normalIp("2601:41:c400:8e0::1a2b")!;
    expect(a).toBe("2601:0041:c400:08e0:0000:0000:0000:1a2b");
    const b = normalIp("2601:41:c400:8e0:dead:beef:1:2")!;
    expect(ipKey(a)).toBe(ipKey(b));
    expect(ipKey(normalIp("2601:41:c400:8e1::1")!)).not.toBe(ipKey(a));
    expect(showIp(a)).toBe("2601:41:c400:8e0::/64");
  });
  it("keeps IPv4 exact", () => {
    expect(ipKey("73.12.5.200")).not.toBe(ipKey("73.12.5.201"));
  });
});
