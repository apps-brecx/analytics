// The bot API shares one small web server with the store's tracking. On Dec 19, 20 and 21 at about
// 8:30 AM ET the bot asked for ~100 visit digests at once; every digest runs several heavy queries, the
// server stopped answering its health check, Render restarted it, and tracking sends and recording
// uploads from shoppers got 502s for a minute or two. So bot requests take turns: a few at a time,
// the rest wait in line, and a request that waits too long is told to come back (429) instead of
// piling up. Reading the recordings themselves is spread out by lib/gentle.ts.

type Waiter = { go: () => void; timer: ReturnType<typeof setTimeout> };

export function makeLimiter(max: number, maxWaitMs: number, maxQueue: number) {
  let running = 0;
  const queue: Waiter[] = [];
  const next = () => {
    const w = queue.shift();
    if (!w) return;
    clearTimeout(w.timer);
    running++;
    w.go();
  };
  /** Runs fn when a turn is free. Resolves null (without running fn) if no turn came in time or the line is full. */
  async function run<T>(fn: () => Promise<T>): Promise<T | null> {
    if (running >= max) {
      if (queue.length >= maxQueue) return null;
      const got = await new Promise<boolean>((resolve) => {
        const w: Waiter = { go: () => resolve(true), timer: setTimeout(() => { queue.splice(queue.indexOf(w), 1); resolve(false); }, maxWaitMs) };
        queue.push(w);
      });
      if (!got) return null;
    } else running++;
    try {
      return await fn();
    } finally {
      running--;
      next();
    }
  }
  return { run, stats: () => ({ running, waiting: queue.length }) };
}

/** Two bot requests at a time, up to 200 waiting, each waits at most 90 seconds. */
export const botLimit = makeLimiter(2, 90_000, 200);

export const busy = () =>
  new Response(JSON.stringify({ error: "Busy: too many requests at once. Try again in a minute, one or two at a time." }), {
    status: 429, headers: { "content-type": "application/json", "retry-after": "30", "cache-control": "no-store" },
  });
