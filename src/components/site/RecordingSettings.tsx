import { setRecording } from "@/app/actions/site";
import { SubmitButton } from "@/components/SubmitButton";
import { ownerState } from "@/lib/connect/owner";
import { replayConfig, replayStorage } from "@/lib/site/replay";

const size = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(0)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

/** Recording status, storage used, and the switch to pause it. */
export async function RecordingSettings() {
  const [cfg, st, owner] = await Promise.all([replayConfig(), replayStorage(), ownerState()]);
  return (
    <section className="card flex flex-wrap items-center gap-x-6 gap-y-3 p-4 text-sm">
      <div>
        <div className="font-medium">{cfg.enabled ? "● Recording every visitor" : "■ Recording is paused"}</div>
        <div className="muted text-xs">{st.sessions.toLocaleString()} recorded visits stored · card numbers and passwords hidden</div>
      </div>
      <div className="muted min-w-[14rem] flex-1 text-xs">{size(st.bytes)} used. Shoppers&apos; recordings are kept forever, and storage grows by itself.</div>
      {owner.canEdit ? (
        <div className="flex flex-wrap items-center gap-2">
          <form action={setRecording}>
            <input type="hidden" name="enabled" value={cfg.enabled ? "0" : "1"} />
            <SubmitButton className="btn">{cfg.enabled ? "Pause recording" : "Turn recording on"}</SubmitButton>
          </form>
        </div>
      ) : owner.isOwner ? null : <div className="muted text-xs"><a href="/signin" className="link">Sign in</a> to change these settings.</div>}
    </section>
  );
}
