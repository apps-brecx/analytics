"use client";
import { useFormStatus } from "react-dom";

export function SubmitButton({ label, pending = "Working…", children, className = "btn btn-primary" }: { label?: string; pending?: string; children?: React.ReactNode; className?: string }) {
  const s = useFormStatus();
  return (
    <button type="submit" disabled={s.pending} className={`${className} disabled:opacity-60`}>
      {s.pending ? pending : label ?? children}
    </button>
  );
}
