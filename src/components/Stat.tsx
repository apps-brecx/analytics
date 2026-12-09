export function Stat({ label, v, hint }: { label: string; v: string; hint?: string }) {
  return (
    <div className="card p-3">
      <div className="muted text-xs">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums">{v}</div>
      {hint && <div className="muted text-xs">{hint}</div>}
    </div>
  );
}
