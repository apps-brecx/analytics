import { afterEach, describe, expect, it } from "vitest";
import { botTokenMatches, denyBot } from "./auth";

const saved = process.env.ANALYTICS_BOT_TOKEN;

afterEach(() => {
  if (saved === undefined) delete process.env.ANALYTICS_BOT_TOKEN;
  else process.env.ANALYTICS_BOT_TOKEN = saved;
});

function call(authorization?: string) {
  const headers = new Headers();
  if (authorization !== undefined) headers.set("authorization", authorization);
  return denyBot(new Request("http://localhost/api/bot/sessions", { headers }));
}

describe("bot token comparison", () => {
  it("matches only the same token, including when the lengths differ", () => {
    expect(botTokenMatches("correct-token", "correct-token")).toBe(true);
    expect(botTokenMatches("correct-token", "correct-tokEn")).toBe(false);
    expect(botTokenMatches("short", "correct-token")).toBe(false);
    expect(botTokenMatches("", "correct-token")).toBe(false);
  });
});

describe("bot route guard", () => {
  it("returns 503 when ANALYTICS_BOT_TOKEN is unset or blank", async () => {
    delete process.env.ANALYTICS_BOT_TOKEN;
    expect(call("Bearer anything")?.status).toBe(503);
    process.env.ANALYTICS_BOT_TOKEN = "   ";
    expect(call("Bearer anything")?.status).toBe(503);
  });

  it("returns 401 when the bearer token is missing or wrong", async () => {
    process.env.ANALYTICS_BOT_TOKEN = "correct-token";
    expect(call()?.status).toBe(401);
    expect(call("Bearer")?.status).toBe(401);
    expect(call("Basic correct-token")?.status).toBe(401);
    expect(call("Bearer wrong-token")?.status).toBe(401);
    expect(call("Bearer correct-token-extra")?.status).toBe(401);
    const missing = await call()?.json();
    const wrong = await call("Bearer nope")?.json();
    expect(missing).toEqual({ error: "Unauthorized." });
    expect(wrong).toEqual({ error: "Unauthorized." });
  });

  it("accepts the token and ignores a copy pasted into the query string", () => {
    process.env.ANALYTICS_BOT_TOKEN = "correct-token";
    expect(call("Bearer correct-token")).toBeNull();
    expect(call("bearer correct-token")).toBeNull();
    const q = denyBot(new Request("http://localhost/api/bot/sessions?token=correct-token"));
    expect(q?.status).toBe(401);
  });
});
