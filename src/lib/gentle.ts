// The dashboard and the store's tracking share one small server (half a processor). Reading a visit's
// recording is pure computing, and done in one go it kept the server from answering anything else: on Dec 24,
// 26, 29 and 30 its health check waited more than 5 seconds, Render restarted it, and what shoppers were
// doing in that minute was lost. So this kind of work is done one job at a time and in small pieces, and after
// each piece it rests as long as the piece took, which leaves the server free for everything else.

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** One job at a time; the next starts when the one before it ends, whether it worked or not. */
export function makeLine() {
  let last: Promise<unknown> = Promise.resolve();
  return function inLine<T>(fn: () => Promise<T>): Promise<T> {
    const run = last.then(fn, fn);
    last = run.catch(() => undefined);
    return run;
  };
}

/** Runs `fn` on each item, letting the server do other work (and resting as long as the item took) after each one. */
export async function gently<T>(items: T[], fn: (item: T) => void, maxRestMs = 500): Promise<void> {
  for (const item of items) {
    const t = performance.now();
    fn(item);
    await sleep(Math.min(maxRestMs, Math.ceil(performance.now() - t)));
  }
}

const g = globalThis as unknown as { recordingLine?: ReturnType<typeof makeLine> };
/** The line every reading of a recording waits in. */
export const recordingLine = (g.recordingLine ??= makeLine());
