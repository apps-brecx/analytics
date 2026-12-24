// While the dashboard doesn't ask for sign-in, anyone with its address can open it. Letting an AI app in must still
// need a signed-in Editor, or a stranger could connect one and keep reading.
import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ me: null as null | { id: string; role: string }, sid: null as string | null, allow: vi.fn(async () => "code1") }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/connect/origin", () => ({ origin: () => "https://dash.example" }));
vi.mock("@/lib/users", () => ({ currentUser: async () => m.me, currentSid: () => m.sid, personLevel: async () => "none", signinRequired: async () => false, canView: async () => true }));
vi.mock("@/lib/mcp/access", async (real) => ({ ...(await real<typeof import("@/lib/mcp/access")>()), allow: m.allow }));

import { clientToken } from "@/lib/mcp/tokens";
import { POST } from "./route";

const back = "https://app.example/cb";
const press = async (origin = "https://dash.example") => {
  const query = new URLSearchParams({ client_id: clientToken({ name: "App", redirects: [back] }), redirect_uri: back, response_type: "code", code_challenge: "a".repeat(43), code_challenge_method: "S256" }).toString();
  const r = await POST(new Request("https://dash.example/oauth/answer", { method: "POST", headers: { origin }, body: new URLSearchParams({ query }) }));
  return { status: r.status, to: r.headers.get("location") ?? "" };
};
beforeEach(() => { m.me = null; m.sid = null; m.allow.mockClear(); });

it("lets nobody in without signing in, even when the dashboard is open to all", async () => {
  expect((await press()).to).toMatch(/^https:\/\/dash\.example\/oauth\/authorize/);
  expect(m.allow).not.toHaveBeenCalled();
});
it("nor a viewer, nor a form from another site", async () => {
  m.me = { id: "p", role: "viewer" }; m.sid = "s";
  expect((await press()).to).toMatch(/^https:\/\/dash\.example\//);
  m.me = { id: "p", role: "editor" };
  expect((await press("https://evil.example")).status).toBe(403);
  expect(m.allow).not.toHaveBeenCalled();
});
it("lets a signed-in Editor in", async () => {
  m.me = { id: "p", role: "editor" }; m.sid = "s";
  expect((await press()).to).toMatch(/^https:\/\/app\.example\/cb\?code=code1/);
});
