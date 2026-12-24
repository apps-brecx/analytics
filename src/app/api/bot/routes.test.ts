import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const listBotSessions = vi.hoisted(() => vi.fn());
const listBotAnalyses = vi.hoisted(() => vi.fn());
const recordingDigest = vi.hoisted(() => vi.fn());
const visitDossier = vi.hoisted(() => vi.fn());
const sessionEventsJson = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/bot/read", async () => {
  const actual = await vi.importActual<typeof import("@/lib/bot/read")>("@/lib/bot/read");
  return { ...actual, listBotSessions, listBotAnalyses };
});
vi.mock("@/lib/site/analysis", () => ({ recordingDigest, visitDossier }));
vi.mock("@/lib/site/replay", () => ({ sessionEventsJson }));

import { GET as sessions } from "./sessions/route";
import { GET as digest } from "./sessions/[id]/digest/route";
import { GET as replay } from "./sessions/[id]/replay/route";
import { GET as analyses } from "./analyses/route";

const TOKEN = "test-bot-token";
const saved = process.env.ANALYTICS_BOT_TOKEN;

function req(path: string, token?: string | null) {
  const headers = new Headers();
  if (token) headers.set("authorization", `Bearer ${token}`);
  return new Request(`http://localhost${path}`, { headers });
}

beforeEach(() => {
  process.env.ANALYTICS_BOT_TOKEN = TOKEN;
  listBotSessions.mockReset();
  listBotAnalyses.mockReset();
  recordingDigest.mockReset();
  visitDossier.mockReset();
  sessionEventsJson.mockReset();
  listBotSessions.mockResolvedValue({ sessions: [{ id: "abcdefgh12345678" }], total: 1, limit: 50, offset: 0 });
  listBotAnalyses.mockResolvedValue({ sessions: [], groups: [], sessionTotal: 0, groupTotal: 0, limit: 20, offset: 0 });
  recordingDigest.mockResolvedValue({ text: "Page 1 at 0:00: /", pages: 1 });
  visitDossier.mockResolvedValue({ text: "## THE VISIT\nLanded on /", sizes: { "THE VISIT": 12 }, visitorId: "visitorid12345678", recorded: true, start: Date.parse("2026-12-16T18:00:00Z") });
  sessionEventsJson.mockResolvedValue('[{"type":4,"timestamp":1}]');
});

afterEach(() => {
  if (saved === undefined) delete process.env.ANALYTICS_BOT_TOKEN;
  else process.env.ANALYTICS_BOT_TOKEN = saved;
});

describe("GET /api/bot/sessions", () => {
  it("refuses a missing token before it reads sessions", async () => {
    const res = await sessions(req("/api/bot/sessions"));
    expect(res.status).toBe(401);
    expect(listBotSessions).not.toHaveBeenCalled();
  });

  it("returns the session page for a valid token", async () => {
    const res = await sessions(req("/api/bot/sessions?from=2026-12-01&to=2026-12-17&flag=left_cart&hasReplay=1", TOKEN));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ total: 1 });
    expect(listBotSessions).toHaveBeenCalledWith(expect.objectContaining({ flag: "left_cart", hasReplay: true }));
  });

  it("returns 400 for a bad filter and does not query", async () => {
    const res = await sessions(req("/api/bot/sessions?flag=nope", TOKEN));
    expect(res.status).toBe(400);
    expect(listBotSessions).not.toHaveBeenCalled();
  });

  it("returns 503 when the token is not configured", async () => {
    delete process.env.ANALYTICS_BOT_TOKEN;
    const res = await sessions(req("/api/bot/sessions", TOKEN));
    expect(res.status).toBe(503);
    expect(listBotSessions).not.toHaveBeenCalled();
  });
});

describe("GET /api/bot/sessions/[id]/digest", () => {
  const id = "abcdefgh12345678";
  const ctx = { params: { id } };

  it("returns the play-by-play and the visit dossier", async () => {
    const res = await digest(req(`/api/bot/sessions/${id}/digest`, TOKEN), ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.digest).toEqual({ text: "Page 1 at 0:00: /", pages: 1 });
    expect(body.dossier.text).toContain("THE VISIT");
    expect(body.dossier.visitorId).toBe("visitorid12345678");
    expect(body.dossier.startedAt).toBe("2026-12-16T18:00:00.000Z");
  });

  it("returns 404 when the visit does not exist", async () => {
    visitDossier.mockResolvedValue(null);
    recordingDigest.mockResolvedValue(null);
    const res = await digest(req(`/api/bot/sessions/${id}/digest`, TOKEN), ctx);
    expect(res.status).toBe(404);
  });

  it("returns 401 before looking the visit up", async () => {
    const res = await digest(req(`/api/bot/sessions/${id}/digest`, "nope"), ctx);
    expect(res.status).toBe(401);
    expect(visitDossier).not.toHaveBeenCalled();
    expect(recordingDigest).not.toHaveBeenCalled();
  });

  it("returns 400 for a bad id", async () => {
    const res = await digest(req("/api/bot/sessions/short/digest", TOKEN), { params: { id: "short" } });
    expect(res.status).toBe(400);
    expect(visitDossier).not.toHaveBeenCalled();
  });
});

describe("GET /api/bot/sessions/[id]/replay", () => {
  const id = "abcdefgh12345678";

  it("returns the raw rrweb JSON", async () => {
    const res = await replay(req(`/api/bot/sessions/${id}/replay`, TOKEN), { params: { id } });
    expect(sessionEventsJson).toHaveBeenCalledWith(id, { hideTyped: true });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual([{ type: 4, timestamp: 1 }]);
  });

  it("returns 404 when there is no recording", async () => {
    sessionEventsJson.mockResolvedValue(null);
    const res = await replay(req(`/api/bot/sessions/${id}/replay`, TOKEN), { params: { id } });
    expect(res.status).toBe(404);
  });

  it("returns 401 without a token", async () => {
    const res = await replay(req(`/api/bot/sessions/${id}/replay`), { params: { id } });
    expect(res.status).toBe(401);
    expect(sessionEventsJson).not.toHaveBeenCalled();
  });
});

describe("GET /api/bot/analyses", () => {
  it("lists saved breakdowns", async () => {
    const res = await analyses(req("/api/bot/analyses?kind=group&limit=5", TOKEN));
    expect(res.status).toBe(200);
    expect(listBotAnalyses).toHaveBeenCalledWith(expect.objectContaining({ kind: "group", limit: 5 }));
  });

  it("returns 401 when the token is wrong", async () => {
    const res = await analyses(req("/api/bot/analyses", "wrong"));
    expect(res.status).toBe(401);
    expect(listBotAnalyses).not.toHaveBeenCalled();
  });
});
