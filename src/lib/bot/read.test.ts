import { beforeEach, describe, expect, it, vi } from "vitest";

const timedSql = vi.hoisted(() => vi.fn());
const sessionMarks = vi.hoisted(() => vi.fn());
const prisma = vi.hoisted(() => ({
  sessionAnalysis: { findMany: vi.fn(), count: vi.fn() },
  visitGroupAnalysis: { findMany: vi.fn(), count: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("@/lib/timed", () => ({ timedSql }));
vi.mock("@/lib/site/flags", async () => {
  const actual = await vi.importActual<typeof import("@/lib/site/flags")>("@/lib/site/flags");
  return { ...actual, sessionMarks };
});

import { listBotAnalyses, listBotSessions, parseAnalysisQuery, parseSessionQuery } from "./read";

const url = (q: string) => new URL(`http://localhost/api/bot/sessions${q}`);

describe("bot query parsing", () => {
  it("reads store days, flags and yes/no filters", () => {
    const parsed = parseSessionQuery(url("?from=2026-12-01&to=2026-12-17&flag=rage&hasReplay=true&converted=0&limit=10&offset=20"));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.flag).toBe("rage");
    expect(parsed.value.hasReplay).toBe(true);
    expect(parsed.value.converted).toBe(false);
    expect(parsed.value.limit).toBe(10);
    expect(parsed.value.offset).toBe(20);
    expect(parsed.value.from).toBeInstanceOf(Date);
    expect(parsed.value.to! > parsed.value.from!).toBe(true);
  });

  it("rejects a bad day, an unknown flag and a limit that is too high", () => {
    expect(parseSessionQuery(url("?from=2026-02-31&to=2026-03-01")).ok).toBe(false);
    expect(parseSessionQuery(url("?from=2026-12-02&to=2026-12-01")).ok).toBe(false);
    expect(parseSessionQuery(url("?flag=not-a-flag")).ok).toBe(false);
    expect(parseSessionQuery(url("?hasReplay=yes")).ok).toBe(false);
    expect(parseSessionQuery(url("?limit=500")).ok).toBe(false);
    expect(parseAnalysisQuery(new URL("http://localhost/api/bot/analyses?kind=nope")).ok).toBe(false);
  });
});

describe("bot session list", () => {
  beforeEach(() => { timedSql.mockReset(); sessionMarks.mockReset(); });

  it("returns metadata, the funnel step, revenue and the friction flags", async () => {
    timedSql.mockImplementation((strings: TemplateStringsArray) => {
      const sql = strings.join(" ");
      if (sql.includes("COUNT")) return Promise.resolve([{ n: 3 }]);
      return Promise.resolve([{
        id: "abcdefgh12345678", visitorId: "visitorid12345678", startedAt: new Date("2026-12-16T18:00:00Z"), endedAt: new Date("2026-12-16T18:10:00Z"),
        landingPage: "/", exitPath: "/cart", channel: "meta_paid", source: "facebook", medium: "paid", campaign: "winter",
        device: "mobile", browser: "Safari", os: "iOS", country: "US", region: "NY", pageviews: 4, engagedMs: 45000, maxStep: 4,
        orderId: null, revenue: "19.50", rageClicks: 2, deadClicks: 1, errors: 0, hasReplay: true,
      }]);
    });
    sessionMarks.mockResolvedValue(new Map([["abcdefgh12345678", { flags: ["rage", "left_cart"], analyzed: false }]]));
    const parsed = parseSessionQuery(url("?flag=rage&hasReplay=true"));
    if (!parsed.ok) throw new Error(parsed.error);
    const body = await listBotSessions(parsed.value);
    expect(body.total).toBe(3);
    expect(body.sessions).toHaveLength(1);
    expect(body.sessions[0]).toMatchObject({
      id: "abcdefgh12345678", step: "Added to cart", revenue: 19.5, rageClicks: 2, deadClicks: 1, errors: 0,
      hasReplay: true, converted: false, maxStep: 4,
    });
    expect(body.sessions[0].flags.map((f) => f.key)).toEqual(["rage", "left_cart"]);
    expect(body.sessions[0].flags[0].label).toBe("Clicked over and over");
    expect(sessionMarks).toHaveBeenCalledWith(["abcdefgh12345678"]);
    const sql = timedSql.mock.calls.map((c) => (c[0] as TemplateStringsArray).join(" ")).join("\n");
    expect(sql).toContain("rageClicks");
    expect(sql).toContain("Replay");
  });
});

describe("bot analyses list", () => {
  beforeEach(() => {
    prisma.sessionAnalysis.findMany.mockReset();
    prisma.sessionAnalysis.count.mockReset();
    prisma.visitGroupAnalysis.findMany.mockReset();
    prisma.visitGroupAnalysis.count.mockReset();
  });

  it("lists session breakdowns and skips the group table when kind=session", async () => {
    prisma.sessionAnalysis.findMany.mockResolvedValue([{
      sessionId: "abcdefgh12345678", visitorId: "visitorid12345678", status: "done", createdAt: new Date("2026-12-16T12:00:00Z"),
      updatedAt: new Date("2026-12-16T12:05:00Z"), model: "claude", speed: "standard", report: { story: "They left at shipping." },
      costUsd: "0.1200", error: null, requestedBy: "Ada",
    }]);
    prisma.sessionAnalysis.count.mockResolvedValue(1);
    const parsed = parseAnalysisQuery(new URL("http://localhost/api/bot/analyses?kind=session&from=2026-12-01&to=2026-12-17"));
    if (!parsed.ok) throw new Error(parsed.error);
    const body = await listBotAnalyses(parsed.value);
    expect(body.sessions[0]).toMatchObject({ sessionId: "abcdefgh12345678", status: "done", costUsd: 0.12, report: { story: "They left at shipping." } });
    expect(body.groups).toEqual([]);
    expect(body.sessionTotal).toBe(1);
    expect(body.groupTotal).toBe(0);
    expect(prisma.visitGroupAnalysis.findMany).not.toHaveBeenCalled();
    expect(prisma.sessionAnalysis.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 20, skip: 0 }));
  });
});
