export function Stat({ label, v, hint }: { label: string; v: string; hint?: string }) {
  return (
    <div className="card px-3.5 py-2.5">
      <div className="muted truncate text-xs">{label}</div>
      <div className="mt-0.5 text-xl font-semibold tabular-nums tracking-[-0.01em]">{v}</div>
      {hint && <div className="muted text-xs">{hint}</div>}
    </div>
  );
}
