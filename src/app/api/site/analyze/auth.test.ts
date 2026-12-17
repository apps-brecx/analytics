import { beforeEach, describe, expect, it, vi } from "vitest";

const ownerState = vi.hoisted(() => vi.fn());
const getAnalysis = vi.hoisted(() => vi.fn());
const aiEnabled = vi.hoisted(() => vi.fn(async () => true));
const usageToday = vi.hoisted(() => vi.fn(async () => ({ questions: 0, input: 0, output: 0 })));

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/connect/owner", () => ({ ownerState }));
vi.mock("@/lib/ai", () => ({ aiEnabled }));
vi.mock("@/lib/chat/usage", () => ({ addUsage: vi.fn(), DAILY_LIMIT: 200, usageToday }));
vi.mock("@/lib/site/analysis", () => ({ getAnalysis, analyzeVisit: vi.fn() }));
vi.mock("@/lib/users", () => ({ currentUser: vi.fn(async () => null) }));

import { GET, POST } from "./[id]/route";

const id = "abcdefgh12345678";
const ctx = { params: { id } };

beforeEach(() => {
  ownerState.mockReset();
  getAnalysis.mockReset();
  getAnalysis.mockResolvedValue({ status: "done", report: { story: "A private visit." } });
});

describe("GET /api/site/analyze/[id]", () => {
  it("does not return a saved breakdown when the browser is not signed in", async () => {
    ownerState.mockResolvedValue({ isOwner: false, claimed: true, code: null });
    const res = await GET(new Request(`http://localhost/api/site/analyze/${id}`), ctx);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Sign in." });
    expect(getAnalysis).not.toHaveBeenCalled();
  });

  it("returns the breakdown once the same sign-in check as the other site routes passes", async () => {
    ownerState.mockResolvedValue({ isOwner: true, claimed: true, code: null });
    const res = await GET(new Request(`http://localhost/api/site/analyze/${id}`), ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.analysis.report.story).toBe("A private visit.");
    expect(body.canRun).toBe(true);
    expect(getAnalysis).toHaveBeenCalledWith(id);
  });

  it("rejects a bad id after the sign-in check", async () => {
    ownerState.mockResolvedValue({ isOwner: true, claimed: true, code: null });
    const res = await GET(new Request("http://localhost/api/site/analyze/nope"), { params: { id: "nope" } });
    expect(res.status).toBe(400);
    expect(getAnalysis).not.toHaveBeenCalled();
  });
});

describe("POST /api/site/analyze/[id]", () => {
  it("still refuses a browser that is not signed in", async () => {
    ownerState.mockResolvedValue({ isOwner: false, claimed: true, code: null });
    const res = await POST(new Request(`http://localhost/api/site/analyze/${id}`, { method: "POST" }), ctx);
    expect(res.status).toBe(403);
  });
});
