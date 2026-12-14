import { setRecording } from "@/app/actions/site";
import { SubmitButton } from "@/components/SubmitButton";
import { Select } from "@/components/ui/Select";
import { ownerState } from "@/lib/connect/owner";
import { replayConfig, replayStorage } from "@/lib/site/replay";

const size = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(0)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

/** Recording status, storage used, and the switches to pause it or change how long recordings are kept. */
export async function RecordingSettings() {
  const [cfg, st, owner] = await Promise.all([replayConfig(), replayStorage(), ownerState()]);
  const used = st.bytes / (cfg.maxGb * 1e9);
  return (
    <section className="card flex flex-wrap items-center gap-x-6 gap-y-3 p-4 text-sm">
      <div>
        <div className="font-medium">{cfg.enabled ? "● Recording every visitor who scrolls or taps" : "■ Recording is paused"}</div>
        <div className="muted text-xs">{st.sessions.toLocaleString()} recorded visits stored · kept {cfg.retentionDays} days · account and checkout pages never recorded</div>
      </div>
      <div className="min-w-[14rem] flex-1">
        <div className="h-2 rounded bg-[var(--grid)]"><div className="h-2 rounded" style={{ width: `${Math.max(0.5, Math.min(1, used) * 100)}%`, background: used > 0.9 ? "var(--st-warn)" : "var(--series-1)" }} /></div>
        <div className="muted mt-1 text-xs">{size(st.bytes)} of {cfg.maxGb} GB used. When full, the oldest recordings are removed first, so storage cost cannot grow.</div>
      </div>
      {owner.isOwner ? (
        <div className="flex flex-wrap items-center gap-2">
          <form action={setRecording} className="flex items-center gap-1.5">
            <label className="muted text-xs" htmlFor="rec-days">Keep for</label>
            <Select id="rec-days" name="days" ariaLabel="Keep recordings for" defaultValue={String(cfg.retentionDays)} options={[3, 7, 14, 30].map((d) => ({ value: String(d), label: `${d} days` }))} />
            <SubmitButton className="btn">Save</SubmitButton>
          </form>
          <form action={setRecording}>
            <input type="hidden" name="enabled" value={cfg.enabled ? "0" : "1"} />
            <SubmitButton className="btn">{cfg.enabled ? "Pause recording" : "Turn recording on"}</SubmitButton>
          </form>
        </div>
      ) : <div className="muted text-xs"><a href="/signin" className="underline">Sign in</a> to change these settings.</div>}
    </section>
  );
}
