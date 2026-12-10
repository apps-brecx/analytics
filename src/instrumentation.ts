// Runs once when the web server starts: begins the live sync timers.
// (The import sits inside the runtime check so the edge build leaves it out.)
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startLiveSync } = await import("./lib/live/scheduler");
    startLiveSync();
  }
}
