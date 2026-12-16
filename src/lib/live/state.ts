// Process-wide state for the live sync. Next.js bundles route handlers and
// instrumentation separately, so anything shared between them lives on globalThis.
import type { CostBook } from "../costs";

type LiveState = {
  started: boolean;
  running: Map<string, number>; // task name -> when its current run started
  pending: Map<string, { timer: NodeJS.Timeout; topic: string }>;
  chain: Promise<void>;
  recent: Map<string, number>; // order id -> when the webhook path last processed it
  seen: Map<string, string>; // order id -> the updatedAt the 2-minute check last finished
  book: { book: CostBook; at: number } | null;
  hmacSecret: { secret: string; shop: string; at: number } | null;
};

const g = globalThis as unknown as { __saLive?: LiveState };
export const live: LiveState = (g.__saLive ??= {
  started: false, running: new Map(), pending: new Map(), chain: Promise.resolve(), recent: new Map(), seen: new Map(),
  book: null, hmacSecret: null,
});
